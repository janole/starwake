import { effects } from "./effects.ts";
import type { Role } from "./palette.ts";
import type { Skin, Smoke, Structure, StructurePart } from "./structures.ts";
import { avenuePitch, hash, heightCap, inLandmark, isBridge, isStreet, isWater, landmarkOf, landmarkTiles, lotPitch, pixelTiles, settlementAt, zoneAt } from "./world.ts";

// What stands in a colony core, as parts of the structure kit. Lots, not tiles: a hash per lot
// picks a factory hall, wings round a yard, a cluster of small blocks, two slabs, a stepped hab
// block, a radio mast or an open square, taller and denser towards the heart. Streets carry
// sodium lamps, parapets where they bridge the canal, and one elevated rail line; the middle of
// the core is its landmark, an arcology round a glowing reactor.

const step = 4;
const wallTints: readonly Role[] = ["colonyWallMauve", "colonyWallRust", "colonyWallAsh", "colonyWallSoot"];
const habWalls: readonly Skin[] = ["hab", "hab", "hab", "windowsDense"];
const habRoofs: readonly Skin[] = ["roof", "vents", "fans", "roof", "solar", "vents", "fans", "helipad"];
const hallRoofs: readonly Skin[] = ["skylight", "vents", "fans", "roof"];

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

// How close a tile is to the heart of its core: 0 at the edge, 1 from about 40% of the way in.
function heartAt(x: number, y: number): number
{
    return Math.max(0, Math.min(1, (settlementAt(x, y)?.depth ?? 0) / 0.6));
}

function buildable(x: number, y: number): boolean
{
    return zoneAt(x, y) === "colony" && !isWater(x, y, "colony");
}

type LotKind = "open" | "hall" | "court" | "cluster" | "slabs" | "stepped" | "mast";

// What a lot holds, from the hash of its first tile. Open squares and halls gather at the edge,
// stepped blocks in the heart.
function lotKind(ax: number, ay: number): LotKind
{
    const heart = heartAt(ax + 1, ay + 1);
    if (hash(ax, ay, 100) < 0.42 - 0.24 * heart) {return "open";}
    const roll = hash(ax, ay, 101);
    if (roll < 0.03) {return "mast";}
    const stepped = 0.3 * heart;
    if (roll < 0.03 + stepped) {return "stepped";}
    const rest = (roll - 0.03 - stepped) / (0.97 - stepped);
    if (rest < 0.34 - 0.14 * heart) {return "hall";}
    return rest < 0.56 ? "court" : rest < 0.8 ? "cluster" : "slabs";
}

/** Whether the colony lot a tile lies on is left open, as a paved square. */
export function isOpenColonyLot(x: number, y: number): boolean
{
    return lotKind(Math.floor(x / lotPitch) * lotPitch + 1, Math.floor(y / lotPitch) * lotPitch + 1) === "open";
}

/** A rectangle of ground, in tile units. */
interface Plot {
    x: number;
    y: number;
    width: number;
    depth: number;
}

// Whether every tile a plot touches is dry colony ground.
function dry(plot: Plot): boolean
{
    for (let y = Math.floor(plot.y); y < plot.y + plot.depth; y++)
    {
        for (let x = Math.floor(plot.x); x < plot.x + plot.width; x++)
        {
            if (!buildable(x, y)) {return false;}
        }
    }
    return true;
}

function box(plot: Plot, z: number, height: number, colour: Role, wall: Skin = "plain", roof: Skin = "plain"): StructurePart
{
    return { shape: "box", x: plot.x + plot.width / 2, y: plot.y + plot.depth / 2, z, width: plot.width, depth: plot.depth, height, colour, wall, roof };
}

function inset(plot: Plot, by: number): Plot
{
    return { x: plot.x + by, y: plot.y + by, width: plot.width - 2 * by, depth: plot.depth - 2 * by };
}

function glowBall(x: number, y: number, z: number, colour: Role): StructurePart
{
    return { shape: "ball", x, y, z, width: 0.06, depth: 0.06, height: 0.06 / pixelTiles, colour, wall: "glow", roof: "glow", shadow: false };
}

// A red light on a spire's top that fades slowly up and down.
function warningLight(x: number, y: number, z: number): StructurePart
{
    const size = 0.1;
    return { shape: "ball", x, y, z, width: size, depth: size, height: size / pixelTiles, colour: "beacon", wall: "blink", roof: "blink", shadow: false };
}

// Whether a vent steams.
function steam(x: number, y: number, salt: number): Smoke | undefined
{
    return hash(x, y, salt) < 0.3 ? "steam" : undefined;
}

// One piece of roof clutter somewhere on a roof, or nothing where it would rise above the cap.
function clutter(plot: Plot, roof: number, x: number, y: number, salt: number): StructurePart[]
{
    const [cx, cy] = [plot.x + plot.width * (0.25 + 0.5 * hash(x, y, salt)), plot.y + plot.depth * (0.25 + 0.5 * hash(x, y, salt + 1))];
    const kind = Math.floor(hash(x, y, salt + 2) * 6);
    const room = heightCap - roof;
    if (kind === 0 && room >= 4) {return [{ shape: "box", x: cx, y: cy, z: roof, width: 0.34, depth: 0.24, height: 4, colour: "colonyRoofGear", wall: "plain", roof: "vents", smoke: steam(x, y, salt + 60) }];}
    if (kind === 1 && room >= 3) {return [{ shape: "box", x: cx, y: cy, z: roof, width: 0.4, depth: 0.4, height: 3, colour: "colonyRoofGear", wall: "plain", roof: "fans" }];}
    if (kind === 2 && room >= 7) {return [{ shape: "cylinder", x: cx, y: cy, z: roof, width: 0.34, depth: 0.34, height: 7, colour: "colonyTank" }];}
    if (kind === 3 && room >= 6)
    {
        // A dish on a stem.
        return [
            { shape: "cylinder", x: cx, y: cy, z: roof, width: 0.05, depth: 0.05, height: 3, colour: "colonyRoofGear", shadow: false },
            { shape: "dome", x: cx, y: cy, z: roof + 3, width: 0.36, depth: 0.36, height: 2.5, colour: "colonyDish", shadow: false },
        ];
    }
    if (kind === 4)
    {
        const along = plot.width > plot.depth;
        return [{ shape: "pipe", x: along ? plot.x + plot.width / 2 : cx, y: along ? cy : plot.y + plot.depth / 2, z: roof, width: (along ? plot.width : plot.depth) * 0.8, depth: 0.07, height: 0.07 / pixelTiles, yaw: along ? 0 : Math.PI / 2, colour: "roofPipe", shadow: false }];
    }
    if (room >= 9) {return [{ shape: "cylinder", x: cx, y: cy, z: roof, width: 0.03, depth: 0.03, height: 9, colour: "colonyRoofGear", shadow: false }];}
    return [];
}

interface Look {
    wall: Skin;
    roof: Skin;
    colour: Role;
}

// A building on a plot: a block, stepped back once when it is tall, with roof clutter and now and
// then a magenta sign on a wall that faces the camera. Nothing where the plot isn't dry.
function building(plot: Plot, height: number, look: Look, x: number, y: number, salt: number): StructurePart[]
{
    if (!dry(plot)) {return [];}
    const shift = [Math.floor(hash(x, y, salt) * 8) / 8, Math.floor(hash(x, y, salt + 1) * 8) / 8] as const;
    const parts: StructurePart[] = [];
    let top = plot;
    if (height >= 20 && hash(x, y, salt + 2) < 0.45)
    {
        const lower = step * Math.round((height * 0.55) / step);
        top = inset(plot, Math.min(plot.width, plot.depth) * 0.14);
        parts.push({ ...box(plot, 0, lower, look.colour, look.wall, "roof"), shift }, { ...box(top, lower, height - lower, look.colour, look.wall, look.roof), shift });
    }
    else
    {
        parts.push({ ...box(plot, 0, height, look.colour, look.wall, look.roof), shift });
    }
    const pieces = Math.floor(hash(x, y, salt + 3) * 3.4);
    for (let i = 0; i < pieces; i++) {parts.push(...clutter(top, height, x, y, salt + 10 + i * 3));}
    if (height >= 12 && hash(x, y, salt + 4) < 0.05) {parts.push(sign(plot, height - 10, 8, Math.min(0.7, plot.width * 0.6, plot.depth * 0.6), hash(x, y, salt + 5) < 0.5));}
    return parts;
}

// A glowing sign flat against the wall of a plot that faces the camera along x or along y.
function sign(plot: Plot, z: number, height: number, length: number, alongX: boolean, colour: Role = "untinted", wall: Skin = "sign"): StructurePart
{
    const thick = 0.06;
    const face: Plot = alongX
        ? { x: plot.x + (plot.width - length) / 2, y: plot.y + plot.depth, width: length, depth: thick }
        : { x: plot.x + plot.width, y: plot.y + (plot.depth - length) / 2, width: thick, depth: length };
    return { ...box(face, z, height, colour, wall, "glow"), shadow: false };
}

// A height in game pixels for a building: low at the edge, up to the cap in the heart.
function rise(x: number, y: number, salt: number, heart: number): number
{
    return Math.min(heightCap, 8 + step * Math.floor(hash(x, y, salt) * (2 + heart * 5) + heart * 2));
}

// Places a rectangle given in lot coordinates (0–3 each way) on the ground, turned and mirrored per lot.
type Place = (u: number, v: number, width: number, depth: number) => Plot;

// A factory hall, sometimes with a tank yard beside it, and a chimney.
function hallLot(ax: number, ay: number, place: Place): StructurePart[]
{
    const yard = hash(ax, ay, 105) < 0.5;
    const height = 10 + step * Math.floor(hash(ax, ay, 106) * 2.5);
    const parts = building(place(0.1, 0.1, 2.8, yard ? 1.8 : 2.8), height, { wall: "hall", roof: pick(hallRoofs, hash(ax, ay, 107)), colour: pick(wallTints, hash(ax, ay, 108)) }, ax, ay, 110);
    if (parts.length === 0) {return parts;}
    const stack = place(0.4, 0.4, 0.3, 0.3);
    parts.push({ shape: "cylinder", x: stack.x + 0.15, y: stack.y + 0.15, z: height, width: 0.3, depth: 0.3, height: Math.min(heightCap - height, 16 + step * Math.floor(hash(ax, ay, 109) * 3)), colour: "colonyStack", smoke: hash(ax, ay, 131) < 0.55 ? "colony" : undefined });
    for (const u of yard ? [0.25, 1.15, 2.05] : [])
    {
        const tank = place(u, 2.15, 0.7, 0.7);
        if (!dry(tank) || hash(ax + u * 10, ay, 130) < 0.25) {continue;}
        const [x, y] = [tank.x + 0.35, tank.y + 0.35];
        parts.push(
            { shape: "cylinder", x, y, z: 0, width: 0.7, depth: 0.7, height: 9, colour: "colonyTank" },
            { shape: "dome", x, y, z: 9, width: 0.7, depth: 0.7, height: 3, colour: "colonyTank", shadow: false },
        );
    }
    return parts;
}

// A hab block stepped back twice, the tallest ordinary building: its top reaches the cap in the heart.
function steppedLot(ax: number, ay: number, place: Place, heart: number): StructurePart[]
{
    const base = place(0.1, 0.1, 2.8, 2.8);
    if (!dry(base)) {return [];}
    const colour = pick(wallTints, hash(ax, ay, 108));
    const low = 12 + step * Math.floor(hash(ax, ay, 105) * 2);
    const mid = low + 8 + step * Math.floor(hash(ax, ay, 106) * 2);
    const top = Math.min(heightCap, mid + 8 + step * Math.floor(heart * 1.99));
    const parts: StructurePart[] = [
        { ...box(base, 0, low, colour, "hab", "roof"), shift: [0.125, 0.5] },
        box(inset(base, 0.4), low, mid - low, colour, "windowsDense", pick(habRoofs, hash(ax, ay, 107))),
        { ...box(inset(base, 0.85), mid, top - mid, colour, "hab", "vents"), shift: [0.5, 0.25] },
        ...clutter({ ...base, width: 0.4 }, low, ax, ay, 110),
        ...clutter({ ...base, x: base.x + 2.4, width: 0.4 }, low, ax, ay, 113),
    ];
    if (hash(ax, ay, 109) < 0.12) {parts.push(sign(inset(base, 0.4), low + 2, 8, 1, hash(ax, ay, 116) < 0.5));}
    return parts;
}

// A lattice radio mast on a low block: a spire, one of the few things above the cap.
function mastLot(ax: number, ay: number, place: Place): StructurePart[]
{
    const base = place(0.6, 0.6, 1.8, 1.8);
    if (!dry(base)) {return [];}
    const low = 12 + step * Math.floor(hash(ax, ay, 105) * 3);
    const top = 64 + step * Math.floor(hash(ax, ay, 106) * 8);
    const [x, y] = [base.x + 0.9, base.y + 0.9];
    return [
        box(base, 0, low, pick(wallTints, hash(ax, ay, 108)), "hab", "roof"),
        { shape: "mast", x, y, z: low, width: 0.5, depth: 0.5, height: top - low, colour: "colonyRoofGear" },
        warningLight(x, y, top),
    ];
}

// Everything standing on the lot whose first tile is (ax, ay).
function lot(ax: number, ay: number): Structure | null
{
    const kind = lotKind(ax, ay);
    if (kind === "open") {return null;}
    const heart = heartAt(ax + 1, ay + 1);
    const [swap, flipX, flipY] = [hash(ax, ay, 102) < 0.5, hash(ax, ay, 103) < 0.5, hash(ax, ay, 104) < 0.5];
    const place: Place = (u, v, width, depth) =>
    {
        if (swap) {[u, v, width, depth] = [v, u, depth, width];}
        return { x: ax + (flipX ? lotPitch - 1 - u - width : u), y: ay + (flipY ? lotPitch - 1 - v - depth : v), width, depth };
    };
    const look = (salt: number): Look => ({ wall: pick(habWalls, hash(ax, ay, salt)), roof: pick(habRoofs, hash(ax, ay, salt + 1)), colour: pick(wallTints, hash(ax, ay, salt + 2)) });
    const parts: StructurePart[] = [];
    if (kind === "hall") {parts.push(...hallLot(ax, ay, place));}
    else if (kind === "stepped") {parts.push(...steppedLot(ax, ay, place, heart));}
    else if (kind === "mast") {parts.push(...mastLot(ax, ay, place));}
    else if (kind === "cluster")
    {
        for (let i = 0; i < 4; i++)
        {
            if (hash(ax + i, ay, 105) < 0.2) {continue;}
            const side = 1 + 0.3 * Math.floor(hash(ax + i, ay, 106) * 2);
            parts.push(...building(place(0.1 + (i % 2) * 1.5, 0.1 + Math.floor(i / 2) * 1.5, side, side), rise(ax + i, ay, 107, heart), look(140 + i * 3), ax, ay, 150 + i * 20));
        }
    }
    else
    {
        // Two wings round a yard, or two slabs with an alley between them.
        const second = kind === "court" ? place(0.1, 1.2, 1.1, 1.7) : place(0.1, 1.65, 2.8, 1.25);
        parts.push(
            ...building(place(0.1, 0.1, 2.8, kind === "court" ? 1.1 : 1.25), rise(ax, ay, 105, heart), look(140), ax, ay, 150),
            ...building(second, rise(ax, ay, 106, heart), look(143), ax, ay, 170),
        );
    }
    return parts.length > 0 ? { parts } : null;
}

const lampHeight = 10;

/** Where the street lamp of a colony street tile stands, in tile units, or null for a tile without one. Lamps stand at the kerb halfway along each lot, fewer towards the edge. */
export function lampAt(x: number, y: number): { x: number; y: number } | null
{
    const [alongX, alongY] = [wrap(y, lotPitch) === 0, wrap(x, lotPitch) === 0];
    if (alongX === alongY || wrap(alongX ? x : y, lotPitch) !== 2) {return null;}
    if (zoneAt(x, y) !== "colony" || inLandmark(x, y) || isWater(x, y, "colony") || railAt(x, y)) {return null;}
    if (hash(x, y, 120) > 0.35 + 0.6 * heartAt(x, y)) {return null;}
    const side = hash(x, y, 121) < 0.5 ? 0.16 : 0.84;
    return alongX ? { x: x + 0.5, y: y + side } : { x: x + side, y: y + 0.5 };
}

function lamp(x: number, y: number, z = 0): StructurePart[]
{
    return [
        { shape: "cylinder", x, y, z, width: 0.035, depth: 0.035, height: lampHeight, colour: "colonyLampPole", shadow: false },
        { shape: "box", x, y, z: z + lampHeight, width: 0.12, depth: 0.12, height: 2, colour: "colonyLamp", wall: "glow", roof: "glow", shadow: false },
    ];
}

const railDeck = 20;
// The rail line ends this deep inside the core, short of its ragged edge.
const railDepth = 0.14;

/** Whether the elevated rail line runs over a colony tile: along the avenue on the landmark block's far side, from one end of the core to the other. */
export function railAt(x: number, y: number): boolean
{
    const mark = landmarkOf(x, y);
    if (!mark || y !== mark.y - (avenuePitch - landmarkTiles + 1) / 2) {return false;}
    return (settlementAt(x, y)?.depth ?? 0) > railDepth;
}

// One tile of the elevated rail line: the deck, a pier every lot, and somewhere along it a parked train.
function rail(x: number, y: number): StructurePart[]
{
    const parts: StructurePart[] = [box({ x, y: y + 0.25, width: 1, depth: 0.5 }, railDeck, 3, "colonyRailDeck", "plain", "rails")];
    // Over the sunken canal the pier stands in the water.
    const foot = isCanalCut(x, y) ? -canalDrop() : 0;
    if (wrap(x, lotPitch) === 2) {parts.push(box({ x: x + 0.38, y: y + 0.36, width: 0.24, depth: 0.28 }, foot, railDeck - foot, "colonyRailPier"));}
    const mark = landmarkOf(x, y);
    const first = mark ? mark.x - 14 + Math.floor(hash(mark.x, mark.y, 122) * 24) : 0;
    if (x >= first && x < first + 4)
    {
        parts.push({ ...box({ x: x + 0.04, y: y + 0.33, width: 0.92, depth: 0.34 }, railDeck + 3, 6, "colonyTrain", "windowsDense", "plain"), shift: [0, 0.03], shadow: false });
    }
    return parts;
}

// The canal's water lies this many game pixels under street level when it is sunken.
const canalDepth = 8;
const deckTop = 1;
const deckThick = 3;

/** How far the canal's water lies under street level, in game pixels: 0 unless it is sunken. */
export function canalDrop(): number
{
    return effects.canal ? canalDepth : 0;
}

/** Whether a tile's ground is cut away to show the canal's water plane under it. Sunken, the cut takes the bridges too, which become decks. */
export function isCanalCut(x: number, y: number): boolean
{
    if (!effects.canal && !effects.water) {return false;}
    if (zoneAt(x, y) !== "colony" || !isWater(x, y, "colony")) {return false;}
    return effects.canal || !isBridge(x, y, "colony");
}

// Low parapets along both sides of a street tile that bridges the canal. Over the sunken canal
// the tile is a real deck on a pier, with a lamp where the bridge meets the bank.
function bridge(x: number, y: number): StructurePart[]
{
    const alongX = wrap(y, lotPitch) === 0;
    const base = effects.canal ? deckTop : 0;
    const parts: StructurePart[] = [0.02, 0.9].map(side => ({
        ...box(alongX ? { x, y: y + side, width: 1, depth: 0.08 } : { x: x + side, y, width: 0.08, depth: 1 }, base, 3, "colonyCanalBank"),
        shadow: false,
    }));
    if (!effects.canal) {return parts;}
    parts.push(
        box({ x, y, width: 1, depth: 1 }, deckTop - deckThick, deckThick, "colonyBridgeDeck"),
        box(alongX ? { x: x + 0.38, y: y + 0.1, width: 0.24, depth: 0.8 } : { x: x + 0.1, y: y + 0.38, width: 0.8, depth: 0.24 }, -canalDepth, canalDepth + deckTop - deckThick, "colonyRailPier"),
    );
    for (const end of [-1, 1])
    {
        if (isWater(alongX ? x + end : x, alongX ? y : y + end, "colony")) {continue;}
        const [along, across] = [0.5 + end * 0.42, end < 0 ? 0.06 : 0.94];
        parts.push(...lamp(alongX ? x + along : x + across, alongX ? y + across : y + along, base + 3));
    }
    return parts;
}

// Quay walls of the sunken canal: along each side of a water tile that meets land, from the water
// up to a kerb just over street level. Bridge decks pass over the water, so they are no bank.
function quays(x: number, y: number): StructurePart[]
{
    const parts: StructurePart[] = [];
    const thick = 0.12;
    for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1]] as const)
    {
        if (isCanalCut(x + dx, y + dy)) {continue;}
        const plot: Plot = dx !== 0
            ? { x: dx < 0 ? x : x + 1 - thick, y, width: thick, depth: 1 }
            : { x, y: dy < 0 ? y : y + 1 - thick, width: 1, depth: thick };
        // Only the far banks show their faces to the camera and shade the water.
        parts.push({ ...box(plot, -canalDepth, canalDepth + 1, "colonyCanalBank"), shadow: dx < 0 || dy < 0 });
    }
    return parts;
}

// The landmark: an arcology in three terraces under the cap, and above them a slender reactor
// core glowing between four pylons, capped by a mast. Its first tile is (x0, y0).
function landmark(x0: number, y0: number): Structure
{
    const base: Plot = { x: x0 + 0.1, y: y0 + 0.1, width: landmarkTiles - 0.2, depth: landmarkTiles - 0.2 };
    const [second, third] = [inset(base, 1), inset(base, 1.9)];
    const [cx, cy] = [x0 + landmarkTiles / 2, y0 + landmarkTiles / 2];
    const [low, mid, high] = [12, 24, 38];
    const [coreTop, capTop, mastTop] = [86, 92, 106];
    const shaft: Plot = { x: cx - 0.95, y: cy - 0.95, width: 1.9, depth: 1.9 };
    const parts: StructurePart[] = [
        box(base, 0, low, "colonyArcology", "hall", "roof"),
        box(second, low, mid - low, "colonyArcology", "windowsDense", "vents"),
        box(third, mid, high - mid, "colonyArcology", "hab", "roof"),
        { shape: "cylinder", x: cx, y: cy, z: high, width: 1.4, depth: 1.4, height: coreTop - high, colour: "untinted", wall: "core", roof: "glow" },
        box(shaft, coreTop, capTop - coreTop, "colonyArcologyDark", "plain", "roof"),
        { shape: "cylinder", x: cx, y: cy, z: capTop, width: 0.05, depth: 0.05, height: mastTop - capTop, colour: "colonyArcologyDark", shadow: false },
        warningLight(cx, cy, mastTop),
    ];
    for (const [dx, dy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const)
    {
        const [px, py] = [cx + dx * 0.82, cy + dy * 0.82];
        parts.push(
            box({ x: px - 0.1, y: py - 0.1, width: 0.2, depth: 0.2 }, high, coreTop - high, "colonyArcologyDark"),
            glowBall(px, py, capTop, "beacon"),
            // A beacon on each corner of the lowest terrace.
            glowBall(cx + dx * (base.width / 2 - 0.2), cy + dy * (base.depth / 2 - 0.2), low, "beacon"),
        );
    }
    // On the two faces towards the camera: the reactor's glow behind a gate, and magenta signs.
    for (const alongX of [true, false])
    {
        parts.push(
            sign(third, mid + 2, high - mid - 4, 1.4, alongX, "untinted", "core"),
            sign(second, low + 2, 8, 1.2, alongX),
            sign(base, 0, 8, 1.6, alongX, "colonyLamp", "glow"),
        );
        // Fat pipes run from the second terrace out over the first.
        for (const offset of [-1.6, 1.6])
        {
            const [reach, across] = [second.width / 2 + 0.5, offset];
            parts.push({ shape: "pipe", x: alongX ? cx + across : cx + reach, y: alongX ? cy + reach : cy + across, z: low, width: 1, depth: 0.3, height: 0.3 / pixelTiles, yaw: alongX ? Math.PI / 2 : 0, colour: "roofPipe" });
        }
    }
    return { parts };
}

// What stands on a street tile: the rail line, a bridge and the sunken canal's quay walls, or a lamp.
function streetParts(x: number, y: number, sunken: boolean): StructurePart[]
{
    const parts: StructurePart[] = railAt(x, y) ? rail(x, y) : [];
    if (isWater(x, y, "colony"))
    {
        if (isBridge(x, y, "colony")) {parts.push(...bridge(x, y));}
        if (sunken) {parts.push(...quays(x, y));}
        return parts;
    }
    const post = parts.length === 0 ? lampAt(x, y) : null;
    return post ? lamp(post.x, post.y) : parts;
}

/** What a colony tile holds: a lot's buildings on its first tile, street furniture on a street tile, the landmark on its first tile, and quay walls on a tile of the sunken canal. */
export function colonyStructureAt(x: number, y: number): Structure | null
{
    const mark = landmarkOf(x, y);
    if (mark && inLandmark(x, y)) {return x === mark.x && y === mark.y ? landmark(x, y) : null;}
    const sunken = effects.canal && isWater(x, y, "colony");
    const parts = isStreet(x, y) ? streetParts(x, y, sunken) : [
        ...(wrap(x, lotPitch) === 1 && wrap(y, lotPitch) === 1 ? lot(x, y)?.parts ?? [] : []),
        ...(sunken ? quays(x, y) : []),
    ];
    return parts.length > 0 ? { parts } : null;
}

/** The tiles whose structures can stand over a colony tile: itself, its lot's first tile and the landmark's. */
export function colonyAnchors(x: number, y: number): [number, number][]
{
    const mark = landmarkOf(x, y);
    if (mark && inLandmark(x, y)) {return [[mark.x, mark.y]];}
    if (isStreet(x, y)) {return [[x, y]];}
    // A lot's buildings hang on its first tile; a water tile holds its own quay walls.
    return [[x, y], [Math.floor(x / lotPitch) * lotPitch + 1, Math.floor(y / lotPitch) * lotPitch + 1]];
}
