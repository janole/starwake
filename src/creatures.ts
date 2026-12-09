import { effects } from "./effects.ts";
import { viewBox } from "./iso.ts";
import { kitLayer, setKitParts } from "./kit.ts";
import type { Role } from "./palette.ts";
import { scene } from "./renderer.ts";
import type { StructurePart } from "./structures.ts";
import type { CreatureGroup, CreatureKind, CreaturePose } from "./wander.ts";
import { creaturesOf, isSurveyed, territoryTiles, wanderPose } from "./wander.ts";
import { hash, pixelTiles } from "./world.ts";

// The woods' harmless creatures, drawn each frame from where `src/wander.ts` says they are on the
// scene clock: herds of grazers on stilt legs, files of beetles, and drifters swimming over the
// canopy. Like the traffic they are kit parts in one mesh per shape for the whole view, so they
// cost the same few draw calls however many show. Visual only: nothing reads them, and shots pass
// over them. Switched off (`life`), there are none.

const limbs = kitLayer("cylinder", 1024, true);
const lumps = kitLayer("lump", 256, true);
const domes = kitLayer("dome", 256, true);
scene.add(limbs, lumps, domes);

// Creatures just outside the view still reach into it; territories are worked out further ahead.
const margin = 48;
const aheadMargin = 220;

/** A point on a creature, in tiles forwards and to the right of its place and game pixels up. */
type Spot = readonly [forward: number, side: number, up: number];

// Builds one creature's parts round its pose, all sizes multiplied by `scale`.
class Body
{
    readonly parts: StructurePart[] = [];
    readonly #pose: CreaturePose;
    readonly #scale: number;

    constructor(pose: CreaturePose, scale: number)
    {
        this.#pose = pose;
        this.#scale = scale;
    }

    #place([forward, side, up]: Spot): { x: number; y: number; z: number }
    {
        const { x, y, headingX: hx, headingY: hy } = this.#pose;
        const scale = this.#scale;
        return { x: x + (hx * forward - hy * side) * scale, y: y + (hy * forward + hx * side) * scale, z: up * scale };
    }

    /** A rounded mass standing on a spot, `length` along the heading. */
    mass(shape: "lump" | "dome", at: Spot, length: number, width: number, height: number, colour: Role, glow = false): void
    {
        const { headingX, headingY } = this.#pose;
        const scale = this.#scale;
        this.parts.push({ shape, ...this.#place(at), width: length * scale, depth: width * scale, height: height * scale, yaw: Math.atan2(-headingY, headingX), colour, ...(glow ? { wall: "glow", roof: "glow" } : {}) });
    }

    /** A thin limb from one spot to another. */
    limb(from: Spot, to: Spot, thick: number, colour: Role): void
    {
        const [a, b] = [this.#place(from), this.#place(to)];
        const across = Math.hypot(b.x - a.x, b.y - a.y) / pixelTiles;
        const width = thick * this.#scale;
        this.parts.push({ shape: "cylinder", ...a, width, depth: width, height: Math.hypot(across, b.z - a.z), tilt: Math.atan2(across, b.z - a.z), yaw: Math.atan2(b.x - a.x, b.y - a.y), colour });
    }
}

// Where a foot is in its stride, in tiles before or behind its middle and game pixels up: it stands
// still on the ground while the body moves over it, then swings forwards to its next spot.
function footfall(walked: number, stride: number, offset: number, lift: number): { forward: number; up: number }
{
    const phase = (((walked / stride + offset) % 1) + 1) % 1;
    const standing = 0.65;
    const half = (stride * standing) / 2;
    if (phase < standing) {return { forward: half - phase * stride, up: 0 };}
    const t = (phase - standing) / (1 - standing);
    return { forward: -half + 2 * half * t, up: Math.sin(t * Math.PI) * lift };
}

// A grazer: a humped body on four long legs bent at the knee, and a long neck that dips to the
// ground while the herd rests, each head in its own time.
function grazer(pose: CreaturePose, roll: number, seconds: number): StructurePart[]
{
    const scale = 0.85 + roll * 0.3;
    const body = new Body(pose, scale);
    const sway = Math.sin(pose.walked * 9 + roll * 6) * 0.4;
    const legs = [[0.16, 0.1, 0], [-0.18, -0.1, 0.25], [0.16, -0.1, 0.5], [-0.18, 0.1, 0.75]] as const;
    for (const [forward, side, offset] of legs)
    {
        const foot = footfall(pose.walked / scale, 0.5, offset + roll, 2.5);
        const knee: Spot = [forward + foot.forward * 0.5 - 0.06, side * 1.5, 8 + foot.up];
        body.limb([forward + foot.forward, side * 1.4, foot.up], knee, 0.04, "grazerLeg");
        body.limb(knee, [forward, side * 0.8, 16 + sway], 0.055, "grazerLeg");
    }
    body.mass("lump", [0, 0, 13 + sway], 0.6, 0.32, 7, "grazerHide");
    body.mass("lump", [-0.06, 0, 16.5 + sway], 0.4, 0.24, 5, "grazerBack");
    const dip = pose.resting * (0.75 + 0.25 * Math.sin(seconds * 0.9 + roll * 20));
    const head: Spot = [0.52 + dip * 0.04, Math.sin(seconds * 0.5 + roll * 9) * 0.06, 23 - dip * 20 + sway];
    body.limb([0.22, 0, 17 + sway], head, 0.07, "grazerHide");
    body.mass("lump", [head[0] + 0.05, head[1], head[2] - 1.5], 0.2, 0.12, 3, "grazerBack");
    return body.parts;
}

// A beetle: a long domed shell with a pale ridge, a dark head and six legs that step three and
// three. The first of a file is the largest.
function beetle(pose: CreaturePose, roll: number, _seconds: number, index: number): StructurePart[]
{
    const scale = index === 0 ? 1.45 : 0.95 + roll * 0.3;
    const body = new Body(pose, scale);
    for (const [i, forward] of [0.12, 0, -0.12].entries())
    {
        for (const side of [-1, 1])
        {
            const foot = footfall(pose.walked / scale, 0.2, (i + (side > 0 ? 1 : 0)) % 2 === 0 ? 0 : 0.5, 1);
            body.limb([forward * 1.4 + foot.forward, side * 0.19, foot.up], [forward, side * 0.08, 2], 0.03, "beetleHead");
        }
    }
    body.mass("lump", [0.22, 0, 0.8], 0.14, 0.13, 2.6, "beetleHead");
    body.mass("dome", [-0.02, 0, 1], 0.42, 0.22, 4, "beetleShell");
    body.mass("dome", [-0.04, 0, 2.8], 0.32, 0.12, 2.7, "beetleRidge");
    return body.parts;
}

// A drifter: a ray that swims through the air over the canopy on two broad fins, each beat running
// from its body out to the fins' tips, with a long swaying tail that ends in a dim glow. Kept
// lopsided and dull, since a round or bright floater would read as a saucer, a pickup or an orb.
function drifter(pose: CreaturePose, roll: number, seconds: number): StructurePart[]
{
    const body = new Body(pose, 0.85 + roll * 0.4);
    const beat = seconds * 2 + roll * 12;
    const up = 28 + Math.sin(seconds * 0.6 + roll * 12) * 1.5 - Math.sin(beat) * 0.6;
    for (const side of [-1, 1])
    {
        body.mass("lump", [0, side * 0.16, up + 0.2 + Math.sin(beat) * 1.1], 0.44, 0.36, 2.8, "drifterFin");
        body.mass("lump", [-0.07, side * 0.33, up + 0.5 + Math.sin(beat - 0.5) * 2.6], 0.28, 0.32, 2.2, "drifterFin");
    }
    body.mass("lump", [0.03, 0, up], 0.58, 0.2, 4, "drifterBack");
    const sway = (along: number): number => Math.sin(beat * 0.6 - along * 4) * 0.12 * along;
    const tail: Spot[] = [0, 0.5, 1].map(along => [-0.2 - along * 0.5, sway(along), up + 1.4 - along * 1.5]);
    const [root, middle, tip] = tail as [Spot, Spot, Spot];
    body.limb(root, middle, 0.05, "drifterFin");
    body.limb(middle, tip, 0.035, "drifterFin");
    body.mass("lump", [tip[0], tip[1], tip[2] - 0.8], 0.08, 0.08, 1.6, "woodsSpore", true);
    return body.parts;
}

const builders: Record<CreatureKind, (pose: CreaturePose, roll: number, seconds: number, index: number) => StructurePart[]> = { grazer, beetle, drifter };

function groupParts(group: CreatureGroup, seconds: number): StructurePart[]
{
    return Array.from({ length: group.count }, (_, i) => builders[group.kind](wanderPose(group.path, i, group.seed, seconds), hash(group.seed, i, 508), seconds, i)).flat();
}

// The territories a box of ground touches.
function territoriesIn(extra: number): [number, number][]
{
    const box = viewBox(extra);
    const found: [number, number][] = [];
    for (let ty = Math.floor(box.y0 / territoryTiles); ty <= Math.floor(box.y1 / territoryTiles); ty++)
    {
        for (let tx = Math.floor(box.x0 / territoryTiles); tx <= Math.floor(box.x1 / territoryTiles); tx++) {found.push([tx, ty]);}
    }
    return found;
}

/** Draws the creatures round the view as they are at `seconds` on the scene clock. */
export function drawCreatures(seconds: number): void
{
    const parts = effects.life ? territoriesIn(margin).flatMap(([tx, ty]) =>
    {
        const group = creaturesOf(tx, ty);
        return group ? groupParts(group, seconds) : [];
    }) : [];
    // One territory a frame is worked out ahead, so flying into new woods never holds a frame up.
    const ahead = effects.life && territoriesIn(aheadMargin).find(([tx, ty]) => !isSurveyed(tx, ty));
    if (ahead) {creaturesOf(...ahead);}
    setKitParts(limbs, parts.filter(part => part.shape === "cylinder"));
    setKitParts(lumps, parts.filter(part => part.shape === "lump"));
    setKitParts(domes, parts.filter(part => part.shape === "dome"));
}
