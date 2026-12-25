import { atan2, cos, hypot, sin } from "./exact.ts";
import type { Role } from "./palette.ts";
import type { Skin, Structure, StructurePart } from "./structures.ts";
import type { Pit } from "./world.ts";
import { avenueAt, avenuePitch, hash, heightCap, isBridge, isStreet, isWater, lotPitch, nearPit, overheadClear, pitOf, pixelTiles, settlementAt, zoneAt } from "./world.ts";

// What stands on a mine, as parts of the structure kit. Lots, not tiles: a hash per lot picks slag
// heaps, an ore plant, a stockpile under a stacker, an open yard, and now and then a winding tower
// or a gantry crane, the zone's only spires. Open pits (painted, see `src/ground-paint.ts`) keep
// their lots empty, acid channels and pools glow under flat plates, ore conveyors run over some
// streets beside the lots that work ore and pale lamps line the kerbs.

const step = 4;
const heapTints: readonly Role[] = ["miningSlagHeap", "miningSlagHeapDark", "miningOre"];

function wrap(value: number, pitch: number): number
{
    return ((value % pitch) + pitch) % pitch;
}

function pick<T>(list: readonly T[], roll: number): T
{
    const item = list[Math.floor(roll * list.length)];
    if (item === undefined) {throw new Error("Nothing to pick from.");}
    return item;
}

// How close a tile is to the heart of its mine: 0 at the edge, 1 from about 40% of the way in.
function heartAt(x: number, y: number): number
{
    return Math.max(0, Math.min(1, (settlementAt(x, y)?.depth ?? 0) / 0.6));
}

type LotKind = "open" | "slag" | "plant" | "stockpile" | "winding" | "crane";

// The first tile of the lot a tile lies on.
function lotOrigin(x: number, y: number): [number, number]
{
    return [Math.floor(x / lotPitch) * lotPitch + 1, Math.floor(y / lotPitch) * lotPitch + 1];
}

// What a lot holds, from the hash of its first tile. Lots at an open pit stay empty; open yards
// gather at the edge, spires and plants in the heart.
function lotKind(ax: number, ay: number): LotKind
{
    if (nearPit(ax - 1, ay - 1, 0.6) || nearPit(ax + 2, ay - 1, 0.6) || nearPit(ax - 1, ay + 2, 0.6) || nearPit(ax + 2, ay + 2, 0.6) || nearPit(ax + 1, ay + 1, 0.6)) {return "open";}
    const heart = heartAt(ax + 1, ay + 1);
    if (hash(ax, ay, 300) < 0.38 - 0.18 * heart) {return "open";}
    const roll = hash(ax, ay, 301);
    if (heart > 0.3 && roll < 0.05) {return "winding";}
    if (heart > 0.3 && roll < 0.1) {return "crane";}
    const rest = hash(ax, ay, 302);
    if (rest < 0.36) {return "slag";}
    if (rest < 0.36 + 0.2 + 0.14 * heart) {return "plant";}
    return "stockpile";
}

/** Whether the mining lot a tile lies on is left open: a yard or the ground round a pit. */
export function isOpenMiningLot(x: number, y: number): boolean
{
    return lotKind(...lotOrigin(x, y)) === "open";
}

/** A rectangle of ground, in tile units. */
interface Plot {
    x: number;
    y: number;
    width: number;
    depth: number;
}

// Whether every tile a plot touches is dry mining ground.
function inside(plot: Plot): boolean
{
    for (let y = Math.floor(plot.y); y < plot.y + plot.depth; y++)
    {
        for (let x = Math.floor(plot.x); x < plot.x + plot.width; x++)
        {
            if (zoneAt(x, y) !== "mining" || isWater(x, y, "mining")) {return false;}
        }
    }
    return true;
}

function box(plot: Plot, z: number, height: number, colour: Role, wall: Skin = "plain", roof: Skin = "plain"): StructurePart
{
    return { shape: "box", x: plot.x + plot.width / 2, y: plot.y + plot.depth / 2, z, width: plot.width, depth: plot.depth, height, colour, wall, roof };
}

// A red light on a spire's top that fades slowly up and down.
function warningLight(x: number, y: number, z: number): StructurePart
{
    const size = 0.1;
    return { shape: "ball", x, y, z, width: size, depth: size, height: size / pixelTiles, colour: "beacon", wall: "blink", roof: "blink", shadow: false };
}

// An upright disc: a pipe shape far shorter than it is wide, turned so its face looks along x (or y).
function disc(x: number, y: number, z: number, across: number, thick: number, faceX: boolean, colour: Role): StructurePart
{
    return { shape: "pipe", x, y, z, width: thick, depth: across, height: across / pixelTiles, yaw: faceX ? 0 : Math.PI / 2, colour, shadow: false };
}

// A slender part leaning from a base point on the ground (or at height `z`) up to a point `top` game
// pixels high, `across` tiles thick: a back stay or a rope.
function strut(shape: "mast" | "cylinder", from: [number, number], z: number, to: [number, number], top: number, across: number, colour: Role): StructurePart
{
    const [dx, dy] = [to[0] - from[0], to[1] - from[1]];
    const rise = (top - z) * pixelTiles;
    const reach = hypot(dx, dy);
    return { shape, x: from[0], y: from[1], z, width: across, depth: across, height: hypot(reach, rise) / pixelTiles, yaw: atan2(dx, dy), tilt: atan2(reach, rise), colour, shadow: false };
}

// Places a rectangle given in lot coordinates (0–3 each way) on the ground, turned and mirrored per lot.
type Place = (u: number, v: number, width: number, depth: number) => Plot;

function centre(plot: Plot): [number, number]
{
    return [plot.x + plot.width / 2, plot.y + plot.depth / 2];
}

// Whether a lot's u axis runs along x, or it was turned to run along y.
function uAlongX(place: Place): boolean
{
    return place(0, 0, 1, 0).width === 1;
}

// Slag heaps: two to four low cones of spoil, dumped in a loose group.
function slagLot(ax: number, ay: number, place: Place): StructurePart[]
{
    const parts: StructurePart[] = [];
    const spots: [number, number, number][] = [[0.95, 0.95, 1.7], [2.2, 0.85, 1.2], [0.85, 2.2, 1.3], [2.15, 2.15, 1.5]];
    spots.forEach(([u, v, across], i) =>
    {
        const size = Math.min(across * (0.8 + hash(ax + i, ay, 310) * 0.35), 2 * Math.min(u, lotPitch - 1 - u) - 0.1, 2 * Math.min(v, lotPitch - 1 - v) - 0.1);
        const plot = place(u - size / 2, v - size / 2, size, size);
        if ((i > 1 && hash(ax + i, ay, 311) < 0.4) || !inside(plot)) {return;}
        const [x, y] = centre(plot);
        const height = (5 + Math.floor(hash(ax + i, ay, 312) * 3) * 2) * size;
        parts.push({ shape: "cone", x, y, z: 0, width: size, depth: size, height, yaw: hash(ax + i, ay, 313) * 6, colour: pick(heapTints, hash(ax + i, ay, 314)) });
    });
    return parts;
}

// An ore plant: a stepped concrete block with sparse lit windows and roof gear, a lower wing, a few
// rust tanks and a stack.
function plantLot(ax: number, ay: number, place: Place, heart: number): StructurePart[]
{
    const main = place(0.1, 0.1, 1.8, 2.0);
    if (!inside(main)) {return [];}
    const height = Math.min(heightCap - 4, 16 + step * Math.floor(hash(ax, ay, 320) * (2 + heart * 2)));
    const shift = [Math.floor(hash(ax, ay, 321) * 8) / 8, 0] as const;
    const parts: StructurePart[] = [{ ...box(main, 0, height, "miningPlantWall", "plant", "plantRoof"), shift }];
    const [mx, my] = centre(main);
    const top = place(0.4, 0.5, 1.2, 1.2);
    const upper = 6 + step * Math.floor(hash(ax, ay, 322) * 2);
    if (height + upper <= heightCap)
    {
        parts.push({ ...box(top, height, upper, "miningPlantWall", "plant", "plantRoof"), shift: [shift[0] + 0.5, 0] });
    }
    parts.push({ shape: "box", x: mx + 0.35, y: my - 0.3, z: height, width: 0.3, depth: 0.24, height: 3, colour: "miningPlantRoofDark" });
    const wing = place(2.05, 0.1, 0.85, 1.5);
    if (inside(wing)) {parts.push({ ...box(wing, 0, 10, "miningPlantDark", "plant", "plantRoof"), shift: [0.25, 0.5] });}
    for (const [u, v] of [[2.25, 2.05], [2.55, 2.6], [1.65, 2.6]] as const)
    {
        const [tx, ty] = centre(place(u - 0.2, v - 0.2, 0.4, 0.4));
        if (hash(ax + Math.round(u * 4), ay + Math.round(v * 4), 324) < 0.3) {continue;}
        parts.push(
            { shape: "cylinder", x: tx, y: ty, z: 0, width: 0.4, depth: 0.4, height: 8, colour: "miningTank", wall: "tank" },
            { shape: "dome", x: tx, y: ty, z: 8, width: 0.4, depth: 0.4, height: 1.5, colour: "miningTank", shadow: false },
        );
    }
    if (hash(ax, ay, 325) < 0.5)
    {
        const [sx, sy] = centre(place(0.25, 1.75, 0.3, 0.3));
        parts.push({ shape: "cylinder", x: sx, y: sy, z: 0, width: 0.2, depth: 0.2, height: heightCap - 2, colour: "miningSteel", smoke: "mining" });
    }
    return parts;
}

// A belt on a trestle at height `z`, from (x, y) along x (or y), with lumps of ore on it.
function belt(x: number, y: number, z: number, length: number, alongX: boolean, salt: number): StructurePart[]
{
    const [w, d] = alongX ? [length, 0.3] : [0.3, length];
    const parts: StructurePart[] = [
        { shape: "box", x, y, z, width: w, depth: d, height: 2, colour: "miningBelt", wall: "plain", roof: "rails", shadow: false },
        { shape: "box", x: alongX ? x : x - 0.16, y: alongX ? y - 0.16 : y, z: z + 1, width: alongX ? length : 0.04, depth: alongX ? 0.04 : length, height: 2, colour: "miningCrane", shadow: false },
    ];
    const lumps = Math.floor(length * 2.5);
    for (let i = 0; i < lumps; i++)
    {
        if (hash(salt, i, 330) < 0.45) {continue;}
        const t = (i + 0.5) / lumps - 0.5;
        parts.push({ shape: "box", x: alongX ? x + t * length : x, y: alongX ? y : y + t * length, z: z + 2, width: 0.14, depth: 0.14, height: 1, colour: "miningOre", shadow: false });
    }
    return parts;
}

// A stockpile: two long heaps of ore under a stacker belt on lattice trestles.
function stockpileLot(ax: number, ay: number, place: Place): StructurePart[]
{
    if (!inside(place(0.1, 0.1, 2.8, 2.8))) {return [];}
    const along = uAlongX(place);
    const parts: StructurePart[] = [];
    for (const v of [0.3, 1.7])
    {
        const plot = place(0.15, v, 2.7, 1.0);
        const [x, y] = centre(plot);
        parts.push({ shape: "dome", x, y, z: 0, width: plot.width, depth: plot.depth, height: 7 + Math.floor(hash(ax, ay + Math.round(v), 340) * 3) * 2, colour: pick(heapTints, hash(ax, ay + Math.round(v), 341)) });
    }
    const top = 18;
    const [bx, by] = centre(place(0.1, 1.35, 2.8, 0.3));
    parts.push(...belt(bx, by, top, 2.8, along, ax * 31 + ay));
    for (const u of [0.15, 2.55])
    {
        const [tx, ty] = centre(place(u, 1.3, 0.3, 0.4));
        parts.push({ shape: "mast", x: tx, y: ty, z: 0, width: 0.3, depth: 0.3, height: top, colour: "miningSteel", shadow: false });
    }
    return parts;
}

// A winding tower over a shaft: a lattice base under the cap, four bare legs through the air layer
// and an open head with two sheave wheels over it, so the ship flies between the legs and under the
// head. A pair of leaning back stays braces it; ropes run from a hoist house up to the wheels.
function windingLot(ax: number, ay: number, place: Place): StructurePart[]
{
    if (!inside(place(0.1, 0.1, 2.8, 2.8))) {return [];}
    const [near, span, leg] = [0.2, 1.5, 0.14];
    const far = near + span - leg;
    const foot = place(near, near, span, span);
    const [x, y] = centre(foot);
    const along = uAlongX(place);
    const top = overheadClear + step * Math.floor(hash(ax, ay, 350) * 4);
    const base = heightCap - 8;
    const parts: StructurePart[] = [
        box(foot, 0, 3, "miningSteel", "plain", "hazard"),
        { shape: "mast", x, y, z: 3, width: span, depth: span, height: base - 3, colour: "miningHeadframe" },
        // The deck the wheels stand on.
        box(place(near + span / 2 - 0.15, near, 0.3, span), top, 3, "miningSteel", "plain", "hazard"),
    ];
    for (const edge of [near, far])
    {
        for (const v of [near, far]) {parts.push(box(place(edge, v, leg, leg), base, top - base, "miningHeadframe"));}
        parts.push(box(place(edge, near, leg, span), top, 3, "miningHeadframe"), box(place(near, edge, span, leg), top, 3, "miningHeadframe"));
    }
    // The sheave wheels: a yellow rim round a dark face with a hub, side by side in one plane, each
    // on a trestle.
    const wheels: [number, number][] = [];
    for (const offset of [-0.4, 0.4])
    {
        const [wx, wy] = centre(place(0.95, 0.95 + offset, 0, 0));
        wheels.push([wx, wy]);
        const z = top + 2;
        parts.push(
            disc(wx, wy, z, 0.7, 0.07, along, "miningWheel"),
            disc(wx, wy, z + 0.08 / pixelTiles, 0.54, 0.09, along, "miningWheelFace"),
            disc(wx, wy, z + 0.29 / pixelTiles, 0.12, 0.11, along, "miningWheel"),
            { shape: "box", x: wx, y: wy, z: top + 3, width: along ? 0.1 : 0.4, depth: along ? 0.4 : 0.1, height: 0.35 / pixelTiles, colour: "miningSteel", shadow: false },
        );
    }
    // Two back stays lean in from the far side of the lot to the head, in line with the legs so the way between them stays as wide.
    for (const u of [near + leg / 2, far + leg / 2])
    {
        parts.push(strut("mast", centre(place(u, 2.75, 0, 0)), 0, centre(place(u, far + leg / 2, 0, 0)), top, 0.2, "miningHeadframe"));
    }
    // The hoist house, and a rope from its roof up to each wheel.
    const house = place(1.75, 1.75, 1.15, 1.15);
    const houseTop = 12;
    parts.push({ ...box(house, 0, houseTop, "miningPlantWall", "plant", "plantRoof"), shift: [hash(ax, ay, 351), 0] });
    const [hx, hy] = centre(house);
    for (const wheel of wheels)
    {
        parts.push(strut("cylinder", [hx, hy], houseTop, wheel, top + 2 + 0.5 / pixelTiles, 0.03, "miningSteel"));
    }
    const bin = place(2.2, 0.2, 0.65, 0.65);
    const [nx, ny] = centre(bin);
    parts.push(
        { shape: "mast", x: nx, y: ny, z: 0, width: 0.6, depth: 0.6, height: 8, colour: "miningSteel", shadow: false },
        box(bin, 8, 8, "miningPlantDark", "plant", "plantRoof"),
        warningLight(x - 0.65, y - 0.65, top + 3),
        warningLight(x + 0.65, y + 0.65, top + 3),
    );
    return parts;
}

// A gantry crane over a heap of ore: two yellow portals carrying an open girder over the air layer, so the
// ship flies under it, a trolley with a lit cab, and a grab hanging over the heap.
function craneLot(ax: number, ay: number, place: Place): StructurePart[]
{
    if (!inside(place(0.05, 0.05, 2.9, 2.9))) {return [];}
    const cabin = 3;
    const top = overheadClear + cabin + step * Math.floor(hash(ax, ay, 360) * 3);
    const along = uAlongX(place);
    const parts: StructurePart[] = [];
    for (const u of [0.05, 2.75])
    {
        for (const v of [0.45, 2.35])
        {
            parts.push({ ...box(place(u, v, 0.2, 0.2), 0, top, "miningCrane"), shadow: v < 1 });
        }
        // Cross ties over and under the air layer, none in it.
        for (const z of [top - 2, heightCap - 12]) {parts.push({ ...box(place(u, 0.45, 0.2, 2.1), z, 2, "miningCrane"), shadow: false });}
        parts.push(box(place(u - 0.05, 1.2, 0.3, 0.6), 0, 3, "miningSteel", "plain", "hazard"));
    }
    // The girder is two slim beams with ties between them, so the ship shows through as it passes under.
    for (const v of [1.15, 1.73]) {parts.push(box(place(0.05, v, 2.9, 0.12), top, 4, "miningCrane"));}
    for (const u of [0.05, 0.75, 1.45, 2.15, 2.85]) {parts.push({ ...box(place(u, 1.27, 0.1, 0.46), top, 2, "miningCrane"), shadow: false });}
    const t = 0.6 + hash(ax, ay, 361) * 1.6;
    const cab = place(t, 1.15, 0.36, 0.7);
    const [cx, cy] = centre(cab);
    const grab = 12 + step * Math.floor(hash(ax, ay, 362) * 3);
    parts.push(
        box(cab, top + 4, 4, "miningCrane", "plain", "vents"),
        { ...box({ x: cx - 0.15, y: cy - 0.15, width: 0.3, depth: 0.3 }, top - cabin, cabin, "miningCrane", "windows", "plain"), shadow: false },
        { shape: "cylinder", x: cx, y: cy, z: grab + 3, width: 0.03, depth: 0.03, height: top - grab - 3, colour: "miningSteel", shadow: false },
        { shape: "box", x: cx, y: cy, z: grab, width: 0.32, depth: 0.32, height: 3, colour: "miningSteel" },
        warningLight(...centre(place(0.15, 1.21, 0, 0)), top + 4),
        warningLight(...centre(place(2.85, 1.79, 0, 0)), top + 4),
    );
    // The heap under it, with a lamp on a pole beside.
    const heap = place(0.5, 0.5, 2.0, 2.0);
    const [hx, hy] = centre(heap);
    parts.push({ shape: "cone", x: hx + (along ? t - 1 : 0) * 0.3, y: hy + (along ? 0 : t - 1) * 0.3, z: 0, width: 1.9, depth: 1.9, height: 10, yaw: hash(ax, ay, 363) * 6, colour: pick(heapTints, hash(ax, ay, 364)) });
    return parts;
}

// Everything standing on the lot whose first tile is (ax, ay).
function lot(ax: number, ay: number): StructurePart[]
{
    const kind = lotKind(ax, ay);
    if (kind === "open") {return [];}
    const [swap, flipX, flipY] = [hash(ax, ay, 303) < 0.5, hash(ax, ay, 304) < 0.5, hash(ax, ay, 305) < 0.5];
    const place: Place = (u, v, width, depth) =>
    {
        if (swap) {[u, v, width, depth] = [v, u, depth, width];}
        return { x: ax + (flipX ? lotPitch - 1 - u - width : u), y: ay + (flipY ? lotPitch - 1 - v - depth : v), width, depth };
    };
    if (kind === "slag") {return slagLot(ax, ay, place);}
    if (kind === "plant") {return plantLot(ax, ay, place, heartAt(ax + 1, ay + 1));}
    if (kind === "stockpile") {return stockpileLot(ax, ay, place);}
    if (kind === "winding") {return windingLot(ax, ay, place);}
    return craneLot(ax, ay, place);
}

const beltHeight = 11;

// Whether the stretch of lot street a tile lies on (between two crossings) carries an ore conveyor.
function beltAlong(x: number, y: number, alongX: boolean): boolean
{
    const [along, across] = alongX ? [x, y] : [y, x];
    if (wrap(across, lotPitch) !== 0 || wrap(across, avenuePitch) === 0) {return false;}
    const segment = Math.floor(along / lotPitch);
    const [sx, sy] = alongX ? [segment * lotPitch + 2, y] : [x, segment * lotPitch + 2];
    if (zoneAt(sx, sy) !== "mining" || (settlementAt(sx, sy)?.depth ?? 0) < 0.08) {return false;}
    if (!clearStretch(x, y, alongX, segment) || !worksOre(x, y, alongX, segment)) {return false;}
    return hash(alongX ? segment : across, alongX ? across : segment, alongX ? 370 : 371) < 0.5;
}

// Whether a stretch of street is dry mining ground all along, with no pit near.
function clearStretch(x: number, y: number, alongX: boolean, segment: number): boolean
{
    for (let i = 1; i < lotPitch; i++)
    {
        const [tx, ty] = alongX ? [segment * lotPitch + i, y] : [x, segment * lotPitch + i];
        if (isWater(tx, ty, "mining") || nearPit(tx, ty, 0.5) || zoneAt(tx, ty) !== "mining") {return false;}
    }
    return true;
}

// Whether a lot beside a stretch of street works ore, so a belt along it runs to something.
function worksOre(x: number, y: number, alongX: boolean, segment: number): boolean
{
    const [lx, ly] = alongX ? [segment * lotPitch + 1, y] : [x, segment * lotPitch + 1];
    const sides = alongX ? [lotKind(lx, ly - lotPitch + 1), lotKind(lx, ly + 1)] : [lotKind(lx - lotPitch + 1, ly), lotKind(lx + 1, ly)];
    return sides.some(kind => kind === "plant" || kind === "stockpile" || kind === "winding");
}

// One tile of ore conveyor: a lattice trestle and a belt along the street, carried on over crossings.
function conveyor(x: number, y: number, alongX: boolean, crossing: boolean): StructurePart[]
{
    const lift = alongX ? 0 : 4;
    const parts = belt(x + 0.5, y + 0.5, beltHeight + lift, 1, alongX, alongX ? x * 7 + y : y * 7 + x);
    if (!crossing) {parts.push({ shape: "mast", x: x + 0.5, y: y + 0.5, z: 0, width: alongX ? 0.14 : 0.36, depth: alongX ? 0.36 : 0.14, height: beltHeight + lift, colour: "miningSteel", shadow: false });}
    return parts;
}

const lampHeight = 8;

/** Where the green lamp of a mining street tile stands, in tile units, or null for a tile without one. Lamps stand at the kerb halfway along each lot, fewer towards the edge, none under conveyors or at a pit. */
export function miningLampAt(x: number, y: number): { x: number; y: number } | null
{
    const [alongX, alongY] = [wrap(y, lotPitch) === 0, wrap(x, lotPitch) === 0];
    if (alongX === alongY || wrap(alongX ? x : y, lotPitch) !== 2) {return null;}
    if (zoneAt(x, y) !== "mining" || isWater(x, y, "mining") || nearPit(x, y, 0.5) || beltAlong(x, y, alongX)) {return null;}
    if (avenueAt(x, y) !== null || hash(x, y, 390) > 0.12 + 0.2 * heartAt(x, y)) {return null;}
    const side = hash(x, y, 391) < 0.5 ? 0.14 : 0.86;
    return alongX ? { x: x + 0.5, y: y + side } : { x: x + side, y: y + 0.5 };
}

// A flat glowing plate over an acid tile, drawn in from each bank so a channel runs narrower than
// its tiles and the painted bank shows.
function acid(x: number, y: number): StructurePart
{
    const bank = 0.22;
    const land = (dx: number, dy: number): boolean => !isWater(x + dx, y + dy, zoneAt(x + dx, y + dy));
    const [left, right, top, bottom] = [land(-1, 0) ? bank : 0, land(1, 0) ? bank : 0, land(0, -1) ? bank : 0, land(0, 1) ? bank : 0];
    const [width, depth] = [1 - left - right, 1 - top - bottom];
    return { shape: "box", x: x + left + width / 2, y: y + top + depth / 2, z: 0, width, depth, height: 0.25, colour: "untinted", wall: "acid", roof: "acid", shadow: false, smoke: hash(x, y, 395) < 0.18 ? "acid" : undefined };
}

/** The acid pool on the floor of the open pit in a tile's block, if any: its centre and width in tile units. */
export function pitPool(x: number, y: number): { x: number; y: number; across: number } | null
{
    const pit = pitOf(x, y);
    if (!pit) {return null;}
    const floor = pitFloor(pit.radius);
    return { x: pit.x + floor.shift, y: pit.y + floor.shift, across: floor.radius * 1.3 };
}

/** The terraces of an open pit of rim radius `radius`: how many benches go down, how far each is in, and how far each sits towards the camera. Seen from above at an angle, a deeper ring shows nearer the camera, so its far wall shows and its near wall hides. */
export function terraces(radius: number): { levels: number; inset: number; shift: number }
{
    const levels = Math.max(3, Math.floor((radius - 1.3) / 0.6));
    return { levels, inset: (radius - 1.3) / levels, shift: 0.16 };
}

/** The haul ramp of an open pit: from a point on its rim down across every bench to a point on the edge of its floor, in tile units. */
export function pitRamp(pit: Pit): { rim: [number, number]; floor: [number, number] }
{
    const { levels, inset, shift } = terraces(pit.radius);
    const salt = Math.floor(pit.x) * 31 + Math.floor(pit.y);
    const angle = hash(salt, 0, 49) < 0.5 ? Math.PI * 0.75 : Math.PI * 1.75;
    const [cx, cy, radius] = [pit.x + levels * shift, pit.y + levels * shift, pit.radius - levels * inset];
    return {
        rim: [pit.x + cos(angle - 0.9) * pit.radius, pit.y + sin(angle - 0.9) * pit.radius],
        floor: [cx + cos(angle) * radius, cy + sin(angle) * radius],
    };
}

function pitFloor(radius: number): { radius: number; shift: number }
{
    const { levels, inset, shift } = terraces(radius);
    return { radius: radius - levels * inset, shift: levels * shift };
}

// What stands on a street tile: an ore conveyor or a lamp. Haul trucks drive the avenues (`src/routes.ts`).
function streetParts(x: number, y: number): StructurePart[]
{
    if (nearPit(x, y)) {return [];}
    const [alongX, alongY] = [wrap(y, lotPitch) === 0, wrap(x, lotPitch) === 0];
    if (alongX && alongY)
    {
        const parts: StructurePart[] = [];
        if (beltAlong(x - 1, y, true) && beltAlong(x + 1, y, true)) {parts.push(...conveyor(x, y, true, true));}
        if (beltAlong(x, y - 1, false) && beltAlong(x, y + 1, false)) {parts.push(...conveyor(x, y, false, true));}
        return parts;
    }
    if (beltAlong(x, y, alongX)) {return conveyor(x, y, alongX, false);}
    const post = miningLampAt(x, y);
    if (!post) {return [];}
    return [
        { shape: "cylinder", x: post.x, y: post.y, z: 0, width: 0.035, depth: 0.035, height: lampHeight, colour: "miningLampPole", shadow: false },
        { shape: "box", x: post.x, y: post.y, z: lampHeight, width: 0.07, depth: 0.07, height: 1, colour: "miningLamp", wall: "glow", roof: "glow", shadow: false },
    ];
}

/** What a mining tile holds: a lot's structures on its first tile, street furniture on a street tile, a glowing plate on acid, and a pit's acid pool on the tile under its middle. */
export function miningStructureAt(x: number, y: number): Structure | null
{
    const parts: StructurePart[] = [];
    if (isStreet(x, y))
    {
        if (!isBridge(x, y, "mining") && isWater(x, y, "mining")) {parts.push(acid(x, y));}
        else {parts.push(...streetParts(x, y));}
    }
    else if (isWater(x, y, "mining")) {parts.push(acid(x, y));}
    else if (wrap(x, lotPitch) === 1 && wrap(y, lotPitch) === 1) {parts.push(...lot(x, y));}
    const pit = pitOf(x, y);
    const pool = pitPool(x, y);
    if (pit && pool && x === Math.floor(pit.x) && y === Math.floor(pit.y))
    {
        parts.push({ shape: "dome", x: pool.x, y: pool.y, z: 0, width: pool.across, depth: pool.across, height: 0.25, colour: "untinted", wall: "acid", roof: "acid", shadow: false, smoke: "acid" });
    }
    return parts.length > 0 ? { parts } : null;
}

/** The tiles whose structures may stand over a mining tile: the tile itself, its lot's first tile and its pit's middle. */
export function miningAnchors(x: number, y: number): [number, number][]
{
    const anchors: [number, number][] = [[x, y], lotOrigin(x, y)];
    const pit = pitOf(x, y);
    if (pit) {anchors.push([Math.floor(pit.x), Math.floor(pit.y)]);}
    return anchors;
}
