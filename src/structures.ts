import type { Role } from "./palette.ts";
import type { SettlementKind } from "./world.ts";
import { hash, heightCap, isOpenLot, isPatch, isStreet, isWater, settlementAt, zoneAt } from "./world.ts";

// What stands on each tile, described as parts of the shared structure kit. Pure like the rest of
// the world: `src/props.ts` only turns these descriptions into instances.

/** The shapes of the structure kit. Each spans a unit footprint, from its base up to its height. */
export type Shape = "box" | "cylinder" | "dome" | "cone" | "ball" | "mast" | "pipe";

/** The atlas layers a part's walls or roof can show; `plain` is white, so the part shows its colour. */
export type Skin = "plain" | "glow" | "windows" | "windowsSparse" | "windowsDense" | "hall" | "roof" | "vents" | "fans" | "helipad" | "solar" | "skylight" | "hazard";

/** One part of a structure: a kit shape placed, sized, coloured and skinned. */
export interface StructurePart {
    shape: Shape;
    /** The centre of the footprint, in tile units. */
    x: number;
    y: number;
    /** The base above the ground, in game pixels. */
    z: number;
    /** The footprint, in tiles. */
    width: number;
    depth: number;
    /** In game pixels. */
    height: number;
    yaw?: number;
    /** Multiplied onto the skins. */
    colour: Role;
    wall?: Skin;
    roof?: Skin;
    /** Shifts the wall pattern, as fractions of the atlas layer, so neighbours differ. */
    shift?: readonly [number, number];
    /** False for thin parts (stems, masts, rims) that cast no shadow, saving the shadow pass. */
    shadow?: boolean;
}

/** What stands on one tile: every part of it. */
export interface Structure {
    parts: StructurePart[];
}

/** The tallest structure rises this many game pixels above its tile (a 96 px spire and its mast). */
export const tallest = 110;

// About this share of towers are spires: tall and slender, the only things above the cap.
const spireShare = 0.03;

// Until each zone has its own structures, the placeholder towers take a tint per zone, and zones
// lean towards different windows and roofs.
const tints: Record<SettlementKind, Role> = { colony: "colonyTint", refinery: "refineryTint", mining: "miningTint", outpost: "outpostTint" };
const walls: Record<SettlementKind, Skin[]> = {
    colony: ["windows", "windows", "windowsDense", "windowsSparse"],
    refinery: ["windowsSparse", "windows", "windowsSparse", "windows"],
    mining: ["windowsSparse", "windowsSparse", "windows", "windows"],
    outpost: ["windowsSparse", "windowsSparse", "windows", "windowsSparse"],
};
const roofs: Record<SettlementKind, Skin[]> = {
    colony: ["roof", "roof", "fans", "vents", "solar", "skylight", "helipad", "fans"],
    refinery: ["roof", "vents", "vents", "roof", "fans", "skylight", "roof", "vents"],
    mining: ["roof", "roof", "vents", "roof", "fans", "vents", "solar", "roof"],
    outpost: ["roof", "hazard", "helipad", "roof", "vents", "solar", "hazard", "roof"],
};

// Game pixels of height per tile, so round parts (balls, pipes) can be sized in tiles alone:
// a scene unit of height is a tile, and a game pixel of height is √2 / 32 / cos 30° of it.
const pixelTiles = Math.SQRT2 / 32 / Math.cos(Math.PI / 6);

const neonRim = 0.035;
// The spire's antenna, about 0.55 tiles of scene height.
const mastHeight = 11;
const step = 4;

function pick<T>(list: readonly T[], roll: number): T
{
    const item = list[Math.floor(roll * list.length)];
    if (item === undefined) {throw new Error("Nothing to pick from.");}
    return item;
}

// A placeholder tower: a box with windows, sometimes stepped back once, with neon rims in colony
// cores, a little roof clutter, or as a rare spire with a mast or a lattice and a beacon on top.
function tower(x: number, y: number, zone: SettlementKind, depth: number): Structure
{
    const [cx, cy] = [x + 0.5, y + 0.5];
    const heart = Math.min(1, depth / 0.6);
    const steps = (heightCap - 16) / step + 1;
    const spire = hash(x, y, 15) < spireShare;
    const height = spire ? 64 + step * Math.floor(hash(x, y, 11) * 9) : 16 + step * Math.floor((hash(x, y, 11) * 0.55 + heart * 0.45) * steps);
    const side = (10 + 2 * Math.floor(hash(x, y, 12) * 3)) / 16;
    const variant = Math.floor(hash(x, y, 13) * 4);
    const colour = tints[zone];
    const body = { shape: "box", x: cx, y: cy, colour, wall: pick(walls[zone], variant / 4), roof: pick(roofs[zone], hash(x, y, 16)), shift: [variant / 8, (variant * 3) / 8] } as const;
    const parts: StructurePart[] = [];
    let topSide = side;
    if (spire && hash(x, y, 17) < 0.5)
    {
        // A lattice radio mast on a low block.
        const base = 16 + step * Math.floor(hash(x, y, 18) * 3);
        parts.push(
            { ...body, z: 0, width: side, depth: side, height: base },
            { shape: "mast", x: cx, y: cy, z: base, width: side * 0.35, depth: side * 0.35, height: height - base, colour: "towerRoof" },
            { shape: "ball", x: cx, y: cy, z: height, width: 0.06, depth: 0.06, height: 0.06 / pixelTiles, colour: "beacon", wall: "glow", roof: "glow", shadow: false },
        );
        return { parts };
    }
    if (!spire && height >= 28 && hash(x, y, 19) < 0.3)
    {
        // Stepped back once: the lower block's roof shows round the upper one.
        const lower = step * Math.round((height * 0.55) / step);
        topSide = side * 0.7;
        parts.push(
            { ...body, z: 0, width: side, depth: side, height: lower, roof: "roof" },
            { ...body, z: lower, width: topSide, depth: topSide, height: height - lower },
        );
    }
    else
    {
        parts.push({ ...body, z: 0, width: side, depth: side, height });
    }
    if (zone === "colony" && hash(x, y, 14) < 0.3)
    {
        const [t, s] = [neonRim, topSide];
        const rim = { shape: "box", z: height, height: t / pixelTiles, colour: variant % 2 === 0 ? "neon" : "neonCyan", wall: "glow", roof: "glow", shadow: false } as const;
        parts.push(
            { ...rim, x: cx, y: cy + s / 2, width: s + t, depth: 2 * t },
            { ...rim, x: cx, y: cy - s / 2, width: s + t, depth: 2 * t },
            { ...rim, x: cx + s / 2, y: cy, width: 2 * t, depth: s + t },
            { ...rim, x: cx - s / 2, y: cy, width: 2 * t, depth: s + t },
        );
    }
    else if (!spire && height <= heightCap - step && hash(x, y, 20) < 0.4)
    {
        parts.push(clutter(x, y, cx, cy, height, topSide));
    }
    if (spire)
    {
        parts.push(
            { shape: "cylinder", x: cx, y: cy, z: height, width: 0.024, depth: 0.024, height: mastHeight, colour: "towerRoof", shadow: false },
            { shape: "ball", x: cx, y: cy, z: height + mastHeight, width: 0.06, depth: 0.06, height: 0.06 / pixelTiles, colour: "beacon", wall: "glow", roof: "glow", shadow: false },
        );
    }
    return { parts };
}

// One piece of roof clutter, kept under the height cap: a vent housing, a pipe run or a small dome.
function clutter(x: number, y: number, cx: number, cy: number, roof: number, side: number): StructurePart
{
    const roll = hash(x, y, 21);
    const [ox, oy] = [(hash(x, y, 22) - 0.5) * side * 0.4, (hash(x, y, 23) - 0.5) * side * 0.4];
    if (roll < 0.4) {return { shape: "box", x: cx + ox, y: cy + oy, z: roof, width: side * 0.3, depth: side * 0.22, height: 4, colour: "towerRoof", wall: "plain", roof: "vents" };}
    if (roll < 0.7) {return { shape: "pipe", x: cx + ox, y: cy, z: roof, width: side * 0.8, depth: 0.05, height: 0.05 / pixelTiles, yaw: hash(x, y, 24) < 0.5 ? 0 : Math.PI / 2, colour: "roofPipe" };}
    return { shape: "dome", x: cx + ox, y: cy + oy, z: roof, width: side * 0.3, depth: side * 0.3, height: 3, colour: "facade" };
}

// A placeholder tree: a stem and a cone or round crown, jittered off the tile centre.
function tree(x: number, y: number): Structure
{
    const shape = Math.floor(hash(x, y, 11) * 5);
    const [cx, cy] = [x + 0.5 + (hash(x, y, 12) - 0.5) * 0.3, y + 0.5 + (hash(x, y, 13) - 0.5) * 0.3];
    const stem = 3;
    const stemPart: StructurePart = { shape: "cylinder", x: cx, y: cy, z: 0, width: 0.07, depth: 0.07, height: stem, colour: "trunk", shadow: false };
    // Crowns 0–2 are cones of growing size, 3–4 round blobs; sizes in game pixels across the screen.
    const yaw = hash(x, y, 60) * 6;
    if (shape < 3)
    {
        const across = (4 + shape) * 2.4 * pixelTiles * Math.cos(Math.PI / 6);
        return { parts: [stemPart, { shape: "cone", x: cx, y: cy, z: stem, width: across, depth: across, height: 8 + shape * 4, yaw, colour: "leaf" }] };
    }
    const across = (4 + (shape - 3) * 2) * 2.2 * pixelTiles * Math.cos(Math.PI / 6);
    return { parts: [stemPart, { shape: "ball", x: cx, y: cy, z: stem, width: across, depth: across, height: across / pixelTiles, yaw, colour: "leaf" }] };
}

/** The structure standing on a tile, if any. */
export function structureAt(x: number, y: number): Structure | null
{
    const here = zoneAt(x, y);
    if (here === "woods")
    {
        return hash(x, y, 10) < (isPatch(x, y) ? 0.6 : 0.35) ? tree(x, y) : null;
    }
    if (here === "wasteland") {return null;}
    // Settlements still use the placeholder towers, sparser and lower towards the edge.
    const depth = settlementAt(x, y)?.depth ?? 0;
    if (isStreet(x, y) || isWater(x, y, here) || isOpenLot(x, y, depth)) {return null;}
    if (hash(x, y, 10) > 0.6 + 0.3 * Math.min(1, depth / 0.4)) {return null;}
    return tower(x, y, here, depth);
}

/** The height of whatever stands at a point (tile units, not just tile corners), in game pixels: the highest flat top over it, else the ground. */
export function standingHeight(x: number, y: number): number
{
    const parts = structureAt(Math.floor(x), Math.floor(y))?.parts ?? [];
    let height = 0;
    for (const part of parts)
    {
        if (part.shape !== "box" && part.shape !== "cylinder") {continue;}
        if (Math.abs(x - part.x) <= part.width / 2 && Math.abs(y - part.y) <= part.depth / 2) {height = Math.max(height, part.z + part.height);}
    }
    return height;
}
