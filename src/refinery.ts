import type { Role } from "./palette.ts";
import type { Skin, Structure, StructurePart } from "./structures.ts";
import { avenueAt, avenuePitch, hash, heightCap, isStreet, lotPitch, pixelTiles, settlementAt, zoneAt } from "./world.ts";

// What stands on a refinery, as parts of the structure kit. Lots, not tiles: a hash per lot picks a
// tank farm, a processing hall, a process unit of columns in a lattice frame, a container yard or
// an open yard, and now and then a flare stack, the zone's only spires. Pipe racks run over some
// streets, tank cars stand on the rail sidings down the avenues, and sulphur lamps line the kerbs.
// Hall roofs keep their middle clear, as future turret spots.

const step = 4;
const tankTints: readonly Role[] = ["refineryTankRust", "refineryTankPale", "refineryTankRust", "refineryTankOil"];
const hallRoofs: readonly Skin[] = ["shedRoof", "shedRoof", "shedRoof", "vents", "skylight"];
const containerTints: readonly Role[] = ["refineryContainerRed", "refineryContainerGrey", "refineryContainerYellow", "refineryContainerTeal", "refineryContainerRed"];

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

function depthAt(x: number, y: number): number
{
    return settlementAt(x, y)?.depth ?? 0;
}

// How close a tile is to the heart of its refinery: 0 at the edge, 1 from about 40% of the way in.
function heartAt(x: number, y: number): number
{
    return Math.max(0, Math.min(1, depthAt(x, y) / 0.6));
}

type LotKind = "open" | "tanks" | "hall" | "process" | "containers" | "flare";

// What a lot holds, from the hash of its first tile. Open yards and container yards gather at the
// edge, process units in the heart.
function lotKind(ax: number, ay: number): LotKind
{
    const heart = heartAt(ax + 1, ay + 1);
    if (hash(ax, ay, 200) < 0.4 - 0.22 * heart) {return "open";}
    const roll = hash(ax, ay, 201);
    if (roll < 0.05) {return "flare";}
    const rest = (roll - 0.05) / 0.95;
    if (rest < 0.28) {return "tanks";}
    if (rest < 0.54) {return "hall";}
    if (rest < 0.54 + 0.12 + 0.14 * heart) {return "process";}
    return "containers";
}

/** Whether the refinery lot a tile lies on is left open, as an oil-black yard. */
export function isOpenRefineryLot(x: number, y: number): boolean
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

// Whether every tile a plot touches is refinery ground.
function inside(plot: Plot): boolean
{
    for (let y = Math.floor(plot.y); y < plot.y + plot.depth; y++)
    {
        for (let x = Math.floor(plot.x); x < plot.x + plot.width; x++)
        {
            if (zoneAt(x, y) !== "refinery") {return false;}
        }
    }
    return true;
}

function box(plot: Plot, z: number, height: number, colour: Role, wall: Skin = "plain", roof: Skin = "plain"): StructurePart
{
    return { shape: "box", x: plot.x + plot.width / 2, y: plot.y + plot.depth / 2, z, width: plot.width, depth: plot.depth, height, colour, wall, roof };
}

function glowBall(x: number, y: number, z: number, colour: Role, size = 0.06): StructurePart
{
    return { shape: "ball", x, y, z, width: size, depth: size, height: size / pixelTiles, colour, wall: "glow", roof: "glow", shadow: false };
}

// A red light on a spire's top that fades slowly up and down.
function warningLight(x: number, y: number, z: number): StructurePart
{
    const size = 0.1;
    return { shape: "ball", x, y, z, width: size, depth: size, height: size / pixelTiles, colour: "beacon", wall: "blink", roof: "blink", shadow: false };
}

// A pipe along x (or along y), lying with its underside at z.
function pipe(x: number, y: number, z: number, length: number, thick: number, alongX: boolean, colour: Role = "refineryPipe"): StructurePart
{
    return { shape: "pipe", x, y, z, width: length, depth: thick, height: thick / pixelTiles, yaw: alongX ? 0 : Math.PI / 2, colour, shadow: false };
}

// A ring of catwalk round a round part, in sulphur yellow.
function catwalk(x: number, y: number, z: number, across: number): StructurePart
{
    return { shape: "cylinder", x, y, z, width: across + 0.14, depth: across + 0.14, height: 1, colour: "refineryCatwalk", shadow: false };
}

// One storage tank: a welded shell under a shallow dome, a ladder up the side facing the camera,
// a catwalk round the rim and a small lamp on top.
function tank(x: number, y: number, across: number, height: number, colour: Role, ladderX: boolean): StructurePart[]
{
    const dome = across * 3;
    const ladder: Plot = ladderX
        ? { x: x - 0.04, y: y + across / 2 - 0.02, width: 0.08, depth: 0.06 }
        : { x: x + across / 2 - 0.02, y: y - 0.04, width: 0.06, depth: 0.08 };
    return [
        { shape: "cylinder", x, y, z: 0, width: across, depth: across, height, colour, wall: "tank", roof: "plain", shift: [hash(Math.floor(x * 7), Math.floor(y * 7), 210), 0] },
        { shape: "dome", x, y, z: height, width: across, depth: across, height: dome, colour, shadow: false },
        { ...box(ladder, 0, height, "refineryCatwalk"), shadow: false },
        catwalk(x, y, height - 1, across),
        glowBall(x, y, height + dome, "refineryLamp"),
    ];
}

// Places a rectangle given in lot coordinates (0–3 each way) on the ground, turned and mirrored per lot.
type Place = (u: number, v: number, width: number, depth: number) => Plot;

// Whether a lot's u axis runs along x, or it was turned to run along y.
function uAlongX(place: Place): boolean
{
    return place(0, 0, 1, 0).width === 1;
}

function centre(plot: Plot): [number, number]
{
    return [plot.x + plot.width / 2, plot.y + plot.depth / 2];
}

// A sphere tank for gas: a ball on four legs, with a catwalk round its waist.
function sphere(x: number, y: number, across: number): StructurePart[]
{
    const radius = across / 2 / pixelTiles;
    const base = radius * 0.45;
    const parts: StructurePart[] = [0, 1, 2, 3].map(i =>
    {
        const [dx, dy] = [(i % 2 === 0 ? -1 : 1) * across * 0.3, (i < 2 ? -1 : 1) * across * 0.3];
        return { shape: "box", x: x + dx, y: y + dy, z: 0, width: 0.07, depth: 0.07, height: base + radius, colour: "refineryRack", shadow: false };
    });
    parts.push(
        { shape: "ball", x, y, z: base, width: across, depth: across, height: 2 * radius, colour: "refineryTankPale" },
        catwalk(x, y, base + radius, across * 0.9),
    );
    return parts;
}

// A tank farm: one big tank, a group of four smaller ones linked by a manifold, or sphere tanks.
function tanksLot(ax: number, ay: number, place: Place, heart: number): StructurePart[]
{
    const colour = pick(tankTints, hash(ax, ay, 205));
    const ladderX = hash(ax, ay, 206) < 0.5;
    const variant = hash(ax, ay, 207);
    if (variant < 0.22)
    {
        if (!inside(place(0.1, 0.1, 2.8, 2.8))) {return [];}
        const parts: StructurePart[] = [];
        const big = hash(ax, ay, 213) < 0.5;
        const spots: [number, number][] = big ? [[0.85, 1.5], [2.15, 1.5]] : [[0.75, 0.75], [2.25, 0.75], [0.75, 2.25], [2.25, 2.25]];
        spots.forEach(([u, v], i) =>
        {
            if (!big && hash(ax + i, ay, 214) < 0.2) {return;}
            const [x, y] = centre(place(u, v, 0, 0));
            parts.push(...sphere(x, y, big ? 1.25 : 1.05));
        });
        const [mx, my] = centre(place(0.1, 1.42, 2.8, 0.16));
        parts.push(pipe(mx, my, 1.5, 2.8, 0.14, uAlongX(place), "refineryPipeDark"));
        return parts;
    }
    if (variant < 0.65)
    {
        const plot = place(0.25, 0.25, 2.5, 2.5);
        if (!inside(plot)) {return [];}
        const [x, y] = centre(plot);
        const height = 16 + step * Math.floor(hash(ax, ay, 208) * 2 + heart * 1.5);
        // An outlet to the lot's edge; past it would cross into the next ground chunk.
        const out = place(2.3, 1.4, 0.7, 0.2);
        const [ox, oy] = centre(out);
        return [...tank(x, y, 2.4, height, colour, ladderX), pipe(ox, oy, 2, Math.max(out.width, out.depth), 0.14, out.width > out.depth)];
    }
    const parts: StructurePart[] = [];
    const spots: [number, number][] = [[0.15, 0.15], [1.65, 0.15], [0.15, 1.65], [1.65, 1.65]];
    spots.forEach(([u, v], i) =>
    {
        const plot = place(u, v, 1.2, 1.2);
        if (!inside(plot) || hash(ax + i, ay, 209) < 0.15) {return;}
        const [x, y] = centre(plot);
        parts.push(...tank(x, y, 1.15, 10 + step * Math.floor(hash(ax + i, ay, 208) * 2.5), hash(ax + i, ay, 211) < 0.7 ? colour : pick(tankTints, hash(ax + i, ay, 212)), ladderX));
    });
    if (parts.length === 0) {return parts;}
    // A manifold between the tanks.
    const [mx, my] = centre(place(0.1, 1.42, 2.8, 0.16));
    const along = uAlongX(place);
    parts.push(pipe(mx, my, 1.5, 2.8, 0.12, along, "refineryPipeDark"));
    return parts;
}

// A processing hall with a lower annex: corrugated walls, a vented or skylit roof whose middle
// stays clear, a vent housing at each end and a short exhaust stack.
function hallLot(ax: number, ay: number, place: Place): StructurePart[]
{
    const plot = place(0.1, 0.1, 2.8, 1.9);
    if (!inside(plot)) {return [];}
    const height = 12 + step * Math.floor(hash(ax, ay, 220) * 3);
    const shift = [Math.floor(hash(ax, ay, 221) * 8) / 8, 0] as const;
    const parts: StructurePart[] = [{ ...box(plot, 0, height, "refineryHall", "shed", pick(hallRoofs, hash(ax, ay, 222))), shift }];
    const along = plot.width > plot.depth;
    for (const end of [0.12, 0.88])
    {
        const [cx, cy] = along ? [plot.x + plot.width * end, plot.y + plot.depth * 0.5] : [plot.x + plot.width * 0.5, plot.y + plot.depth * end];
        parts.push({ shape: "box", x: cx, y: cy, z: height, width: 0.32, depth: 0.32, height: 3, colour: "refineryRoofGear", wall: "plain", roof: "fans" });
    }
    const annex = place(0.1, 2.15, 1.7, 0.75);
    if (inside(annex)) {parts.push({ ...box(annex, 0, 8, "refineryHallDark", "shed", "roof"), shift: [0.5, 0] });}
    if (hash(ax, ay, 224) < 0.35)
    {
        // An exhaust stack with a pale band and a lit rim.
        const [sx, sy] = centre(place(2.25, 2.3, 0.4, 0.4));
        const top = heightCap - step * Math.floor(hash(ax, ay, 223) * 3);
        parts.push(
            { shape: "cylinder", x: sx, y: sy, z: 0, width: 0.32, depth: 0.32, height: top, colour: "refineryStack" },
            { shape: "cylinder", x: sx, y: sy, z: top - 7, width: 0.34, depth: 0.34, height: 3, colour: "refineryTankPale", shadow: false },
            { shape: "cylinder", x: sx, y: sy, z: top - 1, width: 0.36, depth: 0.36, height: 1, colour: "refineryFlame", wall: "glow", roof: "plain", shadow: false, smoke: "refinery" },
        );
    }
    // A fat pipe from the hall to the lot's edge.
    const [px, py] = centre(place(1.3, 2.0, 0.2, 1.0));
    parts.push(pipe(px, py, 4, 1, 0.18, !along));
    return parts;
}

// A process unit: two or three distillation columns ringed with catwalks, a lattice frame beside
// them, pipes between, and a pump house.
function processLot(ax: number, ay: number, place: Place, heart: number): StructurePart[]
{
    const frame = place(0.2, 0.2, 1.1, 1.1);
    if (!inside(place(0.1, 0.1, 2.8, 2.8))) {return [];}
    const [fx, fy] = centre(frame);
    const frameTop = 20 + step * Math.floor(hash(ax, ay, 230) * 2);
    const parts: StructurePart[] = [
        { shape: "mast", x: fx, y: fy, z: 0, width: frame.width, depth: frame.depth, height: frameTop, colour: "refineryRack", shadow: false },
        { ...box({ x: fx - 0.55, y: fy - 0.55, width: 1.1, depth: 1.1 }, frameTop, 1, "refineryRack", "plain", "vents"), shadow: false },
    ];
    const columns: [number, number, number][] = [[1.9, 0.55, 0.56], [2.45, 1.5, 0.36], [1.75, 1.9, 0.46], [0.75, 2.2, 0.4], [2.5, 2.5, 0.3]];
    const count = 3 + Math.floor(hash(ax, ay, 231) * 3);
    columns.slice(0, count).forEach(([u, v, across], i) =>
    {
        const [x, y] = centre(place(u - across / 2, v - across / 2, across, across));
        const height = Math.min(heightCap - 2, 22 + step * Math.floor(hash(ax + i, ay, 232) * (2 + heart * 2.5)));
        parts.push(
            { shape: "cylinder", x, y, z: 0, width: across, depth: across, height, colour: "refineryColumn", wall: "tank", shift: [i / 3, 0] },
            { shape: "dome", x, y, z: height, width: across, depth: across, height: 2, colour: "refineryColumn", shadow: false },
            catwalk(x, y, Math.round(height * 0.45), across),
            catwalk(x, y, height - 3, across),
            glowBall(x, y, height + 2, "refineryLamp"),
        );
        // A pipe from each column over to the frame.
        const [px, py] = centre(place(Math.min(u, 0.75), v - 0.07, Math.abs(u - 0.75), 0.14));
        if (Math.abs(u - 0.75) > 0.3 && i < 3) {parts.push(pipe(px, py, 10 + 4 * i, Math.abs(u - 0.75), 0.12, uAlongX(place)));}
    });
    const pump = place(0.15, 1.55, 0.9, 0.7);
    parts.push({ ...box(pump, 0, 6, "refineryHallDark", "shed", "vents"), shift: [0.25, 0] });
    return parts;
}

// A container yard: rows of stacked containers, and sometimes a gantry crane over them.
function containersLot(ax: number, ay: number, place: Place): StructurePart[]
{
    if (!inside(place(0.1, 0.1, 2.8, 2.8))) {return [];}
    const parts: StructurePart[] = [];
    const height = 4;
    for (let row = 0; row < 4; row++)
    {
        for (let column = 0; column < 2; column++)
        {
            const roll = hash(ax + column, ay + row, 240);
            if (roll < 0.22) {continue;}
            const stack = 1 + Math.floor(hash(ax + column, ay + row, 241) * 3);
            const plot = place(0.2 + column * 1.35, 0.2 + row * 0.66, 1.2, 0.46);
            for (let level = 0; level < stack; level++)
            {
                parts.push({ ...box(plot, level * height, height, pick(containerTints, hash(ax + column * 3 + level, ay + row, 242)), "ribs", "plain"), shift: [hash(ax, ay + level, 243), 0] });
            }
        }
    }
    if (hash(ax, ay, 244) < 0.45)
    {
        // A gantry crane: two A-frame legs and a beam across the yard.
        const top = 16;
        for (const u of [0.05, 2.75])
        {
            for (const v of [0.05, 2.75])
            {
                parts.push({ ...box(place(u, v, 0.2, 0.2), 0, top, "refineryCrane"), shadow: false });
            }
            parts.push(box(place(u, 0.05, 0.2, 2.9), top, 2, "refineryCrane"));
        }
        const beam = place(0.05, 1.35, 2.9, 0.3);
        parts.push(box(beam, top + 2, 2, "refineryCrane"));
    }
    return parts;
}

// A flare stack: a slender chimney far above the cap in a lattice sleeve, a knock-out drum at its
// foot, red beacons near the top and a flickering flame.
function flareLot(ax: number, ay: number, place: Place): StructurePart[]
{
    const foot = place(0.9, 0.9, 1.2, 1.2);
    if (!inside(foot)) {return [];}
    const [x, y] = centre(foot);
    const top = 72 + step * Math.floor(hash(ax, ay, 250) * 6);
    const [dx, dy] = centre(place(0.2, 2.1, 1.2, 0.6));
    const along = uAlongX(place);
    return [
        box(foot, 0, 3, "refineryRack", "plain", "hazard"),
        { shape: "mast", x, y, z: 3, width: 0.8, depth: 0.8, height: 34, colour: "refineryRack" },
        { shape: "cylinder", x, y, z: 3, width: 0.26, depth: 0.26, height: top - 3, colour: "refineryStack" },
        // Rust bands up the shaft, so it reads against the dark ground.
        ...[44, 58].map((z): StructurePart => ({ shape: "cylinder", x, y, z, width: 0.29, depth: 0.29, height: 4, colour: "refineryTankRust", shadow: false })),
        catwalk(x, y, top - 6, 0.3),
        warningLight(x - 0.18, y, top - 4),
        warningLight(x + 0.18, y, top - 4),
        glowBall(x - 0.4, y, 37, "beacon", 0.08),
        glowBall(x + 0.4, y, 37, "beacon", 0.08),
        { shape: "cone", x, y, z: top, width: 0.64, depth: 0.64, height: 18, colour: "refineryFlame", wall: "flame", roof: "flame", shadow: false, smoke: "flare" },
        { shape: "cone", x, y, z: top, width: 0.34, depth: 0.34, height: 10, colour: "refineryFlameHot", wall: "flame", roof: "flame", shadow: false },
        { shape: "pipe", x: dx, y: dy, z: 0, width: 1.2, depth: 0.5, height: 0.5 / pixelTiles, yaw: along ? 0 : Math.PI / 2, colour: "refineryTankPale" },
        pipe(x, y, 4, 1.4, 0.14, !along, "refineryPipeDark"),
    ];
}

/** Where the flare stack of the refinery lot a tile lies on stands, in tile units, or null if its lot holds none. */
export function flareAt(x: number, y: number): { x: number; y: number } | null
{
    const [ax, ay] = [Math.floor(x / lotPitch) * lotPitch + 1, Math.floor(y / lotPitch) * lotPitch + 1];
    if (lotKind(ax, ay) !== "flare" || !inside({ x: ax + 0.9, y: ay + 0.9, width: 1.2, depth: 1.2 })) {return null;}
    return { x: ax + 1.5, y: ay + 1.5 };
}

// Everything standing on the lot whose first tile is (ax, ay).
function lot(ax: number, ay: number): StructurePart[]
{
    const kind = lotKind(ax, ay);
    if (kind === "open") {return [];}
    const heart = heartAt(ax + 1, ay + 1);
    const [swap, flipX, flipY] = [hash(ax, ay, 202) < 0.5, hash(ax, ay, 203) < 0.5, hash(ax, ay, 204) < 0.5];
    const place: Place = (u, v, width, depth) =>
    {
        if (swap) {[u, v, width, depth] = [v, u, depth, width];}
        return { x: ax + (flipX ? lotPitch - 1 - u - width : u), y: ay + (flipY ? lotPitch - 1 - v - depth : v), width, depth };
    };
    if (kind === "tanks") {return tanksLot(ax, ay, place, heart);}
    if (kind === "hall") {return hallLot(ax, ay, place);}
    if (kind === "process") {return processLot(ax, ay, place, heart);}
    if (kind === "containers") {return containersLot(ax, ay, place);}
    return flareLot(ax, ay, place);
}

const rackHeight = 9;
const rackPipes: readonly Role[] = ["refineryPipe", "refineryColumn", "refineryCatwalk"];

// Whether the stretch of lot street a tile lies on (between two crossings) carries a pipe rack.
// Avenues carry the rail sidings instead.
function rackAlong(x: number, y: number, alongX: boolean): boolean
{
    const [along, across] = alongX ? [x, y] : [y, x];
    if (wrap(across, lotPitch) !== 0 || wrap(across, avenuePitch) === 0) {return false;}
    const segment = Math.floor(along / lotPitch);
    const [sx, sy] = alongX ? [segment * lotPitch + 2, y] : [x, segment * lotPitch + 2];
    if (zoneAt(sx, sy) !== "refinery" || depthAt(sx, sy) < 0.08) {return false;}
    return hash(alongX ? segment : across, alongX ? across : segment, alongX ? 260 : 261) < 0.35;
}

// One tile of pipe rack: a portal frame across the street and two or three pipes along it on top.
// Crossings carry the pipes on, a little higher for the racks along y.
function rack(x: number, y: number, alongX: boolean, crossing: boolean): StructurePart[]
{
    const lift = alongX ? 0 : 3;
    const parts: StructurePart[] = [];
    if (!crossing)
    {
        for (const side of [0.08, 0.84])
        {
            parts.push({ ...box(alongX ? { x: x + 0.45, y: y + side, width: 0.1, depth: 0.08 } : { x: x + side, y: y + 0.45, width: 0.08, depth: 0.1 }, 0, rackHeight, "refineryRack"), shadow: false });
        }
        parts.push(box(alongX ? { x: x + 0.44, y: y + 0.06, width: 0.12, depth: 0.88 } : { x: x + 0.06, y: y + 0.44, width: 0.88, depth: 0.12 }, rackHeight, 1, "refineryRack"));
    }
    const count = 2 + Math.floor(hash(alongX ? Math.floor(x / lotPitch) : x, alongX ? y : Math.floor(y / lotPitch), 262) * 2);
    for (let i = 0; i < count; i++)
    {
        const offset = 0.25 + (0.5 * i) / Math.max(1, count - 1);
        parts.push(pipe(alongX ? x + 0.5 : x + offset, alongX ? y + offset : y + 0.5, rackHeight + 1 + lift, 1, 0.17, alongX, rackPipes[i] ?? "refineryPipe"));
    }
    return parts;
}

// A tank car on the rail siding of an avenue tile: a black barrel on a low chassis. Cars stand in
// short trains, one stretch of avenue between two lot streets at a time.
function tankCar(x: number, y: number, alongX: boolean): StructurePart[]
{
    const along = alongX ? x : y;
    if (wrap(along, lotPitch) === 0) {return [];}
    const segment = Math.floor(along / lotPitch);
    // Trains span two stretches of avenue.
    if (hash(alongX ? segment >> 1 : x, alongX ? y : segment >> 1, 270) > 0.3) {return [];}
    const [cx, cy] = [x + 0.5, y + 0.5];
    const chassis: Plot = alongX ? { x: x + 0.06, y: cy - 0.16, width: 0.88, depth: 0.32 } : { x: cx - 0.16, y: y + 0.06, width: 0.32, depth: 0.88 };
    return [
        box(chassis, 0, 2, "refineryBogie"),
        { shape: "pipe", x: cx, y: cy, z: 2, width: 0.84, depth: 0.36, height: 0.36 / pixelTiles, yaw: alongX ? 0 : Math.PI / 2, colour: "refineryCar" },
        { ...box(alongX ? { x: x + 0.1, y: cy - 0.04, width: 0.8, depth: 0.08 } : { x: cx - 0.04, y: y + 0.1, width: 0.08, depth: 0.8 }, 2 + 0.36 / pixelTiles - 0.5, 1, "refineryTankPale"), shadow: false },
        { shape: "dome", x: cx, y: cy, z: 2 + 0.36 / pixelTiles - 0.5, width: 0.16, depth: 0.16, height: 2, colour: "refineryCatwalk", shadow: false },
    ];
}

const lampHeight = 9;

/** Where the street lamp of a refinery street tile stands, in tile units, or null for a tile without one. Lamps stand at the kerb halfway along each lot, fewer towards the edge and none under pipe racks. */
export function refineryLampAt(x: number, y: number): { x: number; y: number } | null
{
    const [alongX, alongY] = [wrap(y, lotPitch) === 0, wrap(x, lotPitch) === 0];
    if (alongX === alongY || wrap(alongX ? x : y, lotPitch) !== 2) {return null;}
    if (zoneAt(x, y) !== "refinery" || rackAlong(x, y, alongX)) {return null;}
    if (hash(x, y, 280) > 0.3 + 0.4 * heartAt(x, y)) {return null;}
    const side = hash(x, y, 281) < 0.5 ? 0.14 : 0.86;
    return alongX ? { x: x + 0.5, y: y + side } : { x: x + side, y: y + 0.5 };
}

// What stands on a street tile: a pipe rack, tank cars on an avenue's siding, or a lamp.
function streetParts(x: number, y: number): StructurePart[]
{
    const [alongX, alongY] = [wrap(y, lotPitch) === 0, wrap(x, lotPitch) === 0];
    if (alongX && alongY)
    {
        // A crossing carries on the racks that meet it.
        const parts: StructurePart[] = [];
        if (rackAlong(x - 1, y, true) && rackAlong(x + 1, y, true)) {parts.push(...rack(x, y, true, true));}
        if (rackAlong(x, y - 1, false) && rackAlong(x, y + 1, false)) {parts.push(...rack(x, y, false, true));}
        return parts;
    }
    if (rackAlong(x, y, alongX)) {return rack(x, y, alongX, false);}
    const avenue = avenueAt(x, y);
    if (avenue === "x" || avenue === "y") {return tankCar(x, y, avenue === "x");}
    const post = refineryLampAt(x, y);
    if (!post) {return [];}
    return [
        { shape: "cylinder", x: post.x, y: post.y, z: 0, width: 0.035, depth: 0.035, height: lampHeight, colour: "refineryLampPole", shadow: false },
        { shape: "box", x: post.x, y: post.y, z: lampHeight, width: 0.12, depth: 0.12, height: 2, colour: "refineryLamp", wall: "glow", roof: "glow", shadow: false },
    ];
}

/** What a refinery tile holds: a lot's structures on its first tile, and street furniture on a street tile. */
export function refineryStructureAt(x: number, y: number): Structure | null
{
    const parts = isStreet(x, y) ? streetParts(x, y) : wrap(x, lotPitch) === 1 && wrap(y, lotPitch) === 1 ? lot(x, y) : [];
    return parts.length > 0 ? { parts } : null;
}
