import type { StructurePart } from "./structures.ts";
import { structureAt } from "./structures.ts";
import { airAltitude, avenuePitch, pixelTiles, zoneAt } from "./world.ts";

// What the ship and the drones slide around: everything solid at their height, worked out from the
// drawn structure parts so the two can't drift apart. Spires also stop shots; a mine's slim struts
// don't. Parts too close together to fly between become one shape without pockets: the hull of two
// circles, or one circle round more. Pure like the world it reads; nothing here moves or draws.

/** Something solid in the air layer, in tile units: the hull round two circles (one circle when both ends are the same). */
export interface Solid {
    x0: number;
    y0: number;
    r0: number;
    x1: number;
    y1: number;
    r1: number;
    /** Whether bolts and orbs end on it. */
    stopsShots: boolean;
}

interface Circle {
    x: number;
    y: number;
    radius: number;
}

/** The ship's radius against solids, in tiles: a little inside its wing tips (0.54), so they brush past a leg without showing through it. */
export const shipReach = 0.42;

// A part counts if it crosses these heights, in game pixels round the air layer.
const [low, high] = [airAltitude - 5, airAltitude + 5];
// Ropes and cables are thinner than this, in tiles.
const ropeWidth = 0.05;
const lights: readonly (string | undefined)[] = ["glow", "blink", "beam", "flame"];
// From this radius in tiles a spire can hide an air thing for long.
const hidingRadius = 0.5;

// The circles a part fills at the ship's height: one, or one at each end of a long part.
function circlesOf(part: StructurePart): Circle[]
{
    const { width, depth, yaw = 0, tilt = 0 } = part;
    const end = part.z + part.height * Math.cos(tilt);
    const across = Math.min(width, depth);
    if (Math.max(part.z, end) <= low || Math.min(part.z, end) >= high || across < ropeWidth || lights.includes(part.wall)) {return [];}
    // A square counts as the circle of the same area.
    const radius = part.shape === "box" || part.shape === "mast" ? across / Math.sqrt(Math.PI) : across / 2;
    // A leaning part counts where it passes the ship's height.
    const lean = tilt === 0 ? 0 : (airAltitude - part.z) * pixelTiles * Math.tan(tilt);
    const [x, y] = [part.x + Math.sin(yaw) * lean, part.y + Math.cos(yaw) * lean];
    const reach = (Math.max(width, depth) - across) / 2;
    if (reach === 0) {return [{ x, y, radius }];}
    const [dx, dy] = depth > width ? [Math.sin(yaw), Math.cos(yaw)] : [Math.cos(yaw), -Math.sin(yaw)];
    return [-reach, reach].map(along => ({ x: x + dx * along, y: y + dy * along, radius }));
}

// One shape round circles that stand too close together to fly between.
function solidRound(circles: Circle[], stopsShots: boolean): Solid[]
{
    const bySize = [...circles].sort((a, b) => b.radius - a.radius);
    const outer: Circle[] = [];
    for (const circle of bySize)
    {
        if (!outer.some(other => Math.hypot(other.x - circle.x, other.y - circle.y) + circle.radius <= other.radius)) {outer.push(circle);}
    }
    let [a, b] = outer;
    if (!a) {return [];}
    if (outer.length > 2)
    {
        const x = outer.reduce((sum, circle) => sum + circle.x, 0) / outer.length;
        const y = outer.reduce((sum, circle) => sum + circle.y, 0) / outer.length;
        a = { x, y, radius: Math.max(...outer.map(circle => Math.hypot(circle.x - x, circle.y - y) + circle.radius)) };
        b = a;
    }
    b ??= a;
    return [{ x0: a.x, y0: a.y, r0: a.radius, x1: b.x, y1: b.y, r1: b.radius, stopsShots }];
}

// Groups a mine's struts: those with no room for the ship between them belong together.
function strutGroups(circles: Circle[]): Circle[][]
{
    const groups: Circle[][] = [];
    for (const circle of circles)
    {
        const near = groups.filter(group => group.some(other => Math.hypot(other.x - circle.x, other.y - circle.y) < other.radius + circle.radius + 2 * shipReach));
        const merged = [circle, ...near.flat()];
        for (const group of near) {groups.splice(groups.indexOf(group), 1);}
        groups.push(merged);
    }
    return groups;
}

// The solids of the structure standing on a tile. Outside a mine a tile holds at most one spire, which is one solid.
function solidsOn(x: number, y: number): Solid[]
{
    const parts = structureAt(x, y)?.parts ?? [];
    const circles = parts.flatMap(circlesOf);
    if (circles.length === 0) {return [];}
    const struts = zoneAt(x, y) === "mining";
    return (struts ? strutGroups(circles) : [circles]).flatMap(group => solidRound(group, !struts));
}

// A structure never crosses its avenue block (one ground chunk), so solids are worked out once per
// block and the latest blocks kept: enough for the view and everything flying round it.
const blockCap = 256;
const blocks = new Map<string, readonly Solid[]>();

function solidsOfBlock(bx: number, by: number): readonly Solid[]
{
    const key = `${String(bx)},${String(by)}`;
    const known = blocks.get(key);
    if (known) {return known;}
    const solids: Solid[] = [];
    for (let y = by * avenuePitch; y < (by + 1) * avenuePitch; y++)
    {
        for (let x = bx * avenuePitch; x < (bx + 1) * avenuePitch; x++) {solids.push(...solidsOn(x, y));}
    }
    const oldest = blocks.keys().next();
    if (blocks.size >= blockCap && !oldest.done) {blocks.delete(oldest.value);}
    blocks.set(key, solids);
    return solids;
}

/** Every solid of the avenue blocks that a box in tile units touches; some may lie outside the box. */
export function solidsIn(x0: number, y0: number, x1: number, y1: number): Solid[]
{
    const solids: Solid[] = [];
    for (let by = Math.floor(y0 / avenuePitch); by <= Math.floor(y1 / avenuePitch); by++)
    {
        for (let bx = Math.floor(x0 / avenuePitch); bx <= Math.floor(x1 / avenuePitch); bx++) {solids.push(...solidsOfBlock(bx, by));}
    }
    return solids;
}

/** Whether a solid is a spire wide enough to hide an air thing behind it: a reactor, or a launch tower with its rocket. */
export function hidesAir(solid: Solid): boolean
{
    return solid.stopsShots && Math.max(solid.r0, solid.r1) >= hidingRadius;
}

/** How far a point is from a solid's edge (below 0 inside it), and the unit direction straight out. */
export function edgeOf(solid: Solid, x: number, y: number): { distance: number; nx: number; ny: number }
{
    const [dx, dy] = [solid.x1 - solid.x0, solid.y1 - solid.y0];
    const length = Math.hypot(dx, dy);
    let along = 0;
    if (length > 0)
    {
        // The hull is a row of circles whose radius changes evenly; the nearest one lies a little off
        // the point's foot, as the sides taper.
        const taper = (solid.r0 - solid.r1) / length;
        const foot = ((x - solid.x0) * dx + (y - solid.y0) * dy) / length;
        const aside = Math.abs((x - solid.x0) * dy - (y - solid.y0) * dx) / length;
        along = Math.max(0, Math.min(1, (foot - aside * taper / Math.sqrt(1 - taper * taper)) / length));
    }
    const [ox, oy] = [x - solid.x0 - dx * along, y - solid.y0 - dy * along];
    const radius = solid.r0 + (solid.r1 - solid.r0) * along;
    const off = Math.hypot(ox, oy);
    // Dead centre has no way out of its own, so it takes a fixed one, across the hull.
    if (off < 1e-9) {return { distance: -radius, nx: length > 0 ? -dy / length : 1, ny: length > 0 ? dx / length : 0 };}
    return { distance: off - radius, nx: ox / off, ny: oy / off };
}

/** Moves a round body out of every solid it overlaps, by the shortest way, and calls `touched` with the direction out of each. */
export function pushOut(body: { x: number; y: number }, reach: number, touched?: (nx: number, ny: number) => void): void
{
    const around = reach + 0.5;
    // Solids stand far enough apart that one push nearly always does; a second look settles the rest.
    const solids = solidsIn(body.x - around, body.y - around, body.x + around, body.y + around);
    for (let pass = 0; pass < 3; pass++)
    {
        let moved = false;
        for (const solid of solids)
        {
            const { distance, nx, ny } = edgeOf(solid, body.x, body.y);
            const depth = reach - distance;
            if (depth <= 1e-9) {continue;}
            body.x += nx * depth;
            body.y += ny * depth;
            touched?.(nx, ny);
            moved = true;
        }
        if (!moved) {return;}
    }
}

/** Where a shot's path this step, from (x0, y0) to (x1, y1) in tiles, first meets something that stops shots, or null. */
export function shotStop(x0: number, y0: number, x1: number, y1: number): { x: number; y: number } | null
{
    const length = Math.hypot(x1 - x0, y1 - y0);
    const [ux, uy] = length > 0 ? [(x1 - x0) / length, (y1 - y0) / length] : [0, 0];
    const touch = 0.005;
    let first = Infinity;
    for (const solid of solidsIn(Math.min(x0, x1), Math.min(y0, y1), Math.max(x0, x1), Math.max(y0, y1)))
    {
        if (!solid.stopsShots) {continue;}
        // Nothing is nearer than the edge distance, so the path can advance by it without missing anything.
        let along = 0;
        while (along <= length && along < first)
        {
            const { distance } = edgeOf(solid, x0 + ux * along, y0 + uy * along);
            if (distance <= touch)
            {
                first = along;
                break;
            }
            along += distance;
        }
    }
    return first === Infinity ? null : { x: x0 + ux * first, y: y0 + uy * first };
}

/**
 * Which way a flyer should turn to miss the nearest solid ahead: -1 or 1 (towards a growing angle),
 * or 0 if its way is clear. The direction is a unit vector; `reach` is the flyer's radius and
 * `ahead` how far it looks, in tiles.
 */
export function turnAround(x: number, y: number, dx: number, dy: number, reach: number, ahead: number): -1 | 0 | 1
{
    let nearest = ahead;
    let turn: -1 | 0 | 1 = 0;
    for (const solid of solidsIn(Math.min(x, x + dx * ahead) - 2, Math.min(y, y + dy * ahead) - 2, Math.max(x, x + dx * ahead) + 2, Math.max(y, y + dy * ahead) + 2))
    {
        // How far along the path each end lies, and how far to its side (towards a growing angle).
        const [along0, along1] = [(solid.x0 - x) * dx + (solid.y0 - y) * dy, (solid.x1 - x) * dx + (solid.y1 - y) * dy];
        const [aside0, aside1] = [dx * (solid.y0 - y) - dy * (solid.x0 - x), dx * (solid.y1 - y) - dy * (solid.x1 - x)];
        const start = Math.min(along0 - solid.r0, along1 - solid.r1);
        // The lane across the path it fills, with the flyer's room on both sides.
        const left = Math.min(aside0 - solid.r0, aside1 - solid.r1) - reach;
        const right = Math.max(aside0 + solid.r0, aside1 + solid.r1) + reach;
        if (Math.max(along0, along1) <= 0 || start >= nearest || left >= 0 || right <= 0) {continue;}
        nearest = start;
        turn = right >= -left ? -1 : 1;
    }
    return turn;
}
