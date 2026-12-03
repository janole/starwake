// Look spike: one scene and one ship model shared by every renderer, so the looks compare fairly.
// World units as in the game: tiles on the ground, heights in game pixels at 480 × 270.
import type { Biome, Prop } from "../src/world.ts";
import { biome, hash, isPatch, isStreet, propAt } from "../src/world.ts";

export const center = { x: 20, y: -40 };
export const radius = 22;

export interface Tile { x: number; y: number; biome: Biome; street: boolean; patch: boolean }
export interface Placed { x: number; y: number; prop: Prop }

export const tiles: Tile[] = [];
export const props: Placed[] = [];
for (let x = center.x - radius; x <= center.x + radius; x++)
{
    for (let y = center.y - radius; y <= center.y + radius; y++)
    {
        const b = biome(x, y);
        tiles.push({ x, y, biome: b, street: b === "city" && isStreet(x, y), patch: isPatch(x, y) });
        const prop = propAt(x, y);
        if (prop) { props.push({ x, y, prop }); }
    }
}

export function tileAt(x: number, y: number): Tile | undefined
{
    const tx = Math.floor(x), ty = Math.floor(y);
    if (Math.abs(tx - center.x) > radius || Math.abs(ty - center.y) > radius) { return undefined; }
    return tiles[(tx - center.x + radius) * (radius * 2 + 1) + (ty - center.y + radius)];
}

export { hash };

// --- The ship: a handful of solid shapes in ship units (nose at +x, right wing at +y, up at +z,
// length 1). The pixel renderer samples them into voxels; the 3D renderer builds meshes from them.
export type Material = "hull" | "hullDark" | "canopy" | "trim" | "glow";

export type Shape =
    | { kind: "ellipsoid"; material: Material; c: [number, number, number]; r: [number, number, number] }
    | { kind: "plate"; material: Material; poly: [number, number][]; z0: number; z1: number }
    | { kind: "fin"; material: Material; poly: [number, number][]; y0: number; y1: number }
    | { kind: "tube"; material: Material; c: [number, number, number]; radius: number; length: number };

const wing: [number, number][] = [[0.1, 0.06], [-0.27, 0.47], [-0.37, 0.47], [-0.3, 0.06]];
const wingTip: [number, number][] = [[-0.22, 0.4], [-0.27, 0.47], [-0.37, 0.47], [-0.355, 0.4]];
const fin: [number, number][] = [[-0.2, 0.02], [-0.43, 0.02], [-0.47, 0.19], [-0.39, 0.19]];
const mirror = (poly: [number, number][]): [number, number][] => poly.map(([x, y]) => [x, -y]);

export const shipShapes: Shape[] = [
    { kind: "plate", material: "hull", poly: wing, z0: -0.025, z1: 0.012 },
    { kind: "plate", material: "hull", poly: mirror(wing), z0: -0.025, z1: 0.012 },
    { kind: "plate", material: "trim", poly: wingTip, z0: -0.03, z1: 0.018 },
    { kind: "plate", material: "trim", poly: mirror(wingTip), z0: -0.03, z1: 0.018 },
    { kind: "tube", material: "hullDark", c: [-0.34, 0.13, -0.005], radius: 0.055, length: 0.28 },
    { kind: "tube", material: "hullDark", c: [-0.34, -0.13, -0.005], radius: 0.055, length: 0.28 },
    { kind: "tube", material: "glow", c: [-0.485, 0.13, -0.005], radius: 0.038, length: 0.03 },
    { kind: "tube", material: "glow", c: [-0.485, -0.13, -0.005], radius: 0.038, length: 0.03 },
    { kind: "ellipsoid", material: "hull", c: [0.02, 0, 0], r: [0.48, 0.105, 0.08] },
    { kind: "ellipsoid", material: "hull", c: [-0.08, 0, 0.035], r: [0.3, 0.085, 0.06] },
    { kind: "fin", material: "hullDark", poly: fin, y0: 0.105, y1: 0.125 },
    { kind: "fin", material: "hullDark", poly: fin, y0: -0.125, y1: -0.105 },
    { kind: "ellipsoid", material: "canopy", c: [0.14, 0, 0.065], r: [0.14, 0.05, 0.048] },
];

function inPoly(poly: [number, number][], x: number, y: number): boolean
{
    let inside = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++)
    {
        const [xi, yi] = poly[i]!, [xj, yj] = poly[j]!;
        if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) { inside = !inside; }
    }
    return inside;
}

/** The material at a ship point, or null; thin plates are widened by `pad` so voxels never miss them. */
export function shipMaterial(x: number, y: number, z: number, pad: number): Material | null
{
    let hit: Material | null = null;
    for (const s of shipShapes)
    {
        let inside = false;
        if (s.kind === "ellipsoid")
        {
            const dx = (x - s.c[0]) / s.r[0], dy = (y - s.c[1]) / s.r[1], dz = (z - s.c[2]) / s.r[2];
            inside = dx * dx + dy * dy + dz * dz <= 1;
        }
        else if (s.kind === "plate")
        {
            inside = z >= s.z0 - pad && z <= s.z1 + pad && inPoly(s.poly, x, y);
        }
        else if (s.kind === "fin")
        {
            inside = y >= s.y0 - pad && y <= s.y1 + pad && inPoly(s.poly, x, z);
        }
        else
        {
            const dy = y - s.c[1], dz = z - s.c[2];
            inside = Math.abs(x - s.c[0]) <= s.length / 2 && dy * dy + dz * dz <= (s.radius + pad * 0.5) ** 2;
        }
        if (inside) { hit = s.material; }
    }
    return hit;
}

/** The ship's lowest and highest z in ship units. */
export const shipZ = { min: -0.09, max: 0.2 };
/** Ship length in game pixels at 480 × 270: 26 px, 1.6× the proof's 16 px ship. */
export const shipLength = 26;
export const shipAltitude = 30;

/** Where the ship is at a time: a slow loop round the scene centre, in tiles, and its ground velocity. */
export function shipPath(t: number): { x: number; y: number; vx: number; vy: number }
{
    const w = 0.22;
    const a = t * w;
    // A figure that is not a circle, so the ship turns both ways.
    const x = center.x + 5.5 * Math.cos(a) + 1.5 * Math.cos(2 * a);
    const y = center.y + 4 * Math.sin(a) + 2 * Math.sin(3 * a) * 0.5;
    const vx = w * (-5.5 * Math.sin(a) - 3 * Math.sin(2 * a));
    const vy = w * (4 * Math.cos(a) + 1.5 * Math.cos(3 * a));
    return { x, y, vx, vy };
}

/** Screen heading of a ground velocity (0 = screen-right, clockwise), undoing the 2:1 squash. */
export function screenHeading(vx: number, vy: number): number
{
    return Math.atan2((vx + vy) * 16, (vx - vy) * 16);
}
