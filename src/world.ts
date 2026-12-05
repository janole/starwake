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

/** The three placeholder landscapes the ground is made of. */
export type Biome = "city" | "woods" | "fallow";

// Two low-frequency fields pick the biome: one says where the cities are, the other splits the
// open land into woods and fallow. A little fine noise makes the edges ragged.
function cityNoise(x: number, y: number): number
{
    return valueNoise(x, y, 40, 5) * 0.88 + valueNoise(x, y, 5, 6) * 0.12;
}

const cityAbove = 0.6;

/** The biome at integer tile coordinates. */
export function biome(x: number, y: number): Biome
{
    if (cityNoise(x, y) > cityAbove) {return "city";}
    const wild = valueNoise(x, y, 32, 7) * 0.88 + valueNoise(x, y, 5, 8) * 0.12;
    return wild < 0.5 ? "fallow" : "woods";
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

/** Whether a tile falls in one of the darker patches that break up woods and fallow ground. */
export function isPatch(x: number, y: number): boolean
{
    const terrain = valueNoise(x, y, 12) * 0.75 + valueNoise(x, y, 3, 1) * 0.25;
    return terrain < 0.45;
}

// City blocks are 3 × 3 tiles between one-tile streets.
const blockPitch = 4;

/** Whether a city tile is a street rather than part of a block. */
export function isStreet(x: number, y: number): boolean
{
    return x % blockPitch === 0 || y % blockPitch === 0;
}

/** A tower standing on one tile: height in pixels, footprint half-width in pixels, look variant. */
export interface Tower {
    kind: "tower";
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
    const here = biome(x, y);
    if (here === "city")
    {
        if (isStreet(x, y) || hash(x, y, 10) > 0.75) {return null;}
        // Towers grow taller towards the heart of the city, up to the cap; spires rise 64–96 px.
        const heart = Math.min(1, (cityNoise(x, y) - cityAbove) / 0.12);
        const steps = (heightCap - 16) / 4 + 1;
        const height = hash(x, y, 15) < spireShare
            ? 64 + 4 * Math.floor(hash(x, y, 11) * 9)
            : 16 + 4 * Math.floor((hash(x, y, 11) * 0.55 + heart * 0.45) * steps);
        return {
            kind: "tower",
            height,
            halfWidth: 10 + 2 * Math.floor(hash(x, y, 12) * 3),
            variant: Math.floor(hash(x, y, 13) * towerVariants),
            neon: hash(x, y, 14) < 0.3,
        };
    }
    if (here === "woods" && hash(x, y, 10) < (isPatch(x, y) ? 0.6 : 0.35))
    {
        return {
            kind: "tree",
            shape: Math.floor(hash(x, y, 11) * treeShapes),
            dx: Math.floor(hash(x, y, 12) * 9) - 4,
            dy: Math.floor(hash(x, y, 13) * 5) - 2,
        };
    }
    return null;
}
