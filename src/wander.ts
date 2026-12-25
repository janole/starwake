import { nearLine } from "./corridors.ts";
import { cos, hypot, sin } from "./exact.ts";
import type { StructurePart } from "./structures.ts";
import { woodsDepth, woodsPartsAt } from "./woods.ts";
import { hash, pixelTiles, zoneAt } from "./world.ts";

// Where the woods' creatures wander, as a pure function of the scene clock, like the haul trucks'
// routes: nothing is stored or simulated, so chunks can come and go and the checks can pose the
// clock for the same frame.
//
// The woods are split into square territories, each holding at most one group. A group walks one
// closed loop inside its territory, found on a half-tile grid through the gaps between whatever
// grows there: shortest ways between a ring of waypoints, cut down to a loop that never doubles
// back, then smoothed as far as the trees leave room. The whole group shares the loop's clock,
// each member a fixed way behind the one ahead, so they walk and stop together and never meet.

/** The kinds of harmless creature. */
export type CreatureKind = "grazer" | "beetle" | "drifter";

/** How a kind wanders. Sizes are in tiles, heights in game pixels, times in seconds. */
export interface Gait {
    /** Tiles per second. */
    speed: number;
    /** Kept between the loop and anything in the way. */
    clearance: number;
    /** Only what grows into this height band is in the way. */
    from: number;
    to: number;
    /** The group's size, from the least to the most. */
    size: readonly [number, number];
    /** From each member to the one behind it. */
    spacing: number;
    /** How far members stray to the side of the loop where there is room. */
    stray: number;
    /** Tiles between rests, and the least and most time a rest takes. */
    restEvery: number;
    rest: readonly [number, number];
}

/** How each kind wanders. */
export const gaits: Record<CreatureKind, Gait> = {
    grazer: { speed: 0.45, clearance: 0.28, from: 0, to: 26, size: [3, 5], spacing: 1.25, stray: 0.8, restEvery: 9, rest: [7, 12] },
    beetle: { speed: 0.8, clearance: 0.14, from: 0, to: 16, size: [6, 9], spacing: 0.62, stray: 0, restEvery: 5, rest: [0.8, 2] },
    drifter: { speed: 0.35, clearance: 0.3, from: 22, to: 40, size: [2, 4], spacing: 1.5, stray: 0.9, restEvery: Infinity, rest: [0, 0] },
};

/** A point on a loop and the free space to each side of it, in tiles. */
interface Step {
    x: number;
    y: number;
    room: number;
}

/** A closed loop of evenly spaced steps, and the rests on it (`at` tiles along, in order). */
export interface Wander {
    gait: Gait;
    steps: Step[];
    length: number;
    rests: { at: number; wait: number }[];
    /** Seconds per lap, rests included. */
    period: number;
    phase: number;
}

/** A group of creatures: its loop, how many walk it, and a seed for their looks. */
export interface CreatureGroup {
    kind: CreatureKind;
    path: Wander;
    count: number;
    seed: number;
}

/** Where a creature is: its place in tile units, the way it faces, how far it has walked (for its legs) and how much it is at rest, 0 to 1. */
export interface CreaturePose {
    x: number;
    y: number;
    headingX: number;
    headingY: number;
    walked: number;
    resting: number;
}

/** Tiles along each side of a territory: about one screen. */
export const territoryTiles = 24;
const perTile = 2;
const side = territoryTiles * perTile;
// Creatures keep this deep in the woods, well off their edge, and their loops at least this long.
const minDepth = 0.3;
const minLoop = 14;
// Room is only measured this far: what lies past the next tile doesn't count.
const roomMax = 1;
// Seconds a group takes to come to a halt or to set off again.
const ease = 1;
// A creature faces from this many tiles behind it on its loop to as many ahead, so it turns gradually.
const turning = 0.6;

/** Something in the way: a circle in tile units. */
interface Obstacle {
    x: number;
    y: number;
    radius: number;
}

function wrap(value: number, pitch: number): number
{
    return ((value % pitch) + pitch) % pitch;
}

// The circles a part covers within a height band; a leaning one is covered by a few along its length.
function obstaclesOf(part: StructurePart, from: number, to: number): Obstacle[]
{
    const rise = part.height * cos(part.tilt ?? 0);
    if (part.z >= to || part.z + rise <= from) {return [];}
    const radius = Math.max(part.width, part.depth) / 2;
    const reach = part.height * pixelTiles * sin(part.tilt ?? 0);
    const count = Math.ceil(reach / 0.25) + 1;
    return Array.from({ length: count }, (_, i) =>
    {
        const along = count > 1 ? (reach * i) / (count - 1) : 0;
        return { x: part.x + sin(part.yaw ?? 0) * along, y: part.y + cos(part.yaw ?? 0) * along, radius };
    });
}

/** What a territory's ground looks like to one kind: the ways between its grid's free nodes, and the space round any point. */
interface Terrain {
    links: number[][];
    roomAt(x: number, y: number): number;
}

function terrainOf(tx: number, ty: number, parts: readonly StructurePart[], open: readonly boolean[], gait: Gait): Terrain
{
    const [x0, y0] = [tx * territoryTiles, ty * territoryTiles];
    const buckets: Obstacle[][] = Array.from({ length: territoryTiles * territoryTiles }, () => []);
    for (const spot of parts.flatMap(part => obstaclesOf(part, gait.from, gait.to)))
    {
        const reach = spot.radius + roomMax;
        for (let y = Math.max(0, Math.floor(spot.y - reach - y0)); y <= Math.min(territoryTiles - 1, Math.floor(spot.y + reach - y0)); y++)
        {
            for (let x = Math.max(0, Math.floor(spot.x - reach - x0)); x <= Math.min(territoryTiles - 1, Math.floor(spot.x + reach - x0)); x++) {buckets[y * territoryTiles + x]?.push(spot);}
        }
    }
    // The tiles beside each tile that creatures may not enter, so nobody strays over the woods' edge.
    const shut = open.map((_, tile) =>
    {
        const [lx, ly] = [tile % territoryTiles, Math.floor(tile / territoryTiles)];
        return beside.map(([dx, dy]) => [lx + dx, ly + dy] as const).filter(([nx, ny]) => nx >= 0 && ny >= 0 && nx < territoryTiles && ny < territoryTiles && !open[ny * territoryTiles + nx]);
    });
    const roomAt = (x: number, y: number): number =>
    {
        const [lx, ly] = [x - x0, y - y0];
        const tile = Math.floor(ly) * territoryTiles + Math.floor(lx);
        if (lx < 0 || ly < 0 || lx >= territoryTiles || ly >= territoryTiles || !open[tile]) {return 0;}
        let room = Math.min(roomMax, lx, ly, territoryTiles - lx, territoryTiles - ly);
        for (const spot of buckets[tile] ?? []) {room = Math.min(room, hypot(x - spot.x, y - spot.y) - spot.radius);}
        for (const [nx, ny] of shut[tile] ?? []) {room = Math.min(room, hypot(Math.max(nx - lx, 0, lx - nx - 1), Math.max(ny - ly, 0, ly - ny - 1)));}
        return Math.max(0, room);
    };
    const free = Array.from({ length: side * side }, (_, node) =>
    {
        const at = pointOf(node, x0, y0);
        return roomAt(at.x, at.y) >= gait.clearance;
    });
    const links = linksOf(free, (a, b) =>
    {
        const [from, to] = [pointOf(a, x0, y0), pointOf(b, x0, y0)];
        return roomAt((from.x + to.x) / 2, (from.y + to.y) / 2) >= gait.clearance;
    });
    return { links, roomAt };
}

function pointOf(node: number, x0: number, y0: number): { x: number; y: number }
{
    return { x: x0 + (node % side + 0.5) / perTile, y: y0 + (Math.floor(node / side) + 0.5) / perTile };
}

const beside = [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]] as const;
// Half of the eight ways from a node; the other half are these seen from the other end.
const onwards = [[1, 0], [0, 1], [1, 1], [-1, 1]] as const;

// The nodes a creature can walk to from each free node: a thin trunk can stand between two free
// nodes, so the way between them must be clear too, and a diagonal needs both nodes beside it free.
function linksOf(free: readonly boolean[], clearHalfway: (a: number, b: number) => boolean): number[][]
{
    const links: number[][] = free.map(() => []);
    const at = (x: number, y: number): boolean => x >= 0 && y >= 0 && x < side && y < side && free[y * side + x] === true;
    free.forEach((isFree, node) =>
    {
        if (!isFree) {return;}
        const [x, y] = [node % side, Math.floor(node / side)];
        for (const [dx, dy] of onwards)
        {
            const next = (y + dy) * side + x + dx;
            if (!at(x + dx, y + dy) || !at(x + dx, y) || !at(x, y + dy) || !clearHalfway(node, next)) {continue;}
            links[node]?.push(next);
            links[next]?.push(node);
        }
    });
    return links;
}

// The largest set of nodes with ways between them all.
function largestStretch(links: readonly number[][]): number[]
{
    const seen = new Set<number>();
    let best: number[] = [];
    links.forEach((ways, start) =>
    {
        if (ways.length === 0 || seen.has(start)) {return;}
        const stretch = [start];
        seen.add(start);
        // The list grows while it is walked.
        for (const node of stretch)
        {
            for (const next of links[node] ?? [])
            {
                if (seen.has(next)) {continue;}
                seen.add(next);
                stretch.push(next);
            }
        }
        if (stretch.length > best.length) {best = stretch;}
    });
    return best;
}

// A short way between two nodes, breadth first, both ends included. Nodes already used are avoided
// while there is another way.
function wayBetween(from: number, to: number, links: readonly number[][], used: ReadonlySet<number>): number[]
{
    const search = (avoid: boolean): number[] | null =>
    {
        const cameFrom = new Map<number, number>([[from, from]]);
        const queue = [from];
        for (const node of queue)
        {
            if (node === to) {break;}
            for (const next of links[node] ?? [])
            {
                if (cameFrom.has(next) || avoid && used.has(next) && next !== to) {continue;}
                cameFrom.set(next, node);
                queue.push(next);
            }
        }
        if (!cameFrom.has(to)) {return null;}
        const way = [to];
        for (let node = to; node !== from;)
        {
            node = cameFrom.get(node) ?? from;
            way.push(node);
        }
        return way.reverse();
    };
    return search(true) ?? search(false) ?? [from];
}

// Cuts a closed walk down to one that visits no node twice, dropping the shorter part each time it
// comes back to where it was.
function withoutDetours(walk: readonly number[]): number[]
{
    let loop = [...walk];
    for (let i = 0; i < loop.length; i++)
    {
        const again = loop.indexOf(loop[i] ?? -1, i + 1);
        if (again < 0) {continue;}
        const inner = loop.slice(i, again);
        const outer = [...loop.slice(0, i), ...loop.slice(again)];
        loop = inner.length > outer.length ? inner : outer;
        i = -1;
    }
    return loop;
}

// Cuts off the spikes of a closed loop, where it runs up a narrow gap and back beside itself: wherever
// two points come closer than a turn needs, with nothing between them, the shorter way round goes.
function withoutSpikes(points: readonly { x: number; y: number }[], terrain: Terrain, clearance: number): { x: number; y: number }[]
{
    const tooClose = 1.6;
    const cuts = Array.from({ length: 11 }, (_, k) => (k + 1) / 12);
    let loop = [...points];
    for (let i = 0; i < loop.length; i++)
    {
        const a = loop[i] ?? { x: 0, y: 0 };
        for (let j = loop.length - 1; j > i; j--)
        {
            const b = loop[j] ?? a;
            const apart = hypot(b.x - a.x, b.y - a.y);
            const shorter = Math.min(j - i, loop.length - (j - i));
            // Points lie about half a tile apart, so this way round is well longer than the cut.
            if (apart > tooClose || shorter <= 4 || shorter / perTile < apart * 1.6) {continue;}
            if (!cuts.every(t => terrain.roomAt(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t) >= clearance)) {continue;}
            loop = j - i === shorter ? [...loop.slice(0, i + 1), ...loop.slice(j)] : loop.slice(i, j + 1);
            i = -1;
            break;
        }
    }
    return loop;
}

// Rounds a closed loop off: each point moves halfway between its neighbours, unless something is in the way there.
function smoothLoop(points: { x: number; y: number }[], terrain: Terrain, clearance: number): void
{
    for (let pass = 0; pass < 72; pass++)
    {
        points.forEach((point, i) =>
        {
            const [a, b] = [points[wrap(i - 1, points.length)] ?? point, points[wrap(i + 1, points.length)] ?? point];
            const [x, y] = [(a.x + b.x + point.x * 2) / 4, (a.y + b.y + point.y * 2) / 4];
            if (terrain.roomAt(x, y) >= clearance) {Object.assign(point, { x, y });}
        });
    }
}

// The same closed loop in even steps of about a quarter tile.
function evenSteps(points: readonly { x: number; y: number }[]): { points: { x: number; y: number }[]; length: number }
{
    const legs = points.map((a, i) =>
    {
        const b = points[(i + 1) % points.length] ?? a;
        return { a, b, span: hypot(b.x - a.x, b.y - a.y) };
    });
    const length = legs.reduce((sum, leg) => sum + leg.span, 0);
    const count = Math.ceil(length * 4);
    const out: { x: number; y: number }[] = [];
    let walked = 0;
    for (const { a, b, span } of legs)
    {
        while (out.length < count && (out.length * length) / count <= walked + span)
        {
            const t = span > 0 ? ((out.length * length) / count - walked) / span : 0;
            out.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
        }
        walked += span;
    }
    return { points: out, length };
}

// A loop round a territory for one kind, or null if what grows there leaves no room for one.
function loopThrough(tx: number, ty: number, terrain: Terrain, gait: Gait): { steps: Step[]; length: number } | null
{
    const [x0, y0] = [tx * territoryTiles, ty * territoryTiles];
    const stretch = largestStretch(terrain.links);
    if (stretch.length < 200) {return null;}
    const corners = 6;
    const start = hash(tx, ty, 501) * Math.PI * 2;
    const stops = Array.from({ length: corners }, (_, i) =>
    {
        const angle = start + ((i + hash(tx, ty, 510 + i) * 0.6) * Math.PI * 2) / corners;
        const reach = 5 + hash(tx, ty, 520 + i) * 6;
        const [wx, wy] = [x0 + territoryTiles / 2 + cos(angle) * reach, y0 + territoryTiles / 2 + sin(angle) * reach];
        const away = (node: number): number =>
        {
            const at = pointOf(node, x0, y0);
            return hypot(at.x - wx, at.y - wy);
        };
        return stretch.reduce((best, node) => away(node) < away(best) ? node : best);
    });
    const used = new Set<number>();
    const walk = stops.flatMap((stop, i) =>
    {
        const way = wayBetween(stop, stops[(i + 1) % corners] ?? stop, terrain.links, used).slice(0, -1);
        for (const node of way) {used.add(node);}
        return way;
    });
    const cut = withoutSpikes(withoutDetours(walk).map(node => pointOf(node, x0, y0)), terrain, gait.clearance);
    if (cut.length < 3) {return null;}
    const { points } = evenSteps(cut);
    smoothLoop(points, terrain, gait.clearance);
    const { points: even, length } = evenSteps(points);
    if (length < minLoop) {return null;}
    // The room at a step is the least within a tile and a half of it, then averaged over as many steps
    // (so never more than is there): nobody swerves round a trunk at the last moment.
    const reach = Array.from({ length: 13 }, (_, k) => k - 6);
    const rooms = even.map(point => terrain.roomAt(point.x, point.y));
    const least = rooms.map((_, i) => Math.min(...reach.map(k => rooms[wrap(i + k, rooms.length)] ?? 0)));
    const level = least.map((_, i) => reach.reduce((sum, k) => sum + (least[wrap(i + k, least.length)] ?? 0), 0) / reach.length);
    return { steps: even.map((point, i) => ({ ...point, room: level[i] ?? 0 })), length };
}

// The loop with its rests, each at the roomiest spot of its stretch.
function wanderOf(tx: number, ty: number, terrain: Terrain, gait: Gait): Wander | null
{
    const loop = loopThrough(tx, ty, terrain, gait);
    if (!loop) {return null;}
    const { steps, length } = loop;
    const count = Math.floor(length / gait.restEvery);
    const rests = Array.from({ length: count }, (_, i) =>
    {
        // Only the first half of each stretch, so two rests never come close together.
        const [from, to] = [Math.floor((i * steps.length) / count), Math.floor(((i + 0.5) * steps.length) / count)];
        let best = from;
        for (let k = from; k < to; k++)
        {
            if ((steps[k]?.room ?? 0) > (steps[best]?.room ?? 0)) {best = k;}
        }
        return { at: (best * length) / steps.length, wait: gait.rest[0] + hash(tx * 31 + i, ty, 503) * (gait.rest[1] - gait.rest[0]) };
    });
    const period = length / gait.speed + rests.reduce((sum, rest) => sum + rest.wait + ease, 0);
    return { gait, steps, length, rests, period, phase: hash(tx, ty, 504) };
}

// Everything growing in a territory, and which of its tiles creatures may walk on at all: deep
// enough in the woods and off the roads, rails and pipelines.
function survey(tx: number, ty: number): { parts: StructurePart[]; open: boolean[] }
{
    const parts: StructurePart[] = [];
    const open: boolean[] = [];
    for (let y = ty * territoryTiles; y < (ty + 1) * territoryTiles; y++)
    {
        for (let x = tx * territoryTiles; x < (tx + 1) * territoryTiles; x++)
        {
            const woods = zoneAt(x, y) === "woods";
            if (woods) {parts.push(...woodsPartsAt(x, y));}
            open.push(woods && woodsDepth(x, y) >= minDepth && !nearLine(x, y, x, y, 1));
        }
    }
    return { parts, open };
}

// The order a territory's kinds are tried in: ground too dense for grazers may still let beetles through.
function kindsFor(roll: number): CreatureKind[]
{
    if (roll < 0.72) {return ["grazer", "beetle"];}
    return roll < 0.82 ? ["beetle"] : ["drifter"];
}

function settle(tx: number, ty: number): CreatureGroup | null
{
    // How deep the territory lies in the woods, from a few spots: shallow ones are rarely lived in, and cheap to rule out.
    const spots = [[0.5, 0.5], [0.25, 0.25], [0.75, 0.25], [0.25, 0.75], [0.75, 0.75]] as const;
    const depth = spots.reduce((sum, [u, v]) =>
    {
        const [x, y] = [Math.floor((tx + u) * territoryTiles), Math.floor((ty + v) * territoryTiles)];
        return sum + (zoneAt(x, y) === "woods" ? woodsDepth(x, y) : 0);
    }, 0) / spots.length;
    if (depth < 0.2 || hash(tx, ty, 500) > 0.6 + 0.5 * depth) {return null;}
    const { parts, open } = survey(tx, ty);
    for (const kind of kindsFor(hash(tx, ty, 502)))
    {
        const gait = gaits[kind];
        const path = wanderOf(tx, ty, terrainOf(tx, ty, parts, open, gait), gait);
        if (!path) {continue;}
        const [least, most] = gait.size;
        return { kind, path, count: least + Math.floor(hash(tx, ty, 505) * (most - least + 1)), seed: Math.floor(hash(tx, ty, 506) * 65536) };
    }
    return null;
}

const groups = new Map<string, CreatureGroup | null>();

/** The group living in the territory with territory coordinates (tx, ty), if any. */
export function creaturesOf(tx: number, ty: number): CreatureGroup | null
{
    const key = String(tx) + "," + String(ty);
    const known = groups.get(key);
    if (known !== undefined) {return known;}
    const group = settle(tx, ty);
    // The oldest goes first, so the territories in view stay known.
    const oldest = groups.keys().next().value;
    if (groups.size >= 256 && oldest !== undefined) {groups.delete(oldest);}
    groups.set(key, group);
    return group;
}

const bugLoops = new Map<string, Wander | null>();

/**
 * A loop on the ground in a territory for the woods' venom bugs: the creatures' own where a herd or
 * a file walks one, else one found the same way as a beetle file's, wherever the woods are deep enough.
 */
export function groundLoopOf(tx: number, ty: number): Wander | null
{
    const group = creaturesOf(tx, ty);
    if (group && group.kind !== "drifter") {return group.path;}
    const key = String(tx) + "," + String(ty);
    const known = bugLoops.get(key);
    if (known !== undefined) {return known;}
    const { parts, open } = survey(tx, ty);
    const gait = gaits.beetle;
    const loop = open.some(Boolean) ? wanderOf(tx, ty, terrainOf(tx, ty, parts, open, gait), gait) : null;
    const oldest = bugLoops.keys().next().value;
    if (bugLoops.size >= 256 && oldest !== undefined) {bugLoops.delete(oldest);}
    bugLoops.set(key, loop);
    return loop;
}

/** Whether a territory's group is already worked out, which takes a few milliseconds the first time. */
export function isSurveyed(tx: number, ty: number): boolean
{
    return groups.has(String(tx) + "," + String(ty));
}

// How far along a stretch of `span` tiles a group is after `time` seconds, easing off at its start and into its end.
function eased(span: number, speed: number, time: number): number
{
    const ramp = Math.min(ease, span / speed);
    const total = span / speed + ramp;
    if (time < ramp) {return (speed * time * time) / (2 * ramp);}
    const left = total - time;
    if (left < ramp) {return span - (speed * left * left) / (2 * ramp);}
    return speed * (time - ramp / 2);
}

// How far along its loop a group's leader is, and how much it rests.
function progress(path: Wander, seconds: number): { at: number; resting: number }
{
    const { rests, length, gait } = path;
    const total = seconds + path.phase * path.period;
    let time = wrap(total, path.period);
    // Laps count on, so legs don't skip a step where one ends.
    const before = Math.floor(total / path.period) * length;
    const first = rests[0];
    if (!first) {return { at: before + time * gait.speed, resting: 0 };}
    for (const [i, rest] of rests.entries())
    {
        // Heads go down and come back up within the rest.
        if (time < rest.wait) {return { at: before + rest.at, resting: Math.min(1, time, rest.wait - time) };}
        time -= rest.wait;
        const span = (rests[i + 1]?.at ?? first.at + length) - rest.at;
        const walk = span / gait.speed + Math.min(ease, span / gait.speed);
        if (time < walk) {return { at: before + rest.at + eased(span, gait.speed, time), resting: 0 };}
        time -= walk;
    }
    return { at: before + length + first.at, resting: 0 };
}

// The point `at` tiles along a loop, between its steps.
function stepAt(path: Wander, at: number): Step
{
    const { steps, length } = path;
    const place = (wrap(at, length) / length) * steps.length;
    const t = place - Math.floor(place);
    const a = steps[Math.floor(place) % steps.length] ?? { x: 0, y: 0, room: 0 };
    const b = steps[(Math.floor(place) + 1) % steps.length] ?? a;
    return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, room: a.room + (b.room - a.room) * t };
}

/** Where member `index` of a group walking a loop is at `seconds` on the scene clock; `seed` sets how it strays. */
export function wanderPose(path: Wander, index: number, seed: number, seconds: number): CreaturePose
{
    const { gait } = path;
    const lead = progress(path, seconds);
    const at = lead.at - index * gait.spacing;
    const here = stepAt(path, at);
    const [behind, ahead] = [stepAt(path, at - turning), stepAt(path, at + turning)];
    const [dx, dy] = [ahead.x - behind.x, ahead.y - behind.y];
    const reach = hypot(dx, dy) || 1;
    const [headingX, headingY] = [dx / reach, dy / reach];
    // Alternate members keep to either side, as far as the room allows, and closer in where the loop bends.
    const straight = Math.min(1, reach / (2 * turning));
    const aside = straight * straight * (index % 2 === 0 ? 1 : -1) * (0.4 + 0.6 * hash(seed, index, 507)) * Math.min(gait.stray, Math.max(0, here.room - gait.clearance));
    return { x: here.x - headingY * aside, y: here.y + headingX * aside, headingX, headingY, walked: at, resting: lead.resting };
}

/** Where a loop is `at` tiles along it, and the way along it there (forwards as it was found). */
export function loopPoint(path: Wander, at: number): { x: number; y: number; headingX: number; headingY: number }
{
    const here = stepAt(path, at);
    const [behind, ahead] = [stepAt(path, at - turning), stepAt(path, at + turning)];
    const [dx, dy] = [ahead.x - behind.x, ahead.y - behind.y];
    const reach = hypot(dx, dy) || 1;
    return { x: here.x, y: here.y, headingX: dx / reach, headingY: dy / reach };
}
