import { cos, hypot, sin } from "./exact.ts";
import { isOpenMiningLot, miningStructureAt, pitRamp } from "./mining.ts";
import { avenuePitch, hash, isBridge, isStreet, isWater, nearPit, pitOf, zoneAt } from "./world.ts";

// Where the mine's haul trucks drive, as a pure function of the scene clock: nothing is stored or
// simulated, so chunks can come and go and the checks can pose the clock for the same frame.
//
// Avenue blocks are grouped in squares of 2 × 2, and each square splits into rectangles of one,
// two or four blocks. A rectangle wholly on a mine may get a loop: trucks drive round it clockwise
// on screen, in the lane by the rectangle, so it is always on their right. Rectangles never
// overlap, so an avenue between two of them carries their two loops in its two lanes, one each
// way; at a crossing each loop turns in its own corner; two trucks never share a lane, and nothing
// needs to stop for anything else. A rectangle holding a pit whose ramp starts on the avenue side
// sends its trucks in, two half a lap apart so they never meet on the ramp: it turns off the avenue, drives down the ramp to the floor, loads,
// turns round and comes back up, and tips its load at a stop on the far side of the loop. Lanes
// no loop uses hold the odd parked truck.

/** Where a truck stands: its centre in tile units, the way it faces, and whether its bed is heaped with ore. */
export interface TruckPose {
    x: number;
    y: number;
    headingX: number;
    headingY: number;
    loaded: boolean;
}

/** A stop on a route, `at` tiles along it, held for `wait` seconds; `flip` loads or tips the bed. */
interface Stop {
    at: number;
    wait: number;
    flip: boolean;
}

/** A closed route and the trucks on it, evenly spaced in time. */
export interface Route {
    points: [number, number][];
    /** Tiles along the route to each point. */
    distances: number[];
    length: number;
    stops: Stop[];
    /** Tiles per second. */
    speed: number;
    /** Seconds per lap, stops included. */
    period: number;
    trucks: number;
    phase: number;
    loadedAtStart: boolean;
}

/** A rectangle of avenue blocks, in block units, inclusive. */
interface Rect {
    bx0: number;
    by0: number;
    bx1: number;
    by1: number;
}

/** A rectangle and the loop round it, if it has one. */
interface Loop {
    rect: Rect;
    route: Route | null;
}

/** How far the lane by the block sits from the avenue tile's first edge: 0.75 on its far side, 0.25 on its near side. */
export const laneInset = 0.25;
const corner = 0.3;
const nowhere: [number, number] = [0, 0];
const square = 2;

function wrap(value: number, pitch: number): number
{
    return ((value % pitch) + pitch) % pitch;
}

// A rectangle's avenue tiles all lie on a mine.
function onMine(rect: Rect): boolean
{
    const [x0, y0, x1, y1] = [rect.bx0 * avenuePitch, rect.by0 * avenuePitch, (rect.bx1 + 1) * avenuePitch, (rect.by1 + 1) * avenuePitch];
    for (let x = x0; x <= x1; x++)
    {
        if (zoneAt(x, y0) !== "mining" || zoneAt(x, y1) !== "mining") {return false;}
    }
    for (let y = y0; y <= y1; y++)
    {
        if (zoneAt(x0, y) !== "mining" || zoneAt(x1, y) !== "mining") {return false;}
    }
    return true;
}

// The rectangles a square of 2 × 2 blocks splits into.
function rectsOf(sx: number, sy: number): Rect[]
{
    const [bx, by] = [sx * square, sy * square];
    const roll = hash(sx, sy, 400);
    if (roll < 0.15) {return [{ bx0: bx, by0: by, bx1: bx + 1, by1: by + 1 }];}
    if (roll < 0.35) {return [0, 1].map(i => ({ bx0: bx, by0: by + i, bx1: bx + 1, by1: by + i }));}
    if (roll < 0.55) {return [0, 1].map(i => ({ bx0: bx + i, by0: by, bx1: bx + i, by1: by + 1 }));}
    return [0, 1, 2, 3].map(i => ({ bx0: bx + (i % 2), by0: by + Math.floor(i / 2), bx1: bx + (i % 2), by1: by + Math.floor(i / 2) }));
}

function singles(rect: Rect): Rect[]
{
    const out: Rect[] = [];
    for (let by = rect.by0; by <= rect.by1; by++)
    {
        for (let bx = rect.bx0; bx <= rect.bx1; bx++) {out.push({ bx0: bx, by0: by, bx1: bx, by1: by });}
    }
    return out;
}

// Whether a truck can drive across a tile off the avenues: dry mine ground inside a pit, or with
// nothing standing on it.
function clear(x: number, y: number): boolean
{
    if (zoneAt(x, y) !== "mining" || isWater(x, y, "mining")) {return false;}
    if (nearPit(x, y)) {return true;}
    return isStreet(x, y) ? miningStructureAt(x, y) === null : isOpenMiningLot(x, y);
}

/** A detour off a loop's avenue into a pit: where it leaves the lane, which way the loop runs there and which way is in, and the ramp. */
interface Spur {
    edge: "top" | "bottom";
    junction: [number, number];
    ahead: [number, number];
    inward: [number, number];
    rim: [number, number];
    floor: [number, number];
}

// Whether the way from a lane at `from` along y to a pit's rim at `to`, at x, crosses only clear tiles.
function wayClear(x: number, from: number, to: number): boolean
{
    for (let y = Math.floor(Math.min(from, to)); y <= Math.floor(Math.max(from, to)); y++)
    {
        if (y === Math.floor(from)) {continue;}
        if (!clear(Math.floor(x - 0.2), y) || !clear(Math.floor(x + 0.2), y)) {return false;}
    }
    return true;
}

// The detour into the pit of one of a rectangle's blocks, if its ramp starts on the side facing the
// rectangle's own avenue and the way there is clear.
function spurOf(rect: Rect): Spur | null
{
    for (let by = rect.by0; by <= rect.by1; by++)
    {
        for (let bx = rect.bx0; bx <= rect.bx1; bx++)
        {
            const pit = pitOf((bx + 0.5) * avenuePitch, (by + 0.5) * avenuePitch);
            if (!pit) {continue;}
            const { rim, floor } = pitRamp(pit);
            const down = rim[1] > pit.y;
            if (down ? by !== rect.by1 : by !== rect.by0) {continue;}
            const lane = down ? (by + 1) * avenuePitch + laneInset : by * avenuePitch + 1 - laneInset;
            const x = rim[0];
            if (x < bx * avenuePitch + 2 || x > (bx + 1) * avenuePitch - 1) {continue;}
            if (!wayClear(x, lane, rim[1])) {continue;}
            return down
                ? { edge: "bottom", junction: [x, lane], ahead: [-1, 0], inward: [0, -1], rim, floor }
                : { edge: "top", junction: [x, lane], ahead: [1, 0], inward: [0, 1], rim, floor };
        }
    }
    return null;
}

// A rounded turn at a corner point: in from `from`, out towards `to`, as a short run of points.
function turn(point: [number, number], from: [number, number], to: [number, number]): [number, number][]
{
    const [px, py] = point;
    const a: [number, number] = [px - from[0] * corner, py - from[1] * corner];
    const b: [number, number] = [px + to[0] * corner, py + to[1] * corner];
    const out: [number, number][] = [];
    for (let i = 0; i <= 4; i++)
    {
        const t = i / 4;
        out.push([(1 - t) * (1 - t) * a[0] + 2 * (1 - t) * t * px + t * t * b[0], (1 - t) * (1 - t) * a[1] + 2 * (1 - t) * t * py + t * t * b[1]]);
    }
    return out;
}

// The detour's points from leaving the lane to rejoining it: in, down the ramp, round a small turn
// on the floor and back the same way.
function spurPoints(spur: Spur): { points: [number, number][]; floorAt: number }
{
    const { junction, ahead, inward, rim, floor } = spur;
    const opposite: [number, number] = [-inward[0], -inward[1]];
    const down: [number, number] = [floor[0] - rim[0], floor[1] - rim[1]];
    const reach = hypot(down[0], down[1]);
    const [dx, dy] = [down[0] / reach, down[1] / reach];
    const side: [number, number] = [-dy, dx];
    const loopRadius = 0.3;
    const round: [number, number][] = [];
    for (let i = 1; i < 8; i++)
    {
        const angle = Math.PI * (i / 8) * 2;
        round.push([floor[0] + side[0] * loopRadius * (1 - cos(angle)) + dx * loopRadius * sin(angle), floor[1] + side[1] * loopRadius * (1 - cos(angle)) + dy * loopRadius * sin(angle)]);
    }
    const into = turn(junction, ahead, inward);
    const points: [number, number][] = [...into, rim, floor];
    return { points: [...points, ...round, floor, rim, ...turn(junction, opposite, ahead)], floorAt: points.length - 1 };
}

function measure(points: [number, number][]): number[]
{
    const distances = [0];
    for (let i = 1; i < points.length; i++)
    {
        const [a, b] = [points[i - 1] ?? nowhere, points[i] ?? nowhere];
        distances.push((distances[i - 1] ?? 0) + hypot(b[0] - a[0], b[1] - a[1]));
    }
    return distances;
}

// The loop round a rectangle: clockwise on screen (+x along its top, +y down its right side), in
// the lane by the rectangle, with rounded corners, a detour into a pit if it has one, and a stop.
function routeOf(rect: Rect): Route
{
    const [x0, y0, x1, y1] = [rect.bx0 * avenuePitch + 1 - laneInset, rect.by0 * avenuePitch + 1 - laneInset, (rect.bx1 + 1) * avenuePitch + laneInset, (rect.by1 + 1) * avenuePitch + laneInset];
    const salt = rect.bx0 * 7919 + rect.by0;
    const spur = spurOf(rect);
    const sides: { from: [number, number]; to: [number, number]; along: [number, number]; edge: "top" | "right" | "bottom" | "left" }[] = [
        { from: [x0, y0], to: [x1, y0], along: [1, 0], edge: "top" },
        { from: [x1, y0], to: [x1, y1], along: [0, 1], edge: "right" },
        { from: [x1, y1], to: [x0, y1], along: [-1, 0], edge: "bottom" },
        { from: [x0, y1], to: [x0, y0], along: [0, -1], edge: "left" },
    ];
    const points: [number, number][] = [];
    const marks: { index: number; wait: number; flip: boolean }[] = [];
    const stopEdge = spur ? (spur.edge === "top" ? "bottom" : "top") : hash(salt, 0, 402) < 0.5 ? "top" : "bottom";
    sides.forEach((side, i) =>
    {
        const before = sides[(i + 3) % 4]?.along ?? [0, 0];
        points.push(...turn(side.from, before, side.along));
        const middle: [number, number] = [(side.from[0] + side.to[0]) / 2, (side.from[1] + side.to[1]) / 2];
        if (spur && side.edge === spur.edge)
        {
            const { points: detour, floorAt } = spurPoints(spur);
            marks.push({ index: points.length + floorAt, wait: 5, flip: true });
            points.push(...detour);
        }
        else if (side.edge === stopEdge && (spur || hash(salt, 1, 402) < 0.5))
        {
            marks.push({ index: points.length, wait: spur ? 4 : 2 + hash(salt, 2, 402) * 3, flip: spur !== null });
            points.push(middle);
        }
    });
    points.push(points[0] ?? [x0, y0]);
    const distances = measure(points);
    const length = distances.at(-1) ?? 0;
    const stops = marks.map(mark => ({ at: distances[mark.index] ?? 0, wait: mark.wait, flip: mark.flip })).sort((a, b) => a.at - b.at);
    const speed = 0.7 + hash(salt, 3, 402) * 0.3;
    return {
        points,
        distances,
        length,
        stops,
        speed,
        period: length / speed + stops.reduce((sum, stop) => sum + stop.wait, 0),
        trucks: spur ? 2 : Math.max(1, Math.round(length / 28)),
        phase: hash(salt, 4, 402),
        loadedAtStart: spur ? spur.edge === "bottom" : hash(salt, 5, 402) < 0.5,
    };
}

const loopCache = new Map<string, Loop[]>();

/** The loops of the square of 2 × 2 avenue blocks with square coordinates (sx, sy). */
export function loopsOf(sx: number, sy: number): Loop[]
{
    const key = String(sx) + "," + String(sy);
    const cached = loopCache.get(key);
    if (cached) {return cached;}
    // A rectangle reaching off the mine falls back to its single blocks.
    const rects = rectsOf(sx, sy).flatMap(rect => onMine(rect) ? [rect] : singles(rect));
    const loops = rects.map(rect => ({ rect, route: onMine(rect) && hash(rect.bx0, rect.by0, 403) < 0.85 ? routeOf(rect) : null }));
    if (loopCache.size > 512) {loopCache.clear();}
    loopCache.set(key, loops);
    return loops;
}

/** Tiles along each side of the squares of avenue blocks that loops are laid out in. */
export const squareTiles = square * avenuePitch;

// The loop over the block with block coordinates (bx, by).
function loopAt(bx: number, by: number): Loop | undefined
{
    return loopsOf(Math.floor(bx / square), Math.floor(by / square)).find(({ rect }) => bx >= rect.bx0 && bx <= rect.bx1 && by >= rect.by0 && by <= rect.by1);
}

/** Where the truck `index` of a route stands at `seconds` on the scene clock. */
export function truckPose(route: Route, index: number, seconds: number): TruckPose
{
    let time = wrap(seconds + (route.phase + index / route.trucks) * route.period, route.period);
    let loaded = route.loadedAtStart;
    let previous = 0;
    for (const stop of route.stops)
    {
        const moving = (stop.at - previous) / route.speed;
        if (time < moving) {return { ...pointAt(route, previous + time * route.speed), loaded };}
        time -= moving;
        if (time < stop.wait) {return { ...pointAt(route, stop.at), loaded };}
        time -= stop.wait;
        if (stop.flip) {loaded = !loaded;}
        previous = stop.at;
    }
    const at = Math.min(route.length, previous + time * route.speed);
    return { ...pointAt(route, at), loaded };
}

// The point `at` tiles along a route, facing along the stretch ahead of it (behind it at the end).
function pointAt(route: Route, at: number): { x: number; y: number; headingX: number; headingY: number }
{
    const { points, distances } = route;
    let i = 1;
    while (i < points.length - 1 && (distances[i] ?? 0) <= at) {i++;}
    // Past a stop the truck faces the stretch it leaves on, not the one it came in on.
    while (i < points.length - 1 && (distances[i] ?? 0) - (distances[i - 1] ?? 0) < 1e-6) {i++;}
    const [a, b] = [points[i - 1] ?? nowhere, points[i] ?? nowhere];
    const span = (distances[i] ?? 0) - (distances[i - 1] ?? 0);
    const t = span > 0 ? Math.max(0, Math.min(1, (at - (distances[i - 1] ?? 0)) / span)) : 0;
    const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
    const reach = hypot(dx, dy) || 1;
    return { x: a[0] + dx * t, y: a[1] + dy * t, headingX: dx / reach, headingY: dy / reach };
}

// Whether a loop runs in the lane by block (bx, by) on its given side.
function laneUsed(bx: number, by: number, side: "top" | "bottom" | "left" | "right"): boolean
{
    const loop = loopAt(bx, by);
    if (!loop?.route) {return false;}
    const { rect } = loop;
    return side === "top" ? by === rect.by0 : side === "bottom" ? by === rect.by1 : side === "left" ? bx === rect.bx0 : bx === rect.bx1;
}

/** The parked truck on the stretch of avenue between two crossings that starts at avenue tile (x, y) and runs along x (or y), if any. A stretch holds at most one, in a lane no loop drives. */
export function parkedTruck(x: number, y: number, alongX: boolean): TruckPose | null
{
    if (hash(x, y, alongX ? 404 : 405) > 0.22) {return null;}
    const [bx, by] = [Math.floor(x / avenuePitch), Math.floor(y / avenuePitch)];
    const far = hash(x, y, 406) < 0.5;
    // The far lane is the block after the avenue's own (top or left) lane; the near one the block before's.
    const used = alongX ? (far ? laneUsed(bx, by, "top") : laneUsed(bx, by - 1, "bottom")) : (far ? laneUsed(bx, by, "left") : laneUsed(bx - 1, by, "right"));
    if (used) {return null;}
    const along = 2 + 4 * Math.floor(hash(x, y, 407) * 3);
    const [tx, ty] = alongX ? [x + along, y] : [x, y + along];
    if (zoneAt(tx, ty) !== "mining" || isBridge(tx, ty, "mining")) {return null;}
    const lane = far ? 1 - laneInset : laneInset;
    const forward = hash(x, y, 408) < 0.5 ? 1 : -1;
    return alongX
        ? { x: tx + 0.5, y: ty + lane, headingX: forward, headingY: 0, loaded: hash(x, y, 409) < 0.6 }
        : { x: tx + lane, y: ty + 0.5, headingX: 0, headingY: forward, loaded: hash(x, y, 409) < 0.6 };
}
