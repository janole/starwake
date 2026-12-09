import type { Role } from "./palette.ts";
import type { Skin, Structure, StructurePart } from "./structures.ts";
import { avenueAt, avenuePitch, hash, heightCap, isStreet, launchLotOf, lotPitch, pixelTiles, settlementAt, zoneAt } from "./world.ts";

// What stands on a military outpost, as parts of the structure kit. The lots deep inside form a
// compound behind a perimeter wall that follows the lot grid, with a gate wherever an avenue
// crosses it and a guard tower with a sweeping searchlight wherever it turns. A hash per lot picks
// what stands inside: a stepped bunker (some with an AA gun on the roof), a hangar, a landing pad,
// a command block, a radar dish, fuel tanks, a supply yard or an AA battery; the lot round the
// outpost's centre holds the launch tower, its only spire. Outside the wall, lots are mostly open
// concrete with the odd fuel or supply yard, and power pylons carry cables along the avenues.
// Red warning lights sit on everything tall.

/** Lots whose middle lies this deep in an outpost lie inside its wall. */
const wallDepth = 0.2;
const wallHeight = 16;
const wallThick = 0.5;
const towerHeight = 26;
const pylonHeight = 34;
const step = 4;

function wrap(value: number, pitch: number): number
{
    return ((value % pitch) + pitch) % pitch;
}

function heartAt(x: number, y: number): number
{
    return Math.max(0, Math.min(1, (settlementAt(x, y)?.depth ?? 0) / 0.6));
}

// Whether the lot at lot coordinates (lx, ly) lies inside an outpost's wall.
function insideLot(lx: number, ly: number): boolean
{
    const spot = settlementAt(lx * lotPitch + 2, ly * lotPitch + 2);
    return spot?.kind === "outpost" && spot.depth > wallDepth;
}

/** Whether a tile of an outpost lies inside its wall: its lot does (a street tile goes with the lot after it along x and y). */
export function insideOutpostWall(x: number, y: number): boolean
{
    return insideLot(Math.floor(x / lotPitch), Math.floor(y / lotPitch));
}

// Whether a street tile that runs along x (or y) between two lots carries the wall: one lot is
// inside, the other not.
function wallLine(x: number, y: number, alongX: boolean): boolean
{
    if (alongX)
    {
        if (wrap(y, lotPitch) !== 0 || wrap(x, lotPitch) === 0) {return false;}
        const [lx, ly] = [Math.floor(x / lotPitch), y / lotPitch];
        return insideLot(lx, ly - 1) !== insideLot(lx, ly);
    }
    if (wrap(x, lotPitch) !== 0 || wrap(y, lotPitch) === 0) {return false;}
    const [lx, ly] = [x / lotPitch, Math.floor(y / lotPitch)];
    return insideLot(lx - 1, ly) !== insideLot(lx, ly);
}

interface Plot {
    x: number;
    y: number;
    width: number;
    depth: number;
}

function box(plot: Plot, z: number, height: number, colour: Role, wall: Skin = "plain", roof: Skin = "plain"): StructurePart
{
    return { shape: "box", x: plot.x + plot.width / 2, y: plot.y + plot.depth / 2, z, width: plot.width, depth: plot.depth, height, colour, wall, roof };
}

function glowBall(x: number, y: number, z: number, colour: Role = "beacon", size = 0.07): StructurePart
{
    return { shape: "ball", x, y, z, width: size, depth: size, height: size / pixelTiles, colour, wall: "glow", roof: "glow", shadow: false };
}

// A slender part leaning from a point at height `z` to a point `top` game pixels high, `across` tiles thick.
function strut(shape: "cylinder" | "cone", from: [number, number], z: number, to: [number, number], top: number, across: number, colour: Role, skin: Skin = "plain"): StructurePart
{
    const [dx, dy] = [to[0] - from[0], to[1] - from[1]];
    const rise = (top - z) * pixelTiles;
    const reach = Math.hypot(dx, dy);
    return { shape, x: from[0], y: from[1], z, width: across, depth: across, height: Math.hypot(reach, rise) / pixelTiles, yaw: Math.atan2(dx, dy), tilt: Math.atan2(reach, rise), colour, wall: skin, roof: skin, shadow: false };
}

// A searchlight: a lamp head at (x, y, z) and its beam, shining down to a spot `reach` tiles off
// along (dx, dy); the kit sweeps the beam to and fro.
function searchlight(x: number, y: number, z: number, dx: number, dy: number, reach: number): StructurePart[]
{
    return [
        { shape: "box", x, y, z, width: 0.14, depth: 0.14, height: 2, colour: "outpostLamp", wall: "glow", roof: "glow", shadow: false },
        strut("cone", [x, y], z + 1, [x + dx * reach, y + dy * reach], 0, 0.8, "outpostBeam", "beam"),
    ];
}

// One piece of wall from the middle of a tile out to one side (or across the whole tile), under a pale coping.
function wallPiece(x0: number, y0: number, x1: number, y1: number, salt: number): StructurePart[]
{
    const [width, depth] = [Math.max(x1 - x0, wallThick), Math.max(y1 - y0, wallThick)];
    const plot = { x: (x0 + x1) / 2 - width / 2, y: (y0 + y1) / 2 - depth / 2, width, depth };
    return [
        { ...box(plot, 0, wallHeight, "untinted", "wall", "bunkerRoof"), shift: [hash(salt, 0, 400), 0] },
        { ...box(x1 > x0 ? { ...plot, y: plot.y - 0.03, depth: depth + 0.06 } : { ...plot, x: plot.x - 0.03, width: width + 0.06 }, wallHeight, 1, "outpostWallTop"), shadow: false },
    ];
}

// A post on the wall with a red light on top, every second tile along it.
function wallPost(x: number, y: number): StructurePart[]
{
    return [
        { shape: "box", x: x + 0.5, y: y + 0.5, z: 0, width: 0.6, depth: 0.6, height: wallHeight + 3, colour: "outpostBunkerShade", wall: "wall", roof: "bunkerRoof" },
        glowBall(x + 0.5, y + 0.5, wallHeight + 3, "beacon", 0.09),
    ];
}

// A guard tower where the wall turns: a slit-windowed shaft, a cabin with a lit window band, a red
// light, and a searchlight sweeping the ground outside.
function guardTower(x: number, y: number): StructurePart[]
{
    const [cx, cy] = [x + 0.5, y + 0.5];
    const [lx, ly] = [x / lotPitch, y / lotPitch];
    let [ox, oy] = [0, 0];
    for (const [dx, dy] of [[-1, -1], [0, -1], [-1, 0], [0, 0]] as const)
    {
        const sign = insideLot(lx + dx, ly + dy) ? -1 : 1;
        ox += sign * (dx + 0.5);
        oy += sign * (dy + 0.5);
    }
    const length = Math.hypot(ox, oy) || 1;
    [ox, oy] = [ox / length, oy / length];
    return [
        { shape: "box", x: cx, y: cy, z: 0, width: 0.75, depth: 0.75, height: wallHeight + 2, colour: "untinted", wall: "bunker", roof: "bunkerRoof", shift: [hash(x, y, 401), 0] },
        { shape: "mast", x: cx, y: cy, z: wallHeight + 2, width: 0.6, depth: 0.6, height: towerHeight - wallHeight - 2, colour: "outpostTower", shadow: false },
        { shape: "box", x: cx, y: cy, z: towerHeight, width: 0.9, depth: 0.9, height: 6, colour: "outpostBunkerShade", wall: "bunker", roof: "bunkerRoof" },
        { shape: "box", x: cx, y: cy, z: towerHeight + 2, width: 0.94, depth: 0.94, height: 1.5, colour: "outpostSlit", wall: "glow", roof: "glow", shadow: false },
        glowBall(cx, cy, towerHeight + 6),
        ...searchlight(cx + ox * 0.4, cy + oy * 0.4, towerHeight + 6, ox, oy, 4.5),
    ];
}

// A gate where an avenue crosses the wall: two pillars with red lights and a striped barrier.
function gate(x: number, y: number, alongX: boolean): StructurePart[]
{
    const [cx, cy] = [x + 0.5, y + 0.5];
    const parts: StructurePart[] = [];
    for (const side of [-0.4, 0.4])
    {
        const [px, py] = alongX ? [cx + side, cy] : [cx, cy + side];
        parts.push(
            { shape: "box", x: px, y: py, z: 0, width: alongX ? 0.2 : 0.6, depth: alongX ? 0.6 : 0.2, height: wallHeight + 6, colour: "untinted", wall: "stripes", roof: "bunkerRoof" },
            glowBall(px, py, wallHeight + 6, "beacon", 0.09),
        );
    }
    parts.push({ shape: "box", x: cx, y: cy, z: 4, width: alongX ? 0.6 : 0.06, depth: alongX ? 0.06 : 0.6, height: 1.6, colour: "untinted", wall: "stripes", roof: "stripes", shadow: false });
    return parts;
}

/** The parts of the outpost wall on a street tile, if the wall passes over it: a stretch of wall, a gate or a guard tower. Pure, and read for any tile near an outpost, since a ragged edge can leave a stretch of wall on in-between land. */
export function outpostWallAt(x: number, y: number): StructurePart[]
{
    const [onX, onY] = [wrap(y, lotPitch) === 0, wrap(x, lotPitch) === 0];
    if (onX && onY) {return wallCorner(x, y);}
    if (onX === onY || !wallLine(x, y, onX)) {return [];}
    const parts = onX ? wallPiece(x, y + 0.5, x + 1, y + 0.5, x) : wallPiece(x + 0.5, y, x + 0.5, y + 1, y);
    if (wrap(onX ? x : y, lotPitch) === 2) {parts.push(...wallPost(x, y));}
    // A floodlight on the wall now and then.
    else if (hash(x, y, 402) < 0.25)
    {
        const [width, depth] = onX ? [0.12, wallThick + 0.1] : [wallThick + 0.1, 0.12];
        parts.push({ shape: "box", x: x + 0.5, y: y + 0.5, z: wallHeight - 4, width, depth, height: 1.5, colour: "outpostLamp", wall: "glow", roof: "glow", shadow: false });
    }
    return parts;
}

// The wall where street lines cross: a gate where an avenue crosses it, a guard tower where it
// turns, else a post where it runs on or ends.
function wallCorner(x: number, y: number): StructurePart[]
{
    const [east, west, south, north] = [wallLine(x + 1, y, true), wallLine(x - 1, y, true), wallLine(x, y + 1, false), wallLine(x, y - 1, false)];
    const [alongX, alongY] = [east || west, south || north];
    if (!alongX && !alongY) {return [];}
    const avenue = avenueAt(x, y);
    // An avenue along y crosses a wall along x, and the other way round.
    const crossing = alongX !== alongY && east === west && south === north && (avenue === "both" || avenue === (alongX ? "y" : "x"));
    if (crossing) {return gate(x, y, alongX);}
    const [cx, cy] = [x + 0.5, y + 0.5];
    const arms: [boolean, number, number, number, number, number][] = [[east, cx, cy, x + 1, cy, x + 1], [west, x, cy, cx, cy, x - 1], [south, cx, cy, cx, y + 1, y + 1], [north, cx, y, cx, cy, y - 1]];
    const parts = arms.flatMap(([on, x0, y0, x1, y1, salt]) => on ? wallPiece(x0, y0, x1, y1, salt) : []);
    parts.push(...(alongX && alongY ? guardTower(x, y) : wallPost(x, y)));
    return parts;
}

type LotKind = "open" | "pad" | "bunker" | "hangar" | "command" | "radar" | "fuel" | "supply" | "battery" | "launch";

function lotOrigin(x: number, y: number): [number, number]
{
    return [Math.floor(x / lotPitch) * lotPitch + 1, Math.floor(y / lotPitch) * lotPitch + 1];
}

// What lots inside the wall hold, by the hash of a lot: each kind up to its running share. A command
// block stands only in the heart, a bunker anywhere else.
const insideShares: readonly [number, LotKind][] = [[0.1, "open"], [0.2, "pad"], [0.44, "bunker"], [0.58, "hangar"], [0.66, "command"], [0.72, "radar"], [0.8, "fuel"], [0.87, "supply"], [1, "battery"]];

// What a lot holds, from the hash of its first tile.
function lotKind(ax: number, ay: number): LotKind
{
    const launch = launchLotOf(ax, ay);
    if (launch && launch.x === ax && launch.y === ay) {return "launch";}
    const roll = hash(ax, ay, 410);
    if (!insideLot(Math.floor(ax / lotPitch), Math.floor(ay / lotPitch)))
    {
        if (roll < 0.6) {return "open";}
        return roll < 0.8 ? "fuel" : "supply";
    }
    const kind = insideShares.find(([share]) => roll < share)?.[1] ?? "battery";
    return kind === "command" && heartAt(ax + 1, ay + 1) <= 0.5 ? "bunker" : kind;
}

/** What the ground of an outpost lot shows: something built on it, bare concrete (`open`) or a landing pad (`pad`). */
export function outpostLotGround(x: number, y: number): "built" | "open" | "pad"
{
    const kind = lotKind(...lotOrigin(x, y));
    return kind === "open" || kind === "pad" ? kind : "built";
}

type Place = (u: number, v: number, width: number, depth: number) => Plot;

function centre(plot: Plot): [number, number]
{
    return [plot.x + plot.width / 2, plot.y + plot.depth / 2];
}

// An AA gun: a ring mount, a turret and two barrels raised towards the sky.
function aaGun(x: number, y: number, z: number, yaw: number): StructurePart[]
{
    const [fx, fy] = [Math.sin(yaw), Math.cos(yaw)];
    const parts: StructurePart[] = [
        { shape: "cylinder", x, y, z, width: 0.55, depth: 0.55, height: 1.5, colour: "outpostGun" },
        { shape: "box", x, y, z: z + 1.5, width: 0.36, depth: 0.36, height: 3, yaw, colour: "outpostGun", wall: "plain", roof: "hazard" },
        glowBall(x - fx * 0.15, y - fy * 0.15, z + 4.5),
    ];
    for (const side of [-0.08, 0.08])
    {
        const [bx, by] = [x + fy * side, y - fx * side];
        parts.push(strut("cylinder", [bx, by], z + 3, [bx + fx * 0.6, by + fy * 0.6], z + 3 + 11, 0.06, "outpostBarrel"));
    }
    return parts;
}

// A bunker in two or three steps of slit-windowed concrete, sometimes with an AA gun on top.
function bunkerLot(ax: number, ay: number, place: Place, heart: number): StructurePart[]
{
    // Many shallow steps fake the sloped walls of a blockhouse.
    const steps = 3 + (hash(ax, ay, 420) < 0.3 + 0.4 * heart ? 1 : 0);
    const parts: StructurePart[] = [];
    let z = 0;
    for (let i = 0; i < steps; i++)
    {
        const inset = 0.1 + i * 0.22;
        const plot = place(inset, inset, 2.8 - 2 * inset, 2.8 - 2 * inset);
        const height = i === 0 ? 6 : 5;
        parts.push({ ...box(plot, z, height, i === steps - 1 ? "outpostBunkerShade" : "untinted", "bunker", "bunkerRoof"), shift: [hash(ax + i, ay, 421), 0] });
        z += height;
    }
    const [cx, cy] = centre(place(0.1, 0.1, 2.8, 2.8));
    if (hash(ax, ay, 422) < 0.55) {parts.push(...aaGun(cx, cy, z, hash(ax, ay, 423) * Math.PI * 2));}
    else {parts.push({ shape: "box", x: cx - 0.2, y: cy + 0.15, z, width: 0.4, depth: 0.3, height: 3, colour: "outpostSteel", wall: "plain", roof: "vents" });}
    parts.push(glowBall(...centre(place(0.1, 0.1, 0.2, 0.2)), 6), glowBall(...centre(place(2.7, 2.7, 0.2, 0.2)), 6));
    return parts;
}

// A hangar: an arched vault along the lot with red bands, a lit door at the end facing the camera
// and red lights at the door.
function hangarLot(ax: number, ay: number, place: Place): StructurePart[]
{
    const plot = place(0.1, 0.4, 2.8, 2.0);
    const alongX = plot.width > plot.depth;
    const [cx, cy] = centre(plot);
    const [length, span] = alongX ? [plot.width, plot.depth] : [plot.depth, plot.width];
    // A point `along` tiles down the vault's length and `across` tiles over it, and a size laid the same way.
    const at = (along: number, across: number): [number, number] => alongX ? [cx + along, cy + across] : [cx + across, cy + along];
    const sized = (along: number, across: number): [number, number] => alongX ? [along, across] : [across, along];
    const height = span / pixelTiles;
    const yaw = alongX ? 0 : Math.PI / 2;
    const [coreWidth, coreDepth] = sized(length, span * 0.8);
    const parts: StructurePart[] = [
        { shape: "pipe", x: cx, y: cy, z: -height / 2, width: length, depth: span, height, yaw, colour: "outpostHangar" },
        { shape: "box", x: cx, y: cy, z: 0, width: coreWidth, depth: coreDepth, height: height * 0.4, colour: "outpostHangar", shadow: false },
    ];
    for (const t of [-0.25, 0.25])
    {
        const [bx, by] = at(t * length, 0);
        parts.push({ shape: "pipe", x: bx, y: by, z: -height / 2 - 0.4, width: 0.12, depth: span + 0.05, height: height + 0.8, yaw, colour: "outpostStripe", shadow: false });
    }
    // The door on the end towards +x or +y, which faces the camera.
    const door = 0.5 * span;
    const doorHeight = height * 0.38;
    const [dx, dy] = at(length / 2, 0);
    const [doorWidth, doorDepth] = sized(0.06, door);
    parts.push(
        { shape: "box", x: dx, y: dy, z: 0, width: doorWidth, depth: doorDepth, height: doorHeight, colour: "untinted", wall: "hangarDoor", roof: "plain", shadow: false },
        glowBall(...at(length / 2, -door / 2 - 0.08), doorHeight + 1),
        glowBall(...at(length / 2, door / 2 + 0.08), doorHeight + 1),
    );
    if (hash(ax, ay, 430) < 0.5)
    {
        const [sx, sy] = centre(place(0.3, 2.45, 0.5, 0.45));
        parts.push({ shape: "box", x: sx, y: sy, z: 0, width: 0.5, depth: 0.45, height: 4, colour: "untinted", wall: "bunker", roof: "bunkerRoof" });
    }
    return parts;
}

// A landing pad (painted on the ground) with a light at each corner, and sometimes a dropship.
function padLot(ax: number, ay: number, place: Place): StructurePart[]
{
    const parts: StructurePart[] = [];
    for (const [u, v, colour] of [[0.15, 0.15, "outpostPadLight"], [2.85, 0.15, "beacon"], [0.15, 2.85, "beacon"], [2.85, 2.85, "outpostPadLight"]] as const)
    {
        const [lx, ly] = centre(place(u - 0.05, v - 0.05, 0.1, 0.1));
        parts.push({ shape: "box", x: lx, y: ly, z: 0, width: 0.1, depth: 0.1, height: 1, colour, wall: "blink", roof: "blink", shadow: false });
    }
    if (hash(ax, ay, 440) < 0.4)
    {
        const [cx, cy] = centre(place(0.1, 0.1, 2.8, 2.8));
        const alongX = hash(ax, ay, 441) < 0.5;
        const size = (w: number, d: number): [number, number] => alongX ? [w, d] : [d, w];
        const [fw, fd] = size(1.3, 0.42);
        const [ww, wd] = size(0.45, 1.5);
        const [tw, td] = size(0.3, 0.06);
        const [kx, ky] = alongX ? [0.45, 0] : [0, 0.45];
        parts.push(
            { shape: "box", x: cx, y: cy, z: 1, width: fw, depth: fd, height: 4, colour: "outpostSteel", wall: "plain", roof: "bunkerRoof" },
            { shape: "box", x: cx - kx * 0.2, y: cy - ky * 0.2, z: 2, width: ww, depth: wd, height: 1.2, colour: "outpostTank" },
            { shape: "box", x: cx - kx * 1.2, y: cy - ky * 1.2, z: 5, width: tw, depth: td, height: 4, colour: "outpostSteel", shadow: false },
            { shape: "box", x: cx + kx, y: cy + ky, z: 3.5, width: alongX ? 0.2 : 0.3, depth: alongX ? 0.3 : 0.2, height: 1.5, colour: "outpostSlit", wall: "glow", roof: "glow", shadow: false },
        );
    }
    return parts;
}

// A command block: a stepped slab with slit windows, a lattice mast and a dish on the roof.
function commandLot(ax: number, ay: number, place: Place): StructurePart[]
{
    const low = place(0.1, 0.1, 2.8, 2.8);
    const high = place(0.5, 0.3, 1.9, 1.6);
    const top = 14 + step * Math.floor(hash(ax, ay, 450) * 2);
    const roof = top + 10;
    const [mx, my] = centre(place(0.6, 0.5, 0.35, 0.35));
    const [dx, dy] = centre(place(1.8, 1.3, 0, 0));
    return [
        { ...box(low, 0, top, "untinted", "bunker", "bunkerRoof"), shift: [hash(ax, ay, 451), 0] },
        { ...box(high, top, 10, "outpostBunkerShade", "bunker", "bunkerRoof"), shift: [hash(ax, ay, 452), 0] },
        { shape: "mast", x: mx, y: my, z: roof, width: 0.22, depth: 0.22, height: heightCap - roof, colour: "outpostTower", shadow: false },
        glowBall(mx, my, heightCap - 2),
        { shape: "cylinder", x: dx, y: dy, z: roof, width: 0.12, depth: 0.12, height: 3, colour: "outpostSteel", shadow: false },
        { shape: "dome", x: dx, y: dy, z: roof + 3, width: 0.8, depth: 0.8, height: 2, tilt: 0.7, yaw: hash(ax, ay, 453) * 6, colour: "outpostDish", shadow: false },
    ];
}

// A radar station: a big tilted dish on a pedestal over an equipment hut, or a radome.
function radarLot(ax: number, ay: number, place: Place): StructurePart[]
{
    const [cx, cy] = centre(place(0.3, 0.3, 2.2, 2.2));
    const parts: StructurePart[] = [
        { ...box(place(0.3, 0.3, 2.2, 2.2), 0, 6, "untinted", "bunker", "bunkerRoof"), shift: [hash(ax, ay, 460), 0] },
        { shape: "cylinder", x: cx, y: cy, z: 6, width: 0.6, depth: 0.6, height: 6, colour: "outpostSteel" },
    ];
    if (hash(ax, ay, 461) < 0.35)
    {
        parts.push({ shape: "ball", x: cx, y: cy, z: 10, width: 1.4, depth: 1.4, height: 1.4 / pixelTiles, colour: "outpostDish" }, glowBall(cx, cy, 10 + 1.4 / pixelTiles));
        return parts;
    }
    const yaw = hash(ax, ay, 462) * Math.PI * 2;
    const [fx, fy] = [Math.sin(yaw), Math.cos(yaw)];
    parts.push(
        { shape: "dome", x: cx, y: cy, z: 12, width: 2.0, depth: 2.0, height: 5, tilt: 0.9, yaw, colour: "outpostDish" },
        strut("cylinder", [cx, cy], 13, [cx + fx * 0.7, cy + fy * 0.7], 26, 0.05, "outpostSteel"),
        glowBall(cx + fx * 0.7, cy + fy * 0.7, 26),
    );
    return parts;
}

// Fuel tanks: two or three horizontal tanks on saddles, banded red, and a pipe along their ends.
function fuelLot(ax: number, ay: number, place: Place): StructurePart[]
{
    const parts: StructurePart[] = [];
    const along = place(0, 0, 1, 0).width === 1;
    const count = hash(ax, ay, 470) < 0.5 ? 2 : 3;
    const across = 0.7;
    for (let i = 0; i < count; i++)
    {
        const v = 0.15 + i * (2.7 - across) / Math.max(1, count - 1);
        const plot = place(0.2, v, 2.3, across);
        const [cx, cy] = centre(plot);
        const height = across / pixelTiles;
        const yaw = along ? 0 : Math.PI / 2;
        parts.push({ shape: "pipe", x: cx, y: cy, z: 1, width: 2.3, depth: across, height, yaw, colour: "outpostTank" });
        for (const t of [-0.6, 0.6])
        {
            const [bx, by] = along ? [cx + t, cy] : [cx, cy + t];
            parts.push(
                { shape: "pipe", x: bx, y: by, z: 1 - 0.03 / pixelTiles, width: 0.1, depth: across + 0.06, height: height + 0.06 / pixelTiles, yaw, colour: "outpostStripe", shadow: false },
                { shape: "box", x: bx, y: by, z: 0, width: along ? 0.16 : across * 0.8, depth: along ? across * 0.8 : 0.16, height: 3, colour: "outpostSteel", shadow: false },
            );
        }
    }
    const [px, py] = centre(place(2.65, 0.15, 0.12, 2.7));
    parts.push({ shape: "pipe", x: px, y: py, z: 2, width: 2.7, depth: 0.1, height: 0.1 / pixelTiles, yaw: along ? Math.PI / 2 : 0, colour: "outpostSteel", shadow: false });
    return parts;
}

// A supply yard: stacks of crates in olive and blue-grey round a small shed.
function supplyLot(ax: number, ay: number, place: Place): StructurePart[]
{
    const parts: StructurePart[] = [{ ...box(place(0.2, 0.2, 1.2, 0.9), 0, 8, "untinted", "bunker", "bunkerRoof"), shift: [hash(ax, ay, 480), 0] }];
    for (let i = 0; i < 9; i++)
    {
        const [u, v] = [0.3 + (i % 3) * 0.85, 1.35 + Math.floor(i / 3) * 0.5];
        if (v > 2.6 || hash(ax + i, ay, 481) < 0.3) {continue;}
        const stack = 1 + Math.floor(hash(ax + i, ay, 482) * 3);
        parts.push(box(place(u, v, 0.6, 0.4), 0, stack * 2.5, hash(ax + i, ay, 483) < 0.5 ? "outpostCrate" : "outpostCrateBlue", "plain", "plain"));
    }
    for (let i = 0; i < 3; i++)
    {
        if (hash(ax + i, ay, 484) < 0.4) {continue;}
        parts.push(box(place(1.6 + i * 0.42, 0.25, 0.35, 0.8), 0, 2.5, "outpostCrate", "plain", "plain"));
    }
    return parts;
}

// An AA battery: three guns in low ring walls, and ammunition crates.
function batteryLot(ax: number, ay: number, place: Place): StructurePart[]
{
    const parts: StructurePart[] = [];
    for (const [u, v] of [[0.75, 0.75], [2.15, 0.85], [1.0, 2.15]] as const)
    {
        const [x, y] = centre(place(u - 0.5, v - 0.5, 1, 1));
        parts.push({ shape: "cylinder", x, y, z: 0, width: 1.0, depth: 1.0, height: 3, colour: "outpostRoof", wall: "plain", roof: "bunkerRoof" }, ...aaGun(x, y, 3, hash(ax + Math.round(u * 4), ay, 490) * Math.PI * 2));
    }
    parts.push(box(place(1.9, 1.9, 0.7, 0.5), 0, 3, "outpostCrate", "plain", "plain"));
    return parts;
}

// The launch tower, the outpost's landmark and only spire: a rocket on a hazard-striped pad beside
// a lattice gantry with service arms and red lights up its height.
function launchLot(place: Place): StructurePart[]
{
    const pad = place(0.05, 0.05, 2.9, 2.9);
    const tower = place(0.2, 0.2, 0.9, 0.9);
    const [tx, ty] = centre(tower);
    const [rx, ry] = centre(place(1.4, 1.4, 1.2, 1.2));
    const towerTop = 100;
    const rocketTop = 76;
    const nose = 14;
    const parts: StructurePart[] = [
        box(pad, 0, 2, "outpostSteel", "plain", "hazard"),
        { shape: "mast", x: tx, y: ty, z: 2, width: 0.9, depth: 0.9, height: towerTop - 2, colour: "outpostTower" },
        { shape: "cylinder", x: tx, y: ty, z: towerTop, width: 0.04, depth: 0.04, height: 6, colour: "outpostSteel", shadow: false },
        // The top light fades slowly up and down.
        { ...glowBall(tx, ty, towerTop + 6, "beacon", 0.1), wall: "blink", roof: "blink" },
        { shape: "cylinder", x: rx, y: ry, z: 2, width: 0.6, depth: 0.6, height: rocketTop - 2, colour: "outpostRocket" },
        { shape: "cone", x: rx, y: ry, z: rocketTop, width: 0.6, depth: 0.6, height: nose, colour: "outpostRocket", shadow: false },
    ];
    for (const z of [20, 60])
    {
        parts.push({ shape: "cylinder", x: rx, y: ry, z, width: 0.63, depth: 0.63, height: 3, colour: "outpostRocketBand", shadow: false });
        // A vent under each band, on the side towards the camera, boils off fuel.
        parts.push({ shape: "box", x: rx + 0.3, y: ry + 0.24, z: z - 4, width: 0.08, depth: 0.08, height: 2, colour: "outpostSteel", shadow: false, smoke: "steam" });
    }
    for (let i = 0; i < 4; i++)
    {
        const angle = (i * Math.PI) / 2 + Math.PI / 4;
        parts.push({ shape: "box", x: rx + Math.sin(angle) * 0.35, y: ry + Math.cos(angle) * 0.35, z: 2, width: 0.06, depth: 0.3, height: 12, yaw: angle, colour: "outpostRocketBand", shadow: false });
    }
    // Service arms from the gantry to the rocket, and red lights up the gantry.
    const [ax, ay] = [rx - tx, ry - ty];
    for (const z of [30, 52, 72])
    {
        parts.push({ shape: "box", x: (tx + rx) / 2, y: (ty + ry) / 2, z, width: 0.16, depth: Math.hypot(ax, ay) * 0.9, height: 2, yaw: Math.atan2(ax, ay), colour: "outpostSteel", shadow: false });
    }
    for (const z of [20, 36, 52, 68, 84])
    {
        parts.push(glowBall(tx - 0.47, ty + 0.47, z), glowBall(tx + 0.47, ty + 0.47, z), glowBall(tx + 0.47, ty - 0.47, z));
    }
    return parts;
}

function lot(ax: number, ay: number): StructurePart[]
{
    const kind = lotKind(ax, ay);
    if (kind === "open") {return [];}
    // The launch lot keeps its gantry at the back, so the rocket stands in front of it towards the camera.
    const turned = kind !== "launch";
    const [swap, flipX, flipY] = [turned && hash(ax, ay, 403) < 0.5, turned && hash(ax, ay, 404) < 0.5, turned && hash(ax, ay, 405) < 0.5];
    const place: Place = (u, v, width, depth) =>
    {
        if (swap) {[u, v, width, depth] = [v, u, depth, width];}
        return { x: ax + (flipX ? lotPitch - 1 - u - width : u), y: ay + (flipY ? lotPitch - 1 - v - depth : v), width, depth };
    };
    const builders: Record<Exclude<LotKind, "open">, () => StructurePart[]> = {
        pad: () => padLot(ax, ay, place),
        bunker: () => bunkerLot(ax, ay, place, heartAt(ax + 1, ay + 1)),
        hangar: () => hangarLot(ax, ay, place),
        command: () => commandLot(ax, ay, place),
        radar: () => radarLot(ax, ay, place),
        fuel: () => fuelLot(ax, ay, place),
        supply: () => supplyLot(ax, ay, place),
        battery: () => batteryLot(ax, ay, place),
        launch: () => launchLot(place),
    };
    return builders[kind]();
}

// Whether every tile of a lot is outpost ground, so nothing built spills onto in-between land.
function lotInZone(ax: number, ay: number): boolean
{
    for (let y = ay; y < ay + lotPitch - 1; y++)
    {
        for (let x = ax; x < ax + lotPitch - 1; x++)
        {
            if (zoneAt(x, y) !== "outpost") {return false;}
        }
    }
    return true;
}

// A power pylon on an avenue tile halfway along each lot outside the wall, on some stretches, with
// cables on to the next pylon along while it stands in the same avenue block.
function pylon(x: number, y: number, alongX: boolean): StructurePart[]
{
    const along = alongX ? x : y;
    if (wrap(along, lotPitch) !== 2) {return [];}
    const [lx, ly] = [Math.floor(x / lotPitch), Math.floor(y / lotPitch)];
    if (alongX ? insideLot(lx, ly - 1) || insideLot(lx, ly) : insideLot(lx - 1, ly) || insideLot(lx, ly)) {return [];}
    const [bx, by] = alongX ? [Math.floor(x / avenuePitch), y] : [x, Math.floor(y / avenuePitch)];
    if (hash(bx, by, 495) > 0.7) {return [];}
    const [px, py] = [x + 0.5, y + 0.5];
    const [armWidth, armDepth] = alongX ? [0.08, 0.8] : [0.8, 0.08];
    const parts: StructurePart[] = [
        { shape: "mast", x: px, y: py, z: 0, width: 0.2, depth: 0.2, height: pylonHeight, colour: "outpostTower", shadow: false },
        { shape: "box", x: px, y: py, z: pylonHeight - 3, width: armWidth, depth: armDepth, height: 1, colour: "outpostTower", shadow: false },
        glowBall(px, py, pylonHeight),
    ];
    const next = along + lotPitch;
    if (Math.floor(next / avenuePitch) === Math.floor(along / avenuePitch) && zoneAt(alongX ? next : x, alongX ? y : next) === "outpost") {parts.push(...cables(px, py, alongX));}
    return parts;
}

// Two cables from a pylon at (px, py) on to the next one along x (or y).
function cables(px: number, py: number, alongX: boolean): StructurePart[]
{
    return [-0.35, 0.35].map(side =>
    {
        const [cx, cy] = alongX ? [px + lotPitch / 2, py + side] : [px + side, py + lotPitch / 2];
        return { shape: "pipe", x: cx, y: cy, z: pylonHeight - 3, width: lotPitch, depth: 0.02, height: 0.02 / pixelTiles, yaw: alongX ? 0 : Math.PI / 2, colour: "outpostCable", shadow: false };
    });
}

/** What an outpost tile holds: the wall, a pylon on an avenue, or a lot's structures on its first tile. */
export function outpostStructureAt(x: number, y: number): Structure | null
{
    let parts: StructurePart[] = [];
    if (isStreet(x, y))
    {
        parts = outpostWallAt(x, y);
        const avenue = avenueAt(x, y);
        if (parts.length === 0 && (avenue === "x" || avenue === "y")) {parts = pylon(x, y, avenue === "x");}
    }
    else if (wrap(x, lotPitch) === 1 && wrap(y, lotPitch) === 1 && lotInZone(x, y)) {parts = lot(x, y);}
    return parts.length > 0 ? { parts } : null;
}
