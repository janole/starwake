import { cos, hypot } from "./exact.ts";

// The world is a pure function of tile coordinates: nothing is stored, so it never ends and the
// same coordinates always give the same ground.

const seed = 0x5eed_c0de;

/** A seeded 32-bit hash of an integer tile coordinate, as a number in [0, 1). */
export function hash(x: number, y: number, salt = 0): number
{
    let h = seed ^ Math.imul(salt, 0x27d4eb2d);
    h = Math.imul(h ^ x, 0x85ebca6b);
    h = Math.imul(h ^ (h >>> 13) ^ y, 0xc2b2ae35);
    h = Math.imul(h ^ (h >>> 16), 0x9e3779b1);
    h ^= h >>> 15;
    return (h >>> 0) / 4294967296;
}

function smooth(t: number): number
{
    return t * t * (3 - 2 * t);
}

/** Smooth value noise in [0, 1) with lattice cells `cell` tiles wide. */
export function valueNoise(x: number, y: number, cell: number, salt = 0): number
{
    const gx = x / cell;
    const gy = y / cell;
    const x0 = Math.floor(gx);
    const y0 = Math.floor(gy);
    const tx = smooth(gx - x0);
    const ty = smooth(gy - y0);
    const top = hash(x0, y0, salt) + (hash(x0 + 1, y0, salt) - hash(x0, y0, salt)) * tx;
    const bottom = hash(x0, y0 + 1, salt) + (hash(x0 + 1, y0 + 1, salt) - hash(x0, y0 + 1, salt)) * tx;
    return top + (bottom - top) * ty;
}

/** The height the ship, the drones and all their shots fly at, in game pixels. */
export const airAltitude = 48;
/** Ordinary structures stay at or below this height in game pixels, under the air layer; only spires rise above it. */
export const heightCap = 40;
/** The parts an open frame carries over the air layer (a crane's girder, a headframe's head) stay at or above this height in game pixels, so the ship flies under them. */
export const overheadClear = 60;

/** Game pixels of height per tile, so round parts (balls, pipes) can be sized in tiles alone: a scene unit of height is a tile, and a game pixel of height is √2 / 32 / cos 30° of it. */
export const pixelTiles = Math.SQRT2 / 32 / cos(Math.PI / 6);

/** The four kinds of settlement. */
export type SettlementKind = "colony" | "refinery" | "mining" | "outpost";
/** What a tile belongs to: a settlement of one kind, or the woods or wasteland between them. */
export type Zone = SettlementKind | "woods" | "wasteland";

const settlementKinds: SettlementKind[] = ["colony", "refinery", "mining", "outpost"];

// Settlements are islands, one at most per square cell of `cellTiles`, centred near the cell's
// centre. Each stays at least `rimTiles` inside its cell, so two never touch and in-between land
// always separates them. Tile (0, 0) is a cell corner, so the origin is always in-between land.
/** Tiles along each side of the square cells that hold at most one settlement each. */
export const cellTiles = 128;
const jitterTiles = 6;
const rimTiles = 4;
// Radius range in tiles before stretching and ragging; `stretchMax` and `ragMax` bound how far
// an edge can reach past it.
const radiusMin = 36;
const radiusMax = 40;
const stretchMax = 1.12;
const ragMax = 0.2;
const emptyShare = 0.1;
if (radiusMax * stretchMax * (1 + ragMax) + jitterTiles + rimTiles > cellTiles / 2)
{
    throw new Error("Settlements must stay inside their cells.");
}

// The coarser field: cells come in blocks of 2 × 2 (the four round tile (0, 0) form one), and each
// block deals the four kinds out to its cells in its own order, so neighbours in a block differ.
function kindOf(cx: number, cy: number): SettlementKind
{
    const [bx, by] = [Math.floor((cx + 1) / 2), Math.floor((cy + 1) / 2)];
    const order = [...settlementKinds];
    for (let i = order.length - 1; i > 0; i--)
    {
        const j = Math.floor(hash(bx, by, 27 + i) * (i + 1));
        [order[i], order[j]] = [order[j] ?? "colony", order[i] ?? "colony"];
    }
    return order[wrap(cx + 1, 2) + 2 * wrap(cy + 1, 2)] ?? "colony";
}

/** The settlement whose cell a tile lies in: its kind and how deep in the tile is (1 at its heart, 0 at its edge, below 0 outside). */
export interface SettlementSpot {
    kind: SettlementKind;
    depth: number;
}

// The centre of a cell's settlement, in tile units.
function centreOf(cx: number, cy: number): { x: number; y: number }
{
    return {
        x: (cx + 0.5) * cellTiles + (hash(cx, cy, 21) * 2 - 1) * jitterTiles,
        y: (cy + 0.5) * cellTiles + (hash(cx, cy, 22) * 2 - 1) * jitterTiles,
    };
}

/** The centre of the settlement in a cell (in cell units), in tile units, or null for an empty cell. */
export function settlementCentre(cx: number, cy: number): { x: number; y: number } | null
{
    return hash(cx, cy, 20) < emptyShare ? null : centreOf(cx, cy);
}

/** The settlement of the cell a tile lies in, or null for an empty cell. */
export function settlementAt(x: number, y: number): SettlementSpot | null
{
    const [cx, cy] = [Math.floor(x / cellTiles), Math.floor(y / cellTiles)];
    if (hash(cx, cy, 20) < emptyShare) {return null;}
    const centre = centreOf(cx, cy);
    const radius = radiusMin + hash(cx, cy, 23) * (radiusMax - radiusMin);
    const stretch = 1 / stretchMax + hash(cx, cy, 24) * (stretchMax - 1 / stretchMax);
    const reach = hypot((x - centre.x) / (radius * stretch), (y - centre.y) * stretch / radius);
    // Coarse and fine noise rag the edge, as much inwards as out.
    const rag = (valueNoise(x, y, 12, 25) - 0.5) * 0.24 + (valueNoise(x, y, 3, 26) - 0.5) * 0.16;
    return { kind: kindOf(cx, cy), depth: 1 - reach - rag };
}

/** Tiles along each side of a colony core's landmark: two lots and the street between them. */
export const landmarkTiles = 7;

/** The first tile of the landmark of the colony core whose cell a tile lies in, or null in any other cell. The landmark fills the middle of the avenue block round the core's centre, so it lies well inside one ground chunk. */
export function landmarkOf(x: number, y: number): { x: number; y: number } | null
{
    const [cx, cy] = [Math.floor(x / cellTiles), Math.floor(y / cellTiles)];
    if (hash(cx, cy, 20) < emptyShare || kindOf(cx, cy) !== "colony") {return null;}
    const centre = centreOf(cx, cy);
    const inset = (avenuePitch - landmarkTiles + 1) / 2;
    return { x: Math.floor(centre.x / avenuePitch) * avenuePitch + inset, y: Math.floor(centre.y / avenuePitch) * avenuePitch + inset };
}

/** Whether a tile lies under a colony core's landmark. */
export function inLandmark(x: number, y: number): boolean
{
    const mark = landmarkOf(x, y);
    return mark !== null && x >= mark.x && x < mark.x + landmarkTiles && y >= mark.y && y < mark.y + landmarkTiles;
}

/** The first tile of the launch lot of the outpost whose cell a tile lies in (the lot round the outpost's centre, which holds its launch tower), or null in any other cell. */
export function launchLotOf(x: number, y: number): { x: number; y: number } | null
{
    const [cx, cy] = [Math.floor(x / cellTiles), Math.floor(y / cellTiles)];
    if (hash(cx, cy, 20) < emptyShare || kindOf(cx, cy) !== "outpost") {return null;}
    const centre = centreOf(cx, cy);
    return { x: Math.floor(centre.x / lotPitch) * lotPitch + 1, y: Math.floor(centre.y / lotPitch) * lotPitch + 1 };
}

/** The field that splits in-between land: wasteland below 0.5, woods from 0.5 up, deeper in the woods the higher. */
export function wildAt(x: number, y: number): number
{
    return valueNoise(x, y, 32, 7) * 0.88 + valueNoise(x, y, 5, 8) * 0.12;
}

/** The zone a tile belongs to. */
export function zoneAt(x: number, y: number): Zone
{
    const spot = settlementAt(x, y);
    if (spot && spot.depth > 0) {return spot.kind;}
    return wildAt(x, y) < 0.5 ? "wasteland" : "woods";
}

const fringeDepth = 0.2;

/** How close in-between land is to a settlement's edge, 0 from `fringeDepth` out to 1 at the edge, with that settlement's kind. */
export function fringeAt(x: number, y: number): { kind: SettlementKind; near: number } | null
{
    const spot = settlementAt(x, y);
    if (!spot || spot.depth > 0 || spot.depth < -fringeDepth) {return null;}
    return { kind: spot.kind, near: 1 + spot.depth / fringeDepth };
}

/** Whether a tile falls in one of the darker patches that break up woods and wasteland ground. */
export function isPatch(x: number, y: number): boolean
{
    const terrain = valueNoise(x, y, 12) * 0.75 + valueNoise(x, y, 3, 1) * 0.25;
    return terrain < 0.45;
}

// Settlements are laid out in lots of 3 × 3 tiles between one-tile streets; every fourth street
// is an avenue. Ground chunks hold whole lots, so nothing built on a lot crosses a chunk border.
/** Tiles from one street to the next. */
export const lotPitch = 4;
/** Tiles from one avenue to the next. */
export const avenuePitch = 16;

function wrap(value: number, pitch: number): number
{
    return ((value % pitch) + pitch) % pitch;
}

/** Whether a settlement tile is a street rather than part of a lot. */
export function isStreet(x: number, y: number): boolean
{
    return wrap(x, lotPitch) === 0 || wrap(y, lotPitch) === 0;
}

/** Whether a street tile is part of an avenue along x (`"x"`), along y (`"y"`), a crossing of both, or neither. */
export function avenueAt(x: number, y: number): "x" | "y" | "both" | null
{
    const [alongX, alongY] = [wrap(y, avenuePitch) === 0, wrap(x, avenuePitch) === 0];
    if (alongX && alongY) {return "both";}
    return alongX ? "x" : alongY ? "y" : null;
}

/** The centre of the lot a tile lies on, in tile units. */
export function lotCentre(x: number, y: number): { x: number; y: number }
{
    return { x: (Math.floor(x / lotPitch) + 0.5) * lotPitch + 0.5, y: (Math.floor(y / lotPitch) + 0.5) * lotPitch + 0.5 };
}

/** An open pit on a mine: its rim's centre and radius in tile units. */
export interface Pit {
    x: number;
    y: number;
    radius: number;
}

/** The open pit in the avenue block a tile lies in, or null if the block holds none. Pits sit in the middle of blocks deep inside a mine, so they never reach an avenue or the mine's edge; a block is one ground chunk. */
export function pitOf(x: number, y: number): Pit | null
{
    const [bx, by] = [Math.floor(x / avenuePitch), Math.floor(y / avenuePitch)];
    const middle = { x: (bx + 0.5) * avenuePitch + 0.5, y: (by + 0.5) * avenuePitch + 0.5 };
    const spot = settlementAt(middle.x, middle.y);
    if (spot?.kind !== "mining" || spot.depth < 0.3 || hash(bx, by, 34) > 0.5) {return null;}
    const radius = 4.5 + hash(bx, by, 35) * 2;
    const room = avenuePitch / 2 - 1 - radius;
    return { x: middle.x + (hash(bx, by, 36) * 2 - 1) * room, y: middle.y + (hash(bx, by, 37) * 2 - 1) * room, radius };
}

/** Whether a tile lies within `margin` tiles of an open pit's rim, or inside it. */
export function nearPit(x: number, y: number, margin = 0): boolean
{
    const pit = pitOf(x, y);
    if (!pit) {return false;}
    const [nx, ny] = [Math.max(x, Math.min(pit.x, x + 1)), Math.max(y, Math.min(pit.y, y + 1))];
    return hypot(nx - pit.x, ny - pit.y) < pit.radius + margin;
}

// Acid before dropping lone tiles.
function acidAt(x: number, y: number): boolean
{
    return (Math.abs(valueNoise(x, y, 18, 32) - 0.5) < 0.025 || valueNoise(x, y, 5, 33) > 0.88) && !nearPit(x, y, 1);
}

/** Whether a tile is water: an oily canal in a colony core, or an acid channel or pool on a mine (never round its pits, and never a lone tile). */
export function isWater(x: number, y: number, zone: Zone): boolean
{
    if (zone === "colony") {return Math.abs(valueNoise(x, y, 24, 31) - 0.5) < 0.025 && !inLandmark(x, y);}
    if (zone === "mining") {return acidAt(x, y) && (acidAt(x - 1, y) || acidAt(x + 1, y) || acidAt(x, y - 1) || acidAt(x, y + 1));}
    return false;
}

/** Whether a street tile crosses water on a bridge. In a colony core only avenues bridge the canal, so it runs unbroken between them. */
export function isBridge(x: number, y: number, zone: Zone): boolean
{
    return isStreet(x, y) && isWater(x, y, zone) && (zone !== "colony" || avenueAt(x, y) !== null);
}
