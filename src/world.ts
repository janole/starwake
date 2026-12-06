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
// About this share of towers are spires: tall and slender, the only things above the cap.
const spireShare = 0.03;

/** The four kinds of settlement. */
export type SettlementKind = "colony" | "refinery" | "mining" | "outpost";
/** What a tile belongs to: a settlement of one kind, or the woods or wasteland between them. */
export type Zone = SettlementKind | "woods" | "wasteland";

const settlementKinds: SettlementKind[] = ["colony", "refinery", "mining", "outpost"];

// Settlements are islands, one at most per square cell of `cellTiles`, centred near the cell's
// centre. Each stays at least `rimTiles` inside its cell, so two never touch and in-between land
// always separates them. Tile (0, 0) is a cell corner, so the origin is always in-between land.
const cellTiles = 128;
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

/** The settlement of the cell a tile lies in, or null for an empty cell. */
export function settlementAt(x: number, y: number): SettlementSpot | null
{
    const [cx, cy] = [Math.floor(x / cellTiles), Math.floor(y / cellTiles)];
    if (hash(cx, cy, 20) < emptyShare) {return null;}
    const centreX = (cx + 0.5) * cellTiles + (hash(cx, cy, 21) * 2 - 1) * jitterTiles;
    const centreY = (cy + 0.5) * cellTiles + (hash(cx, cy, 22) * 2 - 1) * jitterTiles;
    const radius = radiusMin + hash(cx, cy, 23) * (radiusMax - radiusMin);
    const stretch = 1 / stretchMax + hash(cx, cy, 24) * (stretchMax - 1 / stretchMax);
    const reach = Math.hypot((x - centreX) / (radius * stretch), (y - centreY) * stretch / radius);
    // Coarse and fine noise rag the edge, as much inwards as out.
    const rag = (valueNoise(x, y, 12, 25) - 0.5) * 0.24 + (valueNoise(x, y, 3, 26) - 0.5) * 0.16;
    return { kind: kindOf(cx, cy), depth: 1 - reach - rag };
}

/** The zone a tile belongs to. */
export function zoneAt(x: number, y: number): Zone
{
    const spot = settlementAt(x, y);
    if (spot && spot.depth > 0) {return spot.kind;}
    const wild = valueNoise(x, y, 32, 7) * 0.88 + valueNoise(x, y, 5, 8) * 0.12;
    return wild < 0.5 ? "wasteland" : "woods";
}

const fringeDepth = 0.2;

/** How close in-between land is to a settlement's edge, 0 from `fringeDepth` out to 1 at the edge, with that settlement's kind. */
export function fringeAt(x: number, y: number): { kind: SettlementKind; near: number } | null
{
    const spot = settlementAt(x, y);
    if (!spot || spot.depth > 0 || spot.depth < -fringeDepth) {return null;}
    return { kind: spot.kind, near: 1 + spot.depth / fringeDepth };
}

/** The height of whatever stands at a point (tile units, not just tile corners), in game pixels: a tower's roof, else the ground. */
export function standingHeight(x: number, y: number): number
{
    const [tx, ty] = [Math.floor(x), Math.floor(y)];
    const prop = propAt(tx, ty);
    if (prop?.kind !== "tower") {return 0;}
    // A tower's footprint is `halfWidth / 16` tiles across, centred on its tile.
    const reach = prop.halfWidth / 32;
    return Math.abs(x - tx - 0.5) <= reach && Math.abs(y - ty - 0.5) <= reach ? prop.height : 0;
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
const avenuePitch = 16;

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

/** Whether the lot a tile lies on is left open: a yard, a pad or a pit floor. More lots are open towards a settlement's edge. */
export function isOpenLot(x: number, y: number, depth: number): boolean
{
    const [lx, ly] = [Math.floor(x / lotPitch), Math.floor(y / lotPitch)];
    return hash(lx, ly, 30) < 0.5 - 0.25 * Math.min(1, depth / 0.5);
}

/** The centre of the lot a tile lies on, in tile units. */
export function lotCentre(x: number, y: number): { x: number; y: number }
{
    return { x: (Math.floor(x / lotPitch) + 0.5) * lotPitch + 0.5, y: (Math.floor(y / lotPitch) + 0.5) * lotPitch + 0.5 };
}

/** Whether a tile is water: an oily canal in a colony core, or an acid channel or pool on a mine. */
export function isWater(x: number, y: number, zone: Zone): boolean
{
    if (zone === "colony") {return Math.abs(valueNoise(x, y, 24, 31) - 0.5) < 0.03;}
    if (zone === "mining") {return Math.abs(valueNoise(x, y, 18, 32) - 0.5) < 0.025 || valueNoise(x, y, 7, 33) > 0.86;}
    return false;
}

/** A tower standing on one tile: its zone, height in pixels, footprint half-width in pixels, look variant. */
export interface Tower {
    kind: "tower";
    zone: SettlementKind;
    height: number;
    halfWidth: number;
    variant: number;
    neon: boolean;
}

/** A tree on one tile, nudged off the tile centre by (dx, dy) pixels. */
export interface Tree {
    kind: "tree";
    shape: number;
    dx: number;
    dy: number;
}

/** Something tall standing on a tile, drawn as a depth-sorted sprite. */
export type Prop = Tower | Tree;

/** The number of tree shapes `propAt` picks from. */
export const treeShapes = 5;
/** The number of window patterns `propAt` picks from. */
export const towerVariants = 4;

/** The tower or tree standing on a tile, if any. */
export function propAt(x: number, y: number): Prop | null
{
    const here = zoneAt(x, y);
    if (here === "woods")
    {
        if (hash(x, y, 10) >= (isPatch(x, y) ? 0.6 : 0.35)) {return null;}
        return {
            kind: "tree",
            shape: Math.floor(hash(x, y, 11) * treeShapes),
            dx: Math.floor(hash(x, y, 12) * 9) - 4,
            dy: Math.floor(hash(x, y, 13) * 5) - 2,
        };
    }
    if (here === "wasteland") {return null;}
    // Settlements still use the placeholder towers, sparser and lower towards the edge.
    const depth = settlementAt(x, y)?.depth ?? 0;
    if (isStreet(x, y) || isWater(x, y, here) || isOpenLot(x, y, depth)) {return null;}
    if (hash(x, y, 10) > 0.6 + 0.3 * Math.min(1, depth / 0.4)) {return null;}
    const heart = Math.min(1, depth / 0.6);
    const steps = (heightCap - 16) / 4 + 1;
    const height = hash(x, y, 15) < spireShare
        ? 64 + 4 * Math.floor(hash(x, y, 11) * 9)
        : 16 + 4 * Math.floor((hash(x, y, 11) * 0.55 + heart * 0.45) * steps);
    return {
        kind: "tower",
        zone: here,
        height,
        halfWidth: 10 + 2 * Math.floor(hash(x, y, 12) * 3),
        variant: Math.floor(hash(x, y, 13) * towerVariants),
        neon: here === "colony" && hash(x, y, 14) < 0.3,
    };
}
