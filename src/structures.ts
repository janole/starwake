import { canalDrop, colonyAnchors, colonyStructureAt, isCanalCut } from "./colony.ts";
import { miningAnchors, miningStructureAt } from "./mining.ts";
import { outpostStructureAt, outpostWallAt } from "./outpost.ts";
import type { Role } from "./palette.ts";
import { refineryStructureAt } from "./refinery.ts";
import { lineParts, wastelandPartsAt } from "./wasteland.ts";
import { woodsPartsAt } from "./woods.ts";
import { airAltitude, isStreet, lotPitch, settlementAt, zoneAt } from "./world.ts";

// What stands on each tile, described as parts of the shared structure kit. Pure like the rest of
// the world: `src/props.ts` only turns these descriptions into instances.

/** The shapes of the structure kit. Each spans a unit footprint, from its base up to its height; a lump is a coarse ball, for tree crowns. */
export type Shape = "box" | "cylinder" | "dome" | "cone" | "ball" | "lump" | "mast" | "pipe";

/** The atlas layers a part's walls or roof can show; `plain` is white, so the part shows its colour. */
export type Skin = "plain" | "glow" | "windows" | "windowsSparse" | "windowsDense" | "hall" | "hab" | "core" | "sign" | "roof" | "vents" | "fans" | "helipad" | "solar" | "skylight" | "hazard" | "rails" | "flame" | "tank" | "ribs" | "shed" | "shedRoof" | "plant" | "plantRoof" | "acid" | "bunker" | "bunkerRoof" | "wall" | "hangarDoor" | "stripes" | "beam" | "blink";

/** What comes off a part that smokes: stack smoke in a zone's light, a flare's soot, steam or acid fumes. */
export type Smoke = "colony" | "refinery" | "mining" | "flare" | "steam" | "acid";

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
    /** Leans the part from its base by this angle in radians, towards +y turned by `yaw` (so +x at a yaw of π/2). */
    tilt?: number;
    /** Multiplied onto the skins. */
    colour: Role;
    wall?: Skin;
    roof?: Skin;
    /** Shifts the wall pattern, as fractions of the atlas layer, so neighbours differ. */
    shift?: readonly [number, number];
    /** False for thin parts (stems, masts, rims) that cast no shadow, saving the shadow pass. */
    shadow?: boolean;
    /** What rises from the part's top, if anything. */
    smoke?: Smoke;
}

/** What stands on one tile: every part of it. */
export interface Structure {
    parts: StructurePart[];
}

/** The tallest structure rises this many game pixels above its tile (a colony core's landmark, an outpost's launch tower). */
export const tallest = 110;

/** The structure standing on a tile, if any. */
export function structureAt(x: number, y: number): Structure | null
{
    const here = zoneAt(x, y);
    if (here === "woods" || here === "wasteland")
    {
        // A ragged edge can leave a stretch of an outpost's wall on in-between land.
        if (isStreet(x, y) && settlementAt(x, y)?.kind === "outpost")
        {
            const wall = outpostWallAt(x, y);
            if (wall.length > 0) {return { parts: wall };}
        }
        const parts = [...lineParts(x, y), ...(here === "wasteland" ? wastelandPartsAt(x, y) : woodsPartsAt(x, y))];
        return parts.length > 0 ? { parts } : null;
    }
    if (here === "colony") {return colonyStructureAt(x, y);}
    if (here === "refinery") {return refineryStructureAt(x, y);}
    if (here === "mining") {return miningStructureAt(x, y);}
    return outpostStructureAt(x, y);
}

/** The level of the ground under a point (tile units), in game pixels: 0, or the water's level in a sunken canal. */
export function groundLevel(x: number, y: number): number
{
    const drop = canalDrop();
    return drop > 0 && isCanalCut(Math.floor(x), Math.floor(y)) ? -drop : 0;
}

function hasFlatTopOver(part: StructurePart, x: number, y: number): boolean
{
    return (part.shape === "box" || part.shape === "cylinder") && Math.abs(x - part.x) <= part.width / 2 && Math.abs(y - part.y) <= part.depth / 2;
}

/** The height of whatever lies under the air layer at a point (tile units, not just tile corners), in game pixels: the highest flat top there, else the ground or the canal's water. Tops above the air layer don't count: the ship flies under or past them. */
export function standingHeight(x: number, y: number): number
{
    const [tx, ty] = [Math.floor(x), Math.floor(y)];
    const zone = zoneAt(tx, ty);
    // A refinery, mining or outpost lot's structures, and a wasteland patch's, hang on its first tile.
    const tiles: [number, number][] = zone === "colony" ? colonyAnchors(tx, ty) : zone === "mining" ? miningAnchors(tx, ty) : (zone === "refinery" || zone === "outpost") && !isStreet(tx, ty) || zone === "wasteland" ? [[tx, ty], [Math.floor(tx / lotPitch) * lotPitch + 1, Math.floor(ty / lotPitch) * lotPitch + 1]] : [[tx, ty]];
    let height = groundLevel(x, y);
    for (const [ax, ay] of tiles)
    {
        for (const part of structureAt(ax, ay)?.parts ?? [])
        {
            const top = part.z + part.height;
            if (top <= airAltitude && hasFlatTopOver(part, x, y)) {height = Math.max(height, top);}
        }
    }
    return height;
}
