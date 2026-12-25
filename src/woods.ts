import { nearLine } from "./corridors.ts";
import { cos, sin } from "./exact.ts";
import type { Role } from "./palette.ts";
import type { StructurePart } from "./structures.ts";
import { fringeAt, hash, heightCap, lotPitch, pixelTiles, valueNoise, wildAt } from "./world.ts";

// The woods between settlements: a sick, alien forest. It is laid out in groves of 4 × 4 tiles (the
// lot pitch, so ground chunks hold whole groves and nothing crosses a chunk border). A slow canopy
// field gathers groves into woods of dense thickets and tall clumps with real gaps between them,
// where clearings, dead stands and now and then a grove of giant mushrooms or a few glowing crystal
// clusters lie. The woods thin out towards their edge and near a settlement, and glow stays rare
// and dim, so they stay calm between busy zones.

/** What grows in a grove of the woods. */
export type Grove = "clearing" | "thicket" | "dead" | "tall" | "fungus" | "crystal";

const grove = lotPitch;
const crowns: readonly Role[] = ["woodsCrownOlive", "woodsCrownMoss", "woodsCrownRust", "woodsCrownOchre"];
// Tall trees keep their crowns this far under the height cap.
const tallTop = heightCap - 3;

function wrap(value: number, pitch: number): number
{
    return ((value % pitch) + pitch) % pitch;
}

function pick<T>(list: readonly T[], roll: number): T
{
    const item = list[Math.floor(roll * list.length)];
    if (item === undefined) {throw new Error("Nothing to pick from.");}
    return item;
}

/** How deep in the woods a point lies, 0 at their edge to 1 well inside, and less near a settlement. */
export function woodsDepth(x: number, y: number): number
{
    const inside = Math.min(1, Math.max(0, (wildAt(x, y) - 0.5) / 0.12));
    return inside * (1 - 0.7 * (fringeAt(x, y)?.near ?? 0));
}

/** What grows in the grove a woods tile lies in. Where the canopy field is high, groves are thickets and tall clumps; where it is low (and near settlements), clearings and dead stands; fungus and crystals grow in between. */
export function groveAt(x: number, y: number): Grove
{
    const [gx, gy] = [Math.floor(x / grove), Math.floor(y / grove)];
    const [cx, cy] = [gx * grove + grove / 2, gy * grove + grove / 2];
    // Near a settlement the woods open up into clearings and dead stands.
    const canopy = valueNoise(cx, cy, 14, 71) * 0.75 + woodsDepth(cx, cy) * 0.25 - (fringeAt(cx, cy)?.near ?? 0) * 0.25;
    const roll = hash(gx, gy, 70);
    if (canopy > 0.5) {return roll < 0.25 ? "tall" : "thicket";}
    if (canopy < 0.36) {return roll < 0.6 ? "clearing" : "dead";}
    if (roll < 0.08) {return "crystal";}
    if (roll < 0.18) {return "fungus";}
    return roll < 0.55 ? "dead" : roll < 0.8 ? "clearing" : "thicket";
}

/** A point in the woods, in tile units and game pixels. */
interface Point {
    x: number;
    y: number;
    z: number;
}

/** What grows on one tile, given the tile, the grove it lies in, and the spot it stands on. */
type Grower = (x: number, y: number, gx: number, gy: number, at: Point) => StructurePart[];

// The point `length` game pixels along a part leaning by `tilt` towards `yaw` from `base`.
function along(base: Point, length: number, tilt: number, yaw: number): Point
{
    const reach = length * pixelTiles * sin(tilt);
    return { x: base.x + sin(yaw) * reach, y: base.y + cos(yaw) * reach, z: base.z + length * cos(tilt) };
}

// A trunk: one leaning cylinder, or crooked in two with the upper one bent away from the lower; returns its top.
function trunk(parts: StructurePart[], base: Point, height: number, width: number, lean: number, yaw: number, colour: Role, crooked: boolean): Point
{
    if (!crooked)
    {
        parts.push({ shape: "cylinder", x: base.x, y: base.y, z: base.z, width, depth: width, height, tilt: lean, yaw, colour, shadow: false });
        return along(base, height, lean, yaw);
    }
    const lower = height * 0.55;
    parts.push({ shape: "cylinder", x: base.x, y: base.y, z: base.z, width, depth: width, height: lower, tilt: lean, yaw, colour });
    const knee = along(base, lower, lean, yaw);
    const bend = yaw + 1.2 + lean * 3;
    parts.push({ shape: "cylinder", x: knee.x, y: knee.y, z: knee.z, width: width * 0.75, depth: width * 0.75, height: height - lower, tilt: lean * 0.9, yaw: bend, colour, shadow: false });
    return along(knee, height - lower, lean * 0.9, bend);
}

// A lumpy crown: one squashed ball, mostly with a smaller one beside it.
function crown(parts: StructurePart[], at: Point, across: number, colour: Role, roll: number): void
{
    const height = Math.min((across / pixelTiles) * 0.75, tallTop - at.z);
    parts.push({ shape: "lump", x: at.x, y: at.y, z: at.z - height * 0.3, width: across, depth: across, height, yaw: roll * 6, colour });
    if (roll < 0.7)
    {
        const side = across * 0.6;
        const turn = roll * 13;
        parts.push({ shape: "lump", x: at.x + sin(turn) * across * 0.35, y: at.y + cos(turn) * across * 0.35, z: at.z - height * 0.1, width: side, depth: side, height: Math.min(height * 0.6, tallTop - at.z), colour, shadow: false });
    }
}

// Each grove has one crown colour; about one tree in seven takes another.
function crownColour(x: number, y: number, gx: number, gy: number): Role
{
    return pick(crowns, hash(x, y, 76) < 0.15 ? hash(x, y, 67) : hash(gx, gy, 75));
}

// A short leaning trunk under a wide lumpy crown, so neighbours' crowns overlap into a canopy.
const crownTree: Grower = (x, y, gx, gy, at) =>
{
    const parts: StructurePart[] = [];
    const top = trunk(parts, at, 6 + hash(x, y, 72) * 6, 0.06, 0.1 + hash(x, y, 73) * 0.2, hash(x, y, 74) * 6.3, "woodsBark", false);
    crown(parts, top, 0.55 + hash(x, y, 75) * 0.3, crownColour(x, y, gx, gy), hash(x, y, 77));
    return parts;
};

// A dark spike tree: two or three drooping cones stacked up, each leaning its own way.
const spikeTree: Grower = (x, y, _gx, _gy, at) =>
{
    const parts: StructurePart[] = [];
    const tiers = 2 + Math.floor(hash(x, y, 72) * 2);
    const scale = 0.85 + hash(x, y, 73) * 0.4;
    for (let tier = 0; tier < tiers; tier++)
    {
        const across = (0.55 - tier * 0.14) * scale;
        parts.push({ shape: "cone", x: at.x, y: at.y, z: 1 + tier * 4.5 * scale, width: across, depth: across, height: 8 * scale, tilt: 0.06 + hash(x, y, 74 + tier) * 0.1, yaw: hash(x, y, 78 + tier) * 6.3, colour: "woodsSpike", shadow: tier === 0 });
    }
    return parts;
};

// A dead tree: a tall, thick, bleached trunk, crooked once, with one stub of a branch.
const deadTree: Grower = (x, y, _gx, _gy, at) =>
{
    const parts: StructurePart[] = [];
    const colour: Role = hash(x, y, 72) < 0.75 ? "woodsBarkPale" : "woodsBark";
    const height = 12 + hash(x, y, 73) * 10;
    const lean = 0.12 + hash(x, y, 74) * 0.2;
    const yaw = hash(x, y, 75) * 6.3;
    const top = trunk(parts, at, height, 0.12, lean, yaw, colour, true);
    const share = 0.5 + 0.3 * hash(x, y, 76);
    const from = { x: at.x + (top.x - at.x) * share, y: at.y + (top.y - at.y) * share, z: top.z * share };
    parts.push({ shape: "cylinder", x: from.x, y: from.y, z: from.z, width: 0.06, depth: 0.06, height: 5 + hash(x, y, 77) * 4, tilt: 0.8 + hash(x, y, 78) * 0.4, yaw: yaw + 2.6, colour, shadow: false });
    return parts;
};

// A fallen log lying on the ground.
const log: Grower = (x, y, _gx, _gy, at) =>
{
    const across = 0.1;
    return [{ shape: "pipe", x: at.x, y: at.y, z: 0, width: 0.55 + hash(x, y, 72) * 0.3, depth: across, height: across / pixelTiles, yaw: hash(x, y, 73) * 6.3, colour: "woodsBarkPale" }];
};

// A giant mushroom: a pale stalk under a dark, warm cap, a dim glowing band of gills under its rim,
// and now and then two spore pods glowing at its foot.
const mushroom: Grower = (x, y, _gx, _gy, at) =>
{
    const size = 0.7 + hash(x, y, 72) * 0.45;
    const stalk = size * (12 + hash(x, y, 73) * 8);
    const lean = hash(x, y, 74) * 0.18;
    const yaw = hash(x, y, 75) * 6.3;
    const width = size * 0.16;
    const top = along(at, stalk, lean, yaw);
    const parts: StructurePart[] = [
        { shape: "cylinder", x: at.x, y: at.y, z: 0, width, depth: width, height: stalk, tilt: lean, yaw, colour: "woodsStalk" },
        { shape: "cylinder", x: top.x, y: top.y, z: top.z - 1.1, width: size * 0.92, depth: size * 0.92, height: 0.8, colour: "woodsGill", wall: "glow", roof: "glow", shadow: false },
        { shape: "dome", x: top.x, y: top.y, z: top.z - 0.5, width: size, depth: size, height: 2 + size * 3, yaw, colour: hash(x, y, 76) < 0.5 ? "woodsCap" : "woodsCapOchre" },
    ];
    if (hash(x, y, 77) < 0.5)
    {
        for (const side of [-1, 1])
        {
            const across = 0.07 + hash(x, y, 78 + side) * 0.04;
            parts.push({ shape: "ball", x: at.x + side * 0.22, y: at.y + 0.15, z: 0, width: across, depth: across, height: across / pixelTiles, colour: "woodsSpore", wall: "glow", roof: "glow", shadow: false });
        }
    }
    return parts;
};

// A cluster of thin crystals splaying out from one spot, glowing faintly.
const crystals: Grower = (x, y, _gx, _gy, at) =>
{
    const parts: StructurePart[] = [];
    const count = 3 + Math.floor(hash(x, y, 72) * 2);
    const yaw = hash(x, y, 73) * 6.3;
    for (let i = 0; i < count; i++)
    {
        const across = 0.08 + hash(x, y, 74 + i) * 0.06;
        const height = i === 0 ? 10 + hash(x, y, 80) * 6 : 4 + hash(x, y, 81 + i) * 6;
        parts.push({ shape: "cone", x: at.x, y: at.y, z: 0, width: across, depth: across, height, tilt: i === 0 ? 0.08 : 0.3 + hash(x, y, 87 + i) * 0.35, yaw: yaw + (i * 6.3) / count, colour: "woodsCrystal", wall: "glow", shadow: i === 0 });
    }
    return parts;
};

// The tall tree in the middle of a grove: a thick crooked trunk spreading into branches, each
// carrying a crown, up to just under the height cap.
function tallTree(gx: number, gy: number, at: Point): StructurePart[]
{
    const parts: StructurePart[] = [];
    const yaw = hash(gx, gy, 72) * 6.3;
    const top = trunk(parts, at, 18 + hash(gx, gy, 73) * 6, 0.16, 0.08 + hash(gx, gy, 74) * 0.08, yaw, "woodsBark", true);
    const colour = pick(crowns, hash(gx, gy, 75));
    const branches = 3 + Math.floor(hash(gx, gy, 76) * 2);
    for (let i = 0; i < branches; i++)
    {
        const turn = yaw + (i * 6.3) / branches + hash(gx, gy, 77 + i) * 0.8;
        const length = 6 + hash(gx, gy, 82 + i) * 4;
        const tilt = 0.75 + hash(gx, gy, 87 + i) * 0.3;
        parts.push({ shape: "cylinder", x: top.x, y: top.y, z: top.z - 2, width: 0.07, depth: 0.07, height: length, tilt, yaw: turn, colour: "woodsBark", shadow: false });
        crown(parts, along({ ...top, z: top.z - 2 }, length, tilt, turn), 0.65 + hash(gx, gy, 92 + i) * 0.25, colour, hash(gx, gy, 97 + i));
    }
    crown(parts, top, 0.8, colour, 0.9);
    return parts;
}

// Each grove kind: the share of its tiles that grow something (more deeper in the woods), and what
// grows there, as cumulative shares of those tiles.
interface Mix {
    share(depth: number): number;
    species: readonly (readonly [number, Grower])[];
}

// Thickets are either broadleaf, with a few spike trees, or a stand of spike trees.
const broadleaf: Mix = { share: depth => 0.62 + 0.18 * depth, species: [[0.85, crownTree], [0.95, spikeTree], [1, deadTree]] };
const conifer: Mix = { share: depth => 0.6 + 0.18 * depth, species: [[0.2, crownTree], [0.92, spikeTree], [1, deadTree]] };
const mixes: Record<Exclude<Grove, "thicket" | "crystal">, Mix> = {
    clearing: { share: () => 0.02, species: [[1, log]] },
    dead: { share: () => 0.4, species: [[0.75, deadTree], [0.85, log], [1, spikeTree]] },
    tall: { share: depth => 0.4 + 0.2 * depth, species: [[0.7, crownTree], [1, spikeTree]] },
    fungus: { share: () => 0.2, species: [[1, mushroom]] },
};

// What grows on one tile of a grove, if anything. A crystal grove holds two or three clusters on
// tiles next to one picked tile, with bare ground round them.
function growth(kind: Grove, x: number, y: number, at: Point): StructurePart[]
{
    const [gx, gy] = [Math.floor(x / grove), Math.floor(y / grove)];
    if (kind === "crystal")
    {
        const [hx, hy] = [gx * grove + 1 + Math.floor(hash(gx, gy, 66) * 2), gy * grove + 1 + Math.floor(hash(gx, gy, 65) * 2)];
        const near = Math.abs(x - hx) <= 1 && Math.abs(y - hy) <= 1;
        return near && (x === hx && y === hy || hash(x, y, 71) < 0.25) ? crystals(x, y, gx, gy, at) : [];
    }
    const mix = kind === "thicket" ? (hash(gx, gy, 64) < 0.3 ? conifer : broadleaf) : mixes[kind];
    if (hash(x, y, 71) > mix.share(woodsDepth(x, y))) {return [];}
    const roll = hash(x, y, 70);
    const grow = mix.species.find(([upTo]) => roll < upTo)?.[1];
    return grow ? grow(x, y, gx, gy, at) : [];
}

// Keeps a part's footprint (as wide as its widest side, whichever way it turns) inside its grove.
function keepInside(part: StructurePart, x0: number, y0: number): StructurePart
{
    const half = Math.max(part.width, part.depth) / 2;
    return { ...part, x: Math.min(x0 + grove - half, Math.max(x0 + half, part.x)), y: Math.min(y0 + grove - half, Math.max(y0 + half, part.y)) };
}

/** What grows on a woods tile: a tree, a giant mushroom, crystals or a log, jittered off the tile's centre; the tall tree of a grove hangs on its first tile and stands in its middle, where nothing else grows. */
export function woodsPartsAt(x: number, y: number): StructurePart[]
{
    const kind = groveAt(x, y);
    const [x0, y0] = [Math.floor(x / grove) * grove, Math.floor(y / grove) * grove];
    const [lx, ly] = [wrap(x, grove), wrap(y, grove)];
    const middle = lx >= 1 && lx <= 2 && ly >= 1 && ly <= 2;
    // Roads, rails and pipelines cut a clear lane through the woods.
    if (nearLine(x, y, x, y, 1)) {return [];}
    let parts: StructurePart[];
    if (kind === "tall" && middle)
    {
        const [gx, gy] = [x0 / grove, y0 / grove];
        parts = lx === 1 && ly === 1 && !nearLine(x0, y0, x0 + grove - 1, y0 + grove - 1, 1) ? tallTree(gx, gy, { x: x0 + grove / 2 + (hash(gx, gy, 78) - 0.5) * 0.4, y: y0 + grove / 2 + (hash(gx, gy, 79) - 0.5) * 0.4, z: 0 }) : [];
    }
    else
    {
        // Trees keep half a tile from the grove's edge, so even a leaning one stays inside it.
        const at = { x: Math.min(x0 + grove - 0.5, Math.max(x0 + 0.5, x + 0.5 + (hash(x, y, 68) - 0.5) * 0.7)), y: Math.min(y0 + grove - 0.5, Math.max(y0 + 0.5, y + 0.5 + (hash(x, y, 69) - 0.5) * 0.7)), z: 0 };
        parts = growth(kind, x, y, at);
    }
    return parts.map(part => keepInside(part, x0, y0));
}
