import { hypot } from "./exact.ts";
import { landscapeViewWidth } from "./iso.ts";

// Scripted flight paths for stage waves. A path is a curve through points in view pixels (480 × 270,
// y down, at drone height), entering from outside the view and mostly leaving it again. Drones fly
// it at an even speed, slower than they chase, so a wave reads as a shape before it is a threat.
// A mirrored copy flips it left for right. The enemies module anchors a path to the scrolling view.

/** The scripted paths a wave's drones can fly. */
export type Pattern = "s-curve" | "swoop" | "loop" | "dive";

interface PathShape {
    points: readonly (readonly [number, number])[];
    /** Speed along the path, as a share of the ship's top speed. */
    speed: number;
    /** Seconds it hovers at the last point before the path ends. */
    hold?: number;
}

const shapes: Record<Pattern, PathShape> = {
    // Snakes down from the top in wide bends across the upper half, out at the right.
    "s-curve": {
        points: [[330, -40], [400, 20], [340, 58], [150, 52], [80, 92], [150, 124], [350, 118], [540, 80]],
        speed: 0.45,
    },
    // In from the top-left, one long arc down and across, out at the right.
    "swoop": {
        points: [[70, -40], [100, 40], [190, 105], [320, 112], [430, 60], [540, 0]],
        speed: 0.5,
    },
    // Down from the top, one vertical loop in the upper third, then on out at the right.
    "loop": {
        points: [[150, -40], [155, 30], [185, 72], [235, 68], [252, 34], [225, 8], [190, 24], [200, 64], [265, 90], [370, 92], [540, 50]],
        speed: 0.45,
    },
    // Drifts down from the top and hovers, nose to the ship, long enough to fire, before its dive.
    "dive": {
        points: [[320, -40], [312, 20], [296, 48]],
        speed: 0.4,
        hold: 1.6,
    },
};

// Samples per curve segment for the even-speed table.
const samples = 24;

interface Table {
    xs: number[];
    ys: number[];
    /** Distance along the path at each sample, in view pixels. */
    at: number[];
}

// A Catmull-Rom curve through the points, sampled with the distance run so far.
function sample(points: readonly (readonly [number, number])[]): Table
{
    const table: Table = { xs: [], ys: [], at: [] };
    const point = (i: number): readonly [number, number] => points[Math.max(0, Math.min(points.length - 1, i))] ?? [0, 0];
    for (let i = 0; i < points.length - 1; i++)
    {
        const [p0, p1, p2, p3] = [point(i - 1), point(i), point(i + 1), point(i + 2)];
        for (let s = i === 0 ? 0 : 1; s <= samples; s++)
        {
            const t = s / samples;
            const blend = (k: 0 | 1): number => 0.5 * (2 * p1[k] + (p2[k] - p0[k]) * t + (2 * p0[k] - 5 * p1[k] + 4 * p2[k] - p3[k]) * t * t + (3 * p1[k] - p0[k] - 3 * p2[k] + p3[k]) * t * t * t);
            const [x, y] = [blend(0), blend(1)];
            const last = table.xs.length - 1;
            const run = last < 0 ? 0 : (table.at[last] ?? 0) + hypot(x - (table.xs[last] ?? x), y - (table.ys[last] ?? y));
            table.xs.push(x);
            table.ys.push(y);
            table.at.push(run);
        }
    }
    return table;
}

const tables = Object.fromEntries(Object.entries(shapes).map(([name, shape]) => [name, sample(shape.points)])) as Record<Pattern, Table>;

/** How far a pattern's path runs, in view pixels. */
export function pathLength(pattern: Pattern): number
{
    const { at } = tables[pattern];
    return at[at.length - 1] ?? 0;
}

/** A pattern's speed along its path, as a share of the ship's top speed. */
export function pathSpeed(pattern: Pattern): number
{
    return shapes[pattern].speed;
}

/** Seconds a pattern hovers at its end. */
export function pathHold(pattern: Pattern): number
{
    return shapes[pattern].hold ?? 0;
}

/** The view point `distance` pixels along a pattern's path (clamped to its ends), mirrored left for right if asked. */
export function pathPoint(pattern: Pattern, distance: number, mirror: boolean): { x: number; y: number }
{
    const { xs, ys, at } = tables[pattern];
    let low = 0;
    let high = at.length - 1;
    while (high - low > 1)
    {
        const middle = (low + high) >> 1;
        if ((at[middle] ?? 0) <= distance) {low = middle;}
        else {high = middle;}
    }
    const span = (at[high] ?? 0) - (at[low] ?? 0);
    const t = span > 0 ? Math.max(0, Math.min(1, (distance - (at[low] ?? 0)) / span)) : 0;
    const x = (xs[low] ?? 0) + ((xs[high] ?? 0) - (xs[low] ?? 0)) * t;
    const y = (ys[low] ?? 0) + ((ys[high] ?? 0) - (ys[low] ?? 0)) * t;
    return { x: mirror ? landscapeViewWidth - x : x, y };
}
