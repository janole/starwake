import type { LineTile } from "./corridors.ts";
import { linesAt, nearLine } from "./corridors.ts";
import type { Role } from "./palette.ts";
import type { StructurePart } from "./structures.ts";
import { fringeAt, hash, lotPitch, pixelTiles, valueNoise, zoneAt } from "./world.ts";

// The wasteland between settlements: bare dust, laid out in patches of 4 × 4 tiles (the lot
// pitch, so ground chunks hold whole patches). A slow rock field gathers mesas, basalt columns and
// outcrops into rocky country; elsewhere most patches stay bare, with the odd crater, rubble
// heap, wreck or ruined shell, more of them in the junk round a settlement's edge. Roads, rail
// lines and pipelines (`src/corridors.ts`) cross it, and patches near them stay clear.

/** What lies on a patch of wasteland. */
export type Patch = "bare" | "mesa" | "basalt" | "outcrop" | "crater" | "rubble" | "wreck" | "ruin";

const patch = lotPitch;

/** A spot in a patch: a centre in tile units, a size in tiles and a turn. */
export interface Spot {
    x: number;
    y: number;
    radius: number;
    yaw: number;
}

function pick<T>(list: readonly T[], roll: number): T
{
    const item = list[Math.floor(roll * list.length)];
    if (item === undefined) {throw new Error("Nothing to pick from.");}
    return item;
}

// Whether a whole patch lies in wasteland, clear of the settlement's own edge and of every line.
function isOpenPatch(x0: number, y0: number): boolean
{
    const last = patch - 1;
    for (const [x, y] of [[x0, y0], [x0 + last, y0], [x0, y0 + last], [x0 + last, y0 + last]] as const)
    {
        if (zoneAt(x, y) !== "wasteland" || (fringeAt(x, y)?.near ?? 0) > 0.85) {return false;}
    }
    return !nearLine(x0, y0, x0 + last, y0 + last, 1);
}

/** What lies on the patch a wasteland tile is in. A slow rock field makes rocky country of mesas, basalt and outcrops; flat country is mostly bare, and junk gathers near a settlement. */
export function patchAt(x: number, y: number): Patch
{
    const [gx, gy] = [Math.floor(x / patch), Math.floor(y / patch)];
    const [x0, y0] = [gx * patch, gy * patch];
    if (!isOpenPatch(x0, y0)) {return "bare";}
    const [cx, cy] = [x0 + patch / 2, y0 + patch / 2];
    const rock = valueNoise(cx, cy, 28, 90) * 0.8 + valueNoise(cx, cy, 7, 93) * 0.2;
    const junk = fringeAt(cx, cy)?.near ?? 0;
    const roll = hash(gx, gy, 91);
    if (junk > 0.2 && hash(gx, gy, 92) < junk * 0.4) {return roll < 0.4 ? "rubble" : roll < 0.75 ? "wreck" : "ruin";}
    return rock > 0.62 ? rockyPatch(rock, roll) : flatPatch(x0, y0, roll);
}

// Rocky country gathers into fields: dense in its heart, a few outcrops round its rim.
function rockyPatch(rock: number, roll: number): Patch
{
    if (rock > 0.72) {return roll < 0.2 ? "mesa" : roll < 0.3 ? "basalt" : roll < 0.6 ? "outcrop" : "bare";}
    return roll < 0.25 ? "outcrop" : "bare";
}

// Flat country: junk gathers along the lines, craters lie away from them.
function flatPatch(x0: number, y0: number, roll: number): Patch
{
    const byLine = nearLine(x0, y0, x0 + patch - 1, y0 + patch - 1, 8);
    const [crater, rubble, wreck, ruin] = byLine ? [0.02, 0.07, 0.14, 0.19] : [0.07, 0.1, 0.12, 0.14];
    return roll < crater ? "crater" : roll < rubble ? "rubble" : roll < wreck ? "wreck" : roll < ruin ? "ruin" : "bare";
}

/** Where a patch's feature lies: a spot of `radius` tiles kept inside the patch whose first tile is (x0, y0). */
export function spotOf(x0: number, y0: number, radius: number): Spot
{
    const [gx, gy] = [x0 / patch, y0 / patch];
    // Feature parts are kept inside the patch anyway, so a spot may lean on the patch's edge.
    const room = patch / 2 - radius * 0.6;
    return { x: x0 + patch / 2 + (hash(gx, gy, 94) * 2 - 1) * room, y: y0 + patch / 2 + (hash(gx, gy, 95) * 2 - 1) * room, radius, yaw: hash(gx, gy, 96) * Math.PI * 2 };
}

/** A crater's rim, for the crater lying on the patch whose first tile is (x0, y0). */
export function craterOf(x0: number, y0: number): Spot
{
    return spotOf(x0, y0, 1.2 + hash(x0, y0, 97) * 0.5);
}

/** The kind of wreck on a patch: a crashed craft, a derelict mining crawler or a toppled tank. */
export function wreckKindOf(x0: number, y0: number): "craft" | "crawler" | "tank"
{
    return pick(["craft", "craft", "crawler", "tank"] as const, hash(x0, y0, 98));
}

// The point `distance` tiles from a spot along its yaw (`along`) and across it.
function offset(spot: Spot, along: number, across: number): { x: number; y: number }
{
    const [s, c] = [Math.sin(spot.yaw), Math.cos(spot.yaw)];
    return { x: spot.x + s * along + c * across, y: spot.y + c * along - s * across };
}

// A rock: a coarse faceted lump.
function rock(x: number, y: number, across: number, height: number, roll: number, colour: Role): StructurePart
{
    return { shape: "lump", x, y, z: -height * 0.2, width: across, depth: across * (0.8 + roll * 0.4), height, yaw: roll * 6.3, tilt: roll * 0.3, colour };
}

// A mesa: a low butte of two or three six-sided tiers, each narrower than the one under it and set
// off its middle, banded from dark at the foot to pale at the top, with big boulders piled round
// its foot and a few on top, so its outline reads as rock, not as a building.
function mesa(x0: number, y0: number): StructurePart[]
{
    const spot = spotOf(x0, y0, 1.5);
    const parts: StructurePart[] = [];
    const layers: Role[] = ["wasteRockDark", "wasteRock", "wasteRockLight"];
    const count = hash(x0, y0, 80) < 0.5 ? 2 : 3;
    let [across, z] = [2.4 + hash(x0, y0, 81) * 0.5, 0];
    let centre = { x: spot.x, y: spot.y };
    for (let i = 0; i < count; i++)
    {
        const height = 5 + hash(x0, y0, 83 + i) * 4;
        parts.push({ shape: "cylinder", x: centre.x, y: centre.y, z, width: across, depth: across * (0.85 + hash(x0, y0, 86 + i) * 0.15), height, yaw: hash(x0, y0, 89 + i) * 6.3, colour: layers[i + 3 - count] ?? "wasteRock" });
        z += height;
        across *= 0.68;
        centre = offset({ ...spot, ...centre }, (hash(x0, y0, 92 + i) - 0.5) * across * 0.5, (hash(x0, y0, 95 + i) - 0.5) * across * 0.5);
    }
    const boulders = 5 + Math.floor(hash(x0, y0, 98) * 3);
    for (let i = 0; i < boulders; i++)
    {
        const turn = spot.yaw + (i * 6.3) / boulders + hash(x0, y0, 99 + i) * 0.6;
        const reach = 1.05 + hash(x0, y0, 106 + i) * 0.25;
        parts.push(rock(spot.x + Math.sin(turn) * reach, spot.y + Math.cos(turn) * reach, 0.5 + hash(x0, y0, 113 + i) * 0.4, 5 + hash(x0, y0, 120 + i) * 5, hash(x0, y0, 127 + i), i % 3 === 0 ? "wasteRock" : "wasteRockDark"));
    }
    parts.push({ ...rock(centre.x, centre.y, across * 0.9, 5, hash(x0, y0, 134), "wasteRockLight"), z: z - 1.5 });
    return parts;
}

// A cluster of six-sided basalt columns of uneven heights, packed tight round one spot.
function basalt(x0: number, y0: number): StructurePart[]
{
    const spot = spotOf(x0, y0, 1.1);
    const parts: StructurePart[] = [];
    const count = 5 + Math.floor(hash(x0, y0, 80) * 5);
    for (let i = 0; i < count; i++)
    {
        const ring = i === 0 ? 0 : i < 7 ? 0.42 : 0.8;
        const turn = spot.yaw + i * 1.05 + (i >= 7 ? 0.5 : 0);
        const across = 0.36 + hash(x0, y0, 81 + i) * 0.14;
        const height = (i === 0 ? 20 : 8) + hash(x0, y0, 91 + i) * (i === 0 ? 10 : 14) * (1 - ring * 0.5);
        parts.push({ shape: "cylinder", x: spot.x + Math.sin(turn) * ring, y: spot.y + Math.cos(turn) * ring, z: 0, width: across, depth: across, height, yaw: hash(x0, y0, 101 + i), tilt: hash(x0, y0, 111 + i) * 0.08, colour: hash(x0, y0, 121 + i) < 0.3 ? "wasteBasaltTop" : "wasteBasalt" });
    }
    return parts;
}

// An outcrop: one big rock with a few smaller ones round it.
function outcrop(x0: number, y0: number): StructurePart[]
{
    const spot = spotOf(x0, y0, 1.2);
    const parts = [rock(spot.x, spot.y, 1 + hash(x0, y0, 80) * 0.5, 12 + hash(x0, y0, 81) * 8, hash(x0, y0, 82), pick(["wasteRock", "wasteRockLight", "wasteRockDark"] as const, hash(x0, y0, 79)))];
    const count = 2 + Math.floor(hash(x0, y0, 83) * 4);
    for (let i = 0; i < count; i++)
    {
        const turn = spot.yaw + i * 1.7;
        const reach = 0.6 + hash(x0, y0, 84 + i) * 0.4;
        parts.push(rock(spot.x + Math.sin(turn) * reach, spot.y + Math.cos(turn) * reach, 0.3 + hash(x0, y0, 90 + i) * 0.35, 4 + hash(x0, y0, 96 + i) * 6, hash(x0, y0, 102 + i), hash(x0, y0, 108 + i) < 0.5 ? "wasteRockDark" : "wasteRock"));
    }
    return parts;
}

// A crater: rocks thrown up round its painted rim.
function crater(x0: number, y0: number): StructurePart[]
{
    const spot = craterOf(x0, y0);
    const parts: StructurePart[] = [];
    const count = 4 + Math.floor(hash(x0, y0, 80) * 3);
    for (let i = 0; i < count; i++)
    {
        const turn = spot.yaw + (i * 6.3) / count + hash(x0, y0, 81 + i) * 0.5;
        parts.push(rock(spot.x + Math.sin(turn) * spot.radius, spot.y + Math.cos(turn) * spot.radius, 0.2 + hash(x0, y0, 88 + i) * 0.2, 2 + hash(x0, y0, 95 + i) * 3, hash(x0, y0, 102 + i), "craterRim"));
    }
    return parts;
}

// Rubble: a low heap of slag, scattered stones and a few rusty plates.
function rubble(x0: number, y0: number): StructurePart[]
{
    const spot = spotOf(x0, y0, 1.3);
    const parts: StructurePart[] = [{ shape: "cone", x: spot.x, y: spot.y, z: 0, width: 1.2, depth: 1.1, height: 5 + hash(x0, y0, 80) * 4, yaw: spot.yaw, colour: "wasteSlag" }];
    for (let i = 0; i < 6; i++)
    {
        const turn = spot.yaw + i * 1.1;
        const reach = 0.5 + hash(x0, y0, 81 + i) * 0.7;
        const at = { x: spot.x + Math.sin(turn) * reach, y: spot.y + Math.cos(turn) * reach };
        if (i < 2)
        {
            parts.push({ shape: "box", x: at.x, y: at.y, z: 0, width: 0.4, depth: 0.3, height: 0.8, yaw: turn, tilt: 0.3 + hash(x0, y0, 90 + i) * 0.5, colour: "wreckRust", shadow: false });
        }
        else
        {
            parts.push(rock(at.x, at.y, 0.15 + hash(x0, y0, 95 + i) * 0.15, 2 + hash(x0, y0, 100 + i) * 2, hash(x0, y0, 105 + i), "wasteSlag"));
        }
    }
    return parts;
}

// A crashed craft: a hull half buried along its skid, its nose cone and engines, one wing snapped
// up and the other thrown clear.
function craft(x0: number, y0: number): StructurePart[]
{
    const spot = spotOf(x0, y0, 1.45);
    const yaw = spot.yaw;
    const nose = offset(spot, 0.9, 0);
    const tail = offset(spot, -0.95, 0);
    const wing = offset(spot, -0.1, 0.6);
    const lost = offset(spot, 0.2, -1.15);
    const fin = offset(spot, -0.6, 0);
    return [
        { shape: "box", x: spot.x, y: spot.y, z: -1, width: 0.62, depth: 1.8, height: 7, yaw, colour: "wreckHull" },
        { shape: "cone", x: nose.x, y: nose.y, z: 2, width: 0.56, depth: 0.56, height: 0.9 / pixelTiles, yaw, tilt: Math.PI / 2, colour: "wreckHull" },
        { shape: "pipe", x: tail.x, y: tail.y, z: 1, width: 0.5, depth: 0.28, height: 0.28 / pixelTiles, yaw: yaw + Math.PI / 2, colour: "wreckDark" },
        { shape: "box", x: wing.x, y: wing.y, z: 2, width: 1.1, depth: 0.5, height: 1, yaw: yaw + 0.25, tilt: 0.35, colour: "wreckRust", shadow: false },
        { shape: "box", x: lost.x, y: lost.y, z: 0, width: 0.9, depth: 0.4, height: 1, yaw: yaw - 0.7, colour: "wreckRust", shadow: false },
        { shape: "box", x: fin.x, y: fin.y, z: 5, width: 0.1, depth: 0.5, height: 9, yaw, tilt: -0.3, colour: "wreckRust", shadow: false },
    ];
}

// A derelict mining crawler: two tracks under a body, a cab and a boom leaning off it.
function crawler(x0: number, y0: number): StructurePart[]
{
    const spot = spotOf(x0, y0, 1.1);
    const yaw = spot.yaw;
    const left = offset(spot, 0, 0.45);
    const right = offset(spot, 0, -0.45);
    const cab = offset(spot, 0.3, 0.2);
    const boom = offset(spot, -0.2, -0.1);
    return [
        { shape: "box", x: left.x, y: left.y, z: 0, width: 0.3, depth: 1.5, height: 4, yaw, colour: "wreckDark" },
        { shape: "box", x: right.x, y: right.y, z: 0, width: 0.3, depth: 1.5, height: 4, yaw, colour: "wreckDark" },
        { shape: "box", x: spot.x, y: spot.y, z: 3, width: 0.95, depth: 1.2, height: 6, yaw, colour: "wreckRust" },
        { shape: "box", x: cab.x, y: cab.y, z: 9, width: 0.4, depth: 0.45, height: 5, yaw, colour: "wreckHull" },
        { shape: "box", x: spot.x, y: spot.y, z: 7, width: 1, depth: 1.25, height: 1, yaw, colour: "wreckDark", shadow: false },
        { shape: "box", x: boom.x, y: boom.y, z: 9, width: 0.14, depth: 0.14, height: 22, yaw: yaw + Math.PI, tilt: 0.9, colour: "wreckRust", shadow: false },
    ];
}

// A toppled storage tank lying in the dust, banded and rusted, with its dome cap fallen beside it.
function tank(x0: number, y0: number): StructurePart[]
{
    const spot = spotOf(x0, y0, 1.25);
    const yaw = spot.yaw;
    const across = 0.85;
    const cap = offset(spot, 0.75, 0.55);
    const parts: StructurePart[] = [{ shape: "pipe", x: spot.x, y: spot.y, z: -2, width: 1.7, depth: across, height: across / pixelTiles, yaw, colour: "wreckRust" }];
    for (const along of [-0.5, 0.5])
    {
        const band = offset(spot, 0, along);
        parts.push({ shape: "pipe", x: band.x, y: band.y, z: -2 - 0.03 / pixelTiles, width: 0.08, depth: across + 0.06, height: (across + 0.06) / pixelTiles, yaw, colour: "wreckDark", shadow: false });
    }
    parts.push({ shape: "dome", x: cap.x, y: cap.y, z: -1, width: 0.7, depth: 0.7, height: 4, yaw, tilt: 0.6, colour: "wreckHull" });
    return parts;
}

// A ruined shell: the stumps of four concrete walls, one fallen, and a slab of roof inside.
function ruin(x0: number, y0: number): StructurePart[]
{
    const spot = spotOf(x0, y0, 1.35);
    const side = 1.7;
    const parts: StructurePart[] = [];
    const missing = Math.floor(hash(x0, y0, 80) * 4);
    for (let i = 0; i < 4; i++)
    {
        if (i === missing) {continue;}
        const yaw = spot.yaw + (i * Math.PI) / 2;
        const at = offset({ ...spot, yaw }, side / 2, 0);
        const height = 4 + hash(x0, y0, 81 + i) * 12;
        parts.push({ shape: "box", x: at.x, y: at.y, z: 0, width: side * (0.6 + hash(x0, y0, 85 + i) * 0.4), depth: 0.14, height, yaw, colour: hash(x0, y0, 89 + i) < 0.5 ? "ruinConcrete" : "ruinConcreteDark" });
    }
    parts.push({ shape: "box", x: spot.x, y: spot.y, z: 0, width: 1.1, depth: 0.9, height: 1.2, yaw: spot.yaw + 0.3, tilt: 0.25, colour: "ruinConcreteDark", shadow: false });
    parts.push(rock(spot.x + 0.3, spot.y - 0.2, 0.3, 2, hash(x0, y0, 93), "ruinConcrete"));
    return parts;
}

const features: Record<Exclude<Patch, "bare" | "wreck">, (x0: number, y0: number) => StructurePart[]> = { mesa, basalt, outcrop, crater, rubble, ruin };
const wrecks = { craft, crawler, tank };

// Keeps a part's footprint inside its patch, however it turns.
function keepInside(part: StructurePart, x0: number, y0: number): StructurePart
{
    const [s, c] = [Math.abs(Math.sin(part.yaw ?? 0)), Math.abs(Math.cos(part.yaw ?? 0))];
    const halfX = Math.max(part.width, part.depth, c * part.width + s * part.depth) / 2;
    const halfY = Math.max(part.width, part.depth, s * part.width + c * part.depth) / 2;
    return { ...part, x: Math.min(x0 + patch - halfX, Math.max(x0 + halfX, part.x)), y: Math.min(y0 + patch - halfY, Math.max(y0 + halfY, part.y)) };
}

/** What lies on a wasteland tile: a patch's feature hangs on the patch's first tile. */
export function wastelandPartsAt(x: number, y: number): StructurePart[]
{
    const [x0, y0] = [Math.floor(x / patch) * patch, Math.floor(y / patch) * patch];
    if (x !== x0 || y !== y0) {return [];}
    const kind = patchAt(x, y);
    if (kind === "bare") {return [];}
    const parts = kind === "wreck" ? wrecks[wreckKindOf(x0, y0)](x0, y0) : features[kind](x0, y0);
    return parts.map(part => keepInside(part, x0, y0));
}

// A pipeline's height on its piers and its thickness, in game pixels and tiles.
const pipeBase = 5;
const pipeAcross = 0.28;
// Marker posts with a dim amber lamp stand every `beat` tiles along roads and pipelines, so a line
// reads as a dotted trail of lights across the dark.
const beat = 8;

function wrap(value: number, pitch: number): number
{
    return ((value % pitch) + pitch) % pitch;
}

// A marker post with its lamp, beside a line.
function marker(x: number, y: number, height: number): StructurePart[]
{
    return [
        { shape: "cylinder", x, y, z: 0, width: 0.06, depth: 0.06, height, colour: "pipelineBand", shadow: false },
        { shape: "ball", x, y, z: height, width: 0.1, depth: 0.1, height: 0.1 / pixelTiles, colour: "pipelineLamp", wall: "glow", roof: "glow", shadow: false },
    ];
}

// A pipeline over one tile: a pipe from the tile's middle out to each side it leaves by, on a
// pier; a concrete anchor block where it turns; a flange every few tiles and now and then a
// marker post with a dim amber lamp.
function pipelineParts(x: number, y: number, tile: LineTile): StructurePart[]
{
    const [cx, cy] = [x + 0.5, y + 0.5];
    const pipe = (px: number, py: number, length: number, alongX: boolean, across = pipeAcross, colour: Role = "pipeline"): StructurePart => ({ shape: "pipe", x: px, y: py, z: pipeBase + (pipeAcross - across) / pixelTiles / 2, width: length, depth: across, height: across / pixelTiles, yaw: alongX ? 0 : Math.PI / 2, colour });
    const parts: StructurePart[] = [];
    const straightX = tile.xMinus && tile.xPlus;
    const straightY = tile.yMinus && tile.yPlus;
    if (straightX || straightY)
    {
        parts.push(pipe(cx, cy, 1, straightX));
        parts.push({ shape: "box", x: cx, y: cy, z: 0, width: straightX ? 0.1 : 0.4, depth: straightX ? 0.4 : 0.1, height: pipeBase + 1, colour: "pipelineSupport", shadow: false });
        if (hash(x, y, 60) < 0.25) {parts.push(pipe(cx + (straightX ? 0.3 : 0), cy + (straightY ? 0.3 : 0), 0.06, straightX, pipeAcross + 0.08, "pipelineBand"));}
        if (wrap(x + y, beat) === 0) {parts.push(...marker(cx + (straightX ? 0 : 0.38), cy + (straightX ? 0.38 : 0), 10));}
        return parts;
    }
    for (const [on, dx, dy] of [[tile.xMinus, -1, 0], [tile.xPlus, 1, 0], [tile.yMinus, 0, -1], [tile.yPlus, 0, 1]] as const)
    {
        if (on) {parts.push(pipe(cx + dx * 0.25, cy + dy * 0.25, 0.5, dx !== 0));}
    }
    parts.push({ shape: "box", x: cx, y: cy, z: 0, width: 0.42, depth: 0.42, height: pipeBase + 4, colour: "ruinConcreteDark" });
    return parts;
}

// A road's marker posts, on straight tiles every `beat` tiles, alternating sides.
function roadParts(x: number, y: number, tile: LineTile): StructurePart[]
{
    const straightX = tile.xMinus && tile.xPlus;
    if (!straightX && !(tile.yMinus && tile.yPlus) || wrap(x + y, beat) !== 0) {return [];}
    const side = wrap(Math.floor((x + y) / beat), 2) === 0 ? 0.45 : -0.45;
    return marker(x + 0.5 + (straightX ? 0 : side), y + 0.5 + (straightX ? side : 0), 6);
}

/** The parts the lines on an in-between tile carry: pipelines on their piers, and marker posts along pipelines and roads; the roads and rails themselves are painted. */
export function lineParts(x: number, y: number): StructurePart[]
{
    return linesAt(x, y).flatMap(tile => tile.line === "pipeline" ? pipelineParts(x, y, tile) : tile.line === "road" ? roadParts(x, y, tile) : []);
}
