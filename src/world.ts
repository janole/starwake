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

/** What a ground tile is made of. */
export type TileKind = "field" | "hollow";

/** The kind of the tile at integer tile coordinates. */
export function tileKind(x: number, y: number): TileKind
{
    const terrain = valueNoise(x, y, 12) * 0.75 + valueNoise(x, y, 3, 1) * 0.25;
    return terrain < 0.45 ? "hollow" : "field";
}
