import { canalDrop, isCanalCut, isOpenColonyLot, lampAt } from "./colony.ts";
import { isOpenMiningLot, miningLampAt, terraces } from "./mining.ts";
import { insideOutpostWall, outpostLotGround } from "./outpost.ts";
import type { Role } from "./palette.ts";
import { color } from "./palette.ts";
import { flareAt, isOpenRefineryLot, refineryLampAt } from "./refinery.ts";
import { paintLines, paintMarks, paintWasteland } from "./wasteland-paint.ts";
import { groveAt } from "./woods.ts";
import type { SettlementKind, Zone } from "./world.ts";
import { avenueAt, fringeAt, hash, inLandmark, isBridge, isPatch, isStreet, isWater, lotCentre, lotPitch, nearPit, pitOf, wildAt, zoneAt } from "./world.ts";

// Each zone paints its ground in its own roles, so a settlement reads as its kind from the ground
// alone: oily asphalt and a canal in a colony core, rust dust and rail sidings on a refinery, dark
// rock, terraced pits and acid on a mine, concrete slabs, hazard stripes and pads on an outpost.

/** Texels along each side of a painted tile. */
export const texelsPerTile = 32;
const size = texelsPerTile;

// The roles each settlement kind paints its lots, streets and their markings in.
interface GroundRoles {
    lot: Role;
    lotSpeck: Role;
    lotSpeckDark: Role;
    street: Role;
    marking: Role;
}

const roles: Record<SettlementKind, GroundRoles> = {
    colony: { lot: "colonyAsphalt", lotSpeck: "colonyAsphaltStain", lotSpeckDark: "colonyStreet", street: "colonyStreet", marking: "colonyStreetLine" },
    refinery: { lot: "refineryDust", lotSpeck: "refineryRust", lotSpeckDark: "refineryDustDark", street: "refineryRoad", marking: "refineryRail" },
    mining: { lot: "miningRock", lotSpeck: "miningSlag", lotSpeckDark: "miningRockDark", street: "miningRoad", marking: "miningRoadTrack" },
    outpost: { lot: "outpostConcrete", lotSpeck: "outpostSeam", lotSpeckDark: "outpostSeam", street: "outpostRoad", marking: "outpostRoadLine" },
};

/** A painter for one tile of a chunk texture, with the tile's top-left texel at (left, top). */
export interface Brush {
    fill(role: Role, dx: number, dy: number, width: number, height: number): void;
    /** Leaves the whole tile transparent, for the ground shader to discard. */
    cut(): void;
    specks(light: Role, dark: Role, count: number, salt: number): void;
    ring(role: Role, cx: number, cy: number, radius: number, width: number): void;
    /** A straight stroke between two points in tile units, `width` texels wide, clipped to this tile. */
    line(role: Role, x0: number, y0: number, x1: number, y1: number, width: number): void;
    /** Runs `draw` with painting clipped to a circle round a point in tile units, and to this tile. */
    within(cx: number, cy: number, radius: number, draw: () => void): void;
}

function brush(g: CanvasRenderingContext2D, left: number, top: number, x: number, y: number): Brush
{
    return {
        fill: (role, dx, dy, width, height) =>
        {
            g.fillStyle = color(role);
            g.fillRect(left + dx, top + dy, width, height);
        },
        cut: () => { g.clearRect(left, top, size, size); },
        specks: (light, dark, count, salt) =>
        {
            for (let i = 0; i < count; i++)
            {
                g.fillStyle = color(hash(x * 64 + i, y, salt) < 0.5 ? light : dark);
                g.fillRect(left + Math.floor(hash(x, y * 64 + i, salt + 1) * size), top + Math.floor(hash(x + i, y, salt + 2) * size), 2, 2);
            }
        },
        // A circle on the ground round a point in tile units, filled when `width` is 0, clipped to this tile.
        ring: (role, cx, cy, radius, width) =>
        {
            g.save();
            g.beginPath();
            g.rect(left, top, size, size);
            g.clip();
            g.beginPath();
            g.arc(left + (cx - x) * size, top + (cy - y) * size, radius * size, 0, Math.PI * 2);
            if (width)
            {
                g.strokeStyle = color(role);
                g.lineWidth = width;
                g.stroke();
            }
            else
            {
                g.fillStyle = color(role);
                g.fill();
            }
            g.restore();
        },
        line: (role, x0, y0, x1, y1, width) =>
        {
            g.save();
            g.beginPath();
            g.rect(left, top, size, size);
            g.clip();
            g.beginPath();
            g.moveTo(left + (x0 - x) * size, top + (y0 - y) * size);
            g.lineTo(left + (x1 - x) * size, top + (y1 - y) * size);
            g.strokeStyle = color(role);
            g.lineWidth = width;
            g.stroke();
            g.restore();
        },
        within: (cx, cy, radius, draw) =>
        {
            g.save();
            g.beginPath();
            g.rect(left, top, size, size);
            g.clip();
            g.beginPath();
            g.arc(left + (cx - x) * size, top + (cy - y) * size, radius * size, 0, Math.PI * 2);
            g.clip();
            draw();
            g.restore();
        },
    };
}

function wrap(value: number, pitch: number): number
{
    return ((value % pitch) + pitch) % pitch;
}

/** Paints one tile into a chunk texture at (left, top). A tile over the canal's water plane stays transparent, but for its banks while the canal isn't sunken. */
export function paintTile(g: CanvasRenderingContext2D, left: number, top: number, x: number, y: number): void
{
    const paint = brush(g, left, top, x, y);
    const zone = zoneAt(x, y);
    if (isCanalCut(x, y))
    {
        paint.cut();
        if (canalDrop() === 0) {paintBanks(paint, x, y, "colony");}
    }
    else if (zone === "woods" || zone === "wasteland") {paintWild(paint, x, y, zone);}
    else {paintSettled(paint, x, y, zone);}
}

function paintSettled(paint: Brush, x: number, y: number, zone: SettlementKind): void
{
    if (zone === "colony" && inLandmark(x, y))
    {
        // The landmark stands on one paved square, over the lots and the streets between them.
        paintLot(paint, x, y, zone, true);
        return;
    }
    const water = isWater(x, y, zone);
    if (isStreet(x, y) && (!water || isBridge(x, y, zone)))
    {
        paintStreet(paint, x, y, zone);
        paintLampPools(paint, x, y, zone);
        if (water) {paintBridgeRails(paint, y, zone);}
        if (zone === "mining") {paintMiningOver(paint, x, y);}
        return;
    }
    if (water)
    {
        paintWater(paint, x, y, zone);
        return;
    }
    paintLot(paint, x, y, zone, isOpenSettledLot(x, y, zone));
    paintLampPools(paint, x, y, zone);
    if (zone === "mining") {paintMiningOver(paint, x, y);}
}

function isOpenSettledLot(x: number, y: number, zone: SettlementKind): boolean
{
    if (zone === "colony") {return isOpenColonyLot(x, y);}
    if (zone === "refinery") {return isOpenRefineryLot(x, y);}
    if (zone === "mining") {return isOpenMiningLot(x, y);}
    return outpostLotGround(x, y) !== "built";
}

// What a mine paints over a dry tile's ground: the acid's light along its banks, and its pits.
function paintMiningOver(paint: Brush, x: number, y: number): void
{
    if (!isWater(x, y, "mining")) {paintAcidHalo(paint, x, y);}
    if (nearPit(x, y, 0.1)) {paintPit(paint, x, y);}
}

// The acid's green light on the ground along its banks, fading out in specks.
function paintAcidHalo(paint: Brush, x: number, y: number): void
{
    const wet = (dx: number, dy: number): boolean => isWater(x + dx, y + dy, zoneAt(x + dx, y + dy)) && !isBridge(x + dx, y + dy, "mining");
    const sides = [[0, -1], [0, 1], [-1, 0], [1, 0]] as const;
    const near = sides.filter(([dx, dy]) => wet(dx, dy));
    if (near.length === 0) {return;}
    for (const [dx, dy] of near)
    {
        const [left, top, width, height] = dx === 0 ? [0, dy < 0 ? 0 : size - 6, size, 6] : [dx < 0 ? 0 : size - 6, 0, 6, size];
        paint.fill("miningAcidHalo", left, top, width, height);
    }
    paint.specks("miningAcidHalo", "miningAcidBank", 6 * near.length, 47);
}

// An open pit, terraced in benches down to an acid pool. Each deeper bench sits a little nearer the
// camera and is clipped to the one above, so the far walls show as dark striated bands under lit
// lips and the near walls hide behind the rim, as in a real hole seen from above at an angle. A
// haul ramp cuts down across the benches, and the lowest walls take the acid's green.
function paintPit(paint: Brush, x: number, y: number): void
{
    const pit = pitOf(x, y);
    if (!pit) {return;}
    const { levels, inset, shift } = terraces(pit.radius);
    const centre = (level: number): [number, number] => [pit.x + level * shift, pit.y + level * shift];
    const salt = Math.floor(pit.x) * 31 + Math.floor(pit.y);
    const bench = (level: number): void =>
    {
        const [cx, cy] = centre(level);
        const radius = pit.radius - level * inset;
        const deep = level > levels / 2;
        const tread: Role = level === levels ? "miningPitFloor" : level === 0 ? "miningPitTread" : level < levels - 1 ? "miningPitTreadMid" : "miningPitTreadDeep";
        paint.ring(tread, cx, cy, radius, 0);
        paint.within(cx, cy, radius, () =>
        {
            paint.specks(deep ? "miningPitTreadMid" : "miningSlag", "miningPitWall", 14, 46 + level);
            if (level === levels) {return;}
            // The wall down to the next bench: the next rim swept from this level's centre to its own.
            const next = radius - inset;
            const wall: Role = level >= levels - 2 ? "miningPitWallAcid" : "miningPitWall";
            for (let t = 0; t <= 4; t++) {paint.ring(wall, cx + (shift * t) / 4, cy + (shift * t) / 4, next, 0);}
            // Striations down the far wall: short strokes from its lip towards the camera.
            for (let i = 0; i < 20; i++)
            {
                const angle = Math.PI * (0.75 + hash(salt + level, i, 48));
                const [sx, sy] = [cx + Math.cos(angle) * next, cy + Math.sin(angle) * next];
                paint.line("miningPitWallLine", sx, sy, sx + shift, sy + shift, 1);
            }
            paint.ring("miningPitLip", cx, cy, next, 1);
            bench(level + 1);
        });
    };
    paint.ring("miningPitLip", pit.x, pit.y, pit.radius, 3);
    paint.within(pit.x, pit.y, pit.radius, () =>
    {
        bench(0);
        // The haul ramp: from the rim on one side down across every bench to the floor.
        const angle = hash(salt, 0, 49) < 0.5 ? Math.PI * 0.75 : Math.PI * 1.75;
        const floor = centre(levels);
        const [rx, ry] = [pit.x + Math.cos(angle - 0.9) * pit.radius, pit.y + Math.sin(angle - 0.9) * pit.radius];
        const [fx, fy] = [floor[0] + Math.cos(angle) * (pit.radius - levels * inset), floor[1] + Math.sin(angle) * (pit.radius - levels * inset)];
        paint.line("miningRoadTrack", rx, ry, fx, fy, 12);
        paint.line("miningRamp", rx, ry, fx, fy, 9);
    });
}

// A street over water is a bridge: low rails along both sides.
function paintBridgeRails(paint: Brush, y: number, zone: SettlementKind): void
{
    const bank: Role = zone === "colony" ? "colonyCanalBank" : "miningSlag";
    if (wrap(y, lotPitch) === 0)
    {
        paint.fill(bank, 0, 0, size, 3);
        paint.fill(bank, 0, size - 3, size, 3);
    }
    else
    {
        paint.fill(bank, 0, 0, 3, size);
        paint.fill(bank, size - 3, 0, 3, size);
    }
}

// The pool of light under each street lamp on or next to a colony, refinery or mining tile, clipped to the tile.
function paintLampPools(paint: Brush, x: number, y: number, zone: SettlementKind): void
{
    if (zone === "outpost") {return;}
    const lamps: Record<Exclude<SettlementKind, "outpost">, [typeof lampAt, Role, Role]> = {
        colony: [lampAt, "colonyLampPool", "colonyLampGlow"],
        refinery: [refineryLampAt, "refineryLampPool", "refineryLampGlow"],
        mining: [miningLampAt, "miningLampPool", "miningLampGlow"],
    };
    const [find, pool, glow] = lamps[zone];
    for (const [dx, dy] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]] as const)
    {
        const post = find(x + dx, y + dy);
        if (!post) {continue;}
        paint.ring(pool, post.x, post.y, 0.62, 0);
        paint.ring(glow, post.x, post.y, 0.34, 0);
    }
}

function paintWild(paint: Brush, x: number, y: number, zone: "woods" | "wasteland"): void
{
    const woods = zone === "woods";
    const patch = isPatch(x, y);
    paint.fill(woods ? (patch ? "woodsMossDark" : "woodsMoss") : (patch ? "earthDark" : "earth"), 0, 0, size, size);
    // Wasteland's darker patches follow the noise in blocks of a quarter tile, not whole tiles.
    if (!woods) {paintPatchEdges(paint, x, y, patch);}
    paint.specks(woods ? "woodsMossSpeck" : "earthSpeck", woods ? "woodsMossSpeckDark" : "earthSpeckDark", 40, 9);
    if (woods) {paintGrove(paint, x, y);}
    else {paintWasteland(paint, x, y);}
    paintMarks(paint, x, y);
    // Along the border between woods and wasteland, each spills a little into the other.
    const border = Math.abs(wildAt(x, y) - 0.5);
    if (border < 0.04) {paint.specks(woods ? "earthDust" : "woodsMoss", woods ? "earth" : "woodsMossDark", Math.round((0.04 - border) * 900), 41);}
    // Near a settlement its dust spreads out over the in-between land, thinning with distance.
    const fringe = fringeAt(x, y);
    if (fringe)
    {
        const { lot, lotSpeck } = roles[fringe.kind];
        paint.specks(lot, lotSpeck, Math.round(fringe.near * fringe.near * 60), 40);
    }
    paintLines(paint, x, y);
}

function paintPatchEdges(paint: Brush, x: number, y: number, patch: boolean): void
{
    const step = size / 4;
    for (let j = 0; j < 4; j++)
    {
        for (let i = 0; i < 4; i++)
        {
            const inside = isPatch(x + (i + 0.5) / 4, y + (j + 0.5) / 4);
            if (inside !== patch) {paint.fill(inside ? "earthDark" : "earth", i * step, j * step, step, step);}
        }
    }
}

// A grove's floor: dark litter under thickets, deep shade round a tall tree, pale lichen in a
// clearing, a faint stain of spores among fungi and crystals.
function paintGrove(paint: Brush, x: number, y: number): void
{
    // Tiles along a grove's edge may take a neighbour's floor, so its square doesn't show.
    const grove = groveAt(x + Math.round((hash(x, y, 52) - 0.5) * 1.6), y + Math.round((hash(x, y, 53) - 0.5) * 1.6));
    if (grove === "thicket" || grove === "tall") {paint.specks("woodsShade", "woodsMossDark", 70, 50);}
    if (groveAt(x, y) === "tall")
    {
        const [cx, cy] = [Math.floor(x / lotPitch) * lotPitch + lotPitch / 2, Math.floor(y / lotPitch) * lotPitch + lotPitch / 2];
        paint.within(cx, cy, 1.6, () => { paint.specks("woodsShade", "woodsShade", 90, 51); });
    }
    if (grove === "clearing") {paint.specks("woodsLichen", "woodsMossSpeck", 40, 48);}
    if (grove === "fungus" || grove === "crystal") {paint.specks("woodsSporePool", "woodsSporePool", 70, 49);}
}

function paintStreet(paint: Brush, x: number, y: number, zone: SettlementKind): void
{
    const { street, marking } = roles[zone];
    const avenue = avenueAt(x, y) !== null;
    if (zone === "outpost" && !insideOutpostWall(x, y))
    {
        paintOutsideWall(paint);
        return;
    }
    // On a mine only the avenues are haul roads; lot streets are bare rock crossed by tyre tracks.
    paint.fill(zone === "mining" && !avenue ? "miningRock" : street, 0, 0, size, size);
    const alongX = wrap(y, lotPitch) === 0;
    const alongY = wrap(x, lotPitch) === 0;
    if (alongX && alongY) {return;}
    // Draws a strip along the street, `offset` texels off its middle.
    const strip = (role: Role, offset: number, width: number, from = 0, length = size): void =>
    {
        if (alongX) {paint.fill(role, from, size / 2 + offset, length, width);}
        else {paint.fill(role, size / 2 + offset, from, width, length);}
    };
    if (zone === "colony")
    {
        for (let d = 2; d < size; d += 16)
        {
            if (avenue)
            {
                strip(marking, -4, 2, d, 8);
                strip(marking, 2, 2, d, 8);
            }
            else {strip(marking, -1, 2, d, 8);}
        }
    }
    else if (zone === "refinery")
    {
        paint.specks("refineryDustDark", "refineryOil", 16, 41);
        if (!avenue) {return;}
        // A rail siding down the avenue: ties, then two rails.
        for (let d = 1; d < size; d += 4) {strip("refineryTie", -7, 14, d, 2);}
        strip(marking, -6, 1);
        strip(marking, 5, 1);
    }
    else if (zone === "mining") {paintTracks(paint, x, y, avenue, strip);}
    else if (avenue) {paintOutpostAvenue(strip, marking);}
}

// Hazard stripes along both edges of an outpost avenue, and a dim centre line; lot streets stay plain.
function paintOutpostAvenue(strip: (role: Role, offset: number, width: number, from: number, length: number) => void, marking: Role): void
{
    for (let d = 0; d < size; d += 8)
    {
        strip("outpostHazard", -16, 3, d, 4);
        strip("outpostHazardDark", -16, 3, d + 4, 4);
        strip("outpostHazard", 13, 3, d + 4, 4);
        strip("outpostHazardDark", 13, 3, d, 4);
    }
    for (let d = 4; d < size; d += 16) {strip(marking, -1, 2, d, 8);}
}

// Outside an outpost's wall the ground is bare and unmarked, lots and streets alike.
function paintOutsideWall(paint: Brush): void
{
    paint.fill("outpostBare", 0, 0, size, size);
    paint.specks("outpostSeam", "outpostRoad", 40, 46);
}

// Tyre tracks along a mine's haul road, fainter on the bare rock of a lot street.
function paintTracks(paint: Brush, x: number, y: number, avenue: boolean, strip: (role: Role, offset: number, width: number) => void): void
{
    paint.specks("miningSlag", "miningRockDark", avenue ? 12 : 24, 42);
    if (!avenue && hash(x, y, 43) < 0.4) {return;}
    const [track, width]: [Role, number] = avenue ? ["miningRoadTrack", 3] : ["miningRockDark", 2];
    strip(track, -8, width);
    strip(track, 5, width);
}

function paintWater(paint: Brush, x: number, y: number, zone: Zone): void
{
    if (zone === "colony")
    {
        paint.fill("colonyCanal", 0, 0, size, size);
        // Oil sheen drifts in slicks across the canal, with a glint of sodium light here and there.
        for (let i = 0; i < 3; i++)
        {
            if (hash(x, y, 50 + i) < 0.6)
            {
                paint.fill(i === 2 && hash(x, y, 59) < 0.4 ? "colonyCanalGlint" : "colonyCanalSheen", Math.floor(hash(x, y, 53 + i) * 20), Math.floor(hash(x, y, 56 + i) * 28), 12, 3);
            }
        }
    }
    else
    {
        paintAcid(paint, x, y);
        return;
    }
    paintBanks(paint, x, y, zone);
}

// A dark bank round the glowing plate the acid's structure lays over its tile, with spill on the
// bank and a bright line where the acid meets it.
function paintAcid(paint: Brush, x: number, y: number): void
{
    paint.fill("miningAcidBank", 0, 0, size, size);
    paint.specks("miningAcidHalo", "miningAcidDeep", 10, 51);
    const edge = 6;
    const dry = (dx: number, dy: number): number => isWater(x + dx, y + dy, zoneAt(x + dx, y + dy)) ? 0 : edge;
    const [left, right, top, bottom] = [dry(-1, 0), dry(1, 0), dry(0, -1), dry(0, 1)];
    if (top) {paint.fill("miningAcidRim", left, edge, size - left - right, 1);}
    if (bottom) {paint.fill("miningAcidRim", left, size - edge - 1, size - left - right, 1);}
    if (left) {paint.fill("miningAcidRim", edge, top, 1, size - top - bottom);}
    if (right) {paint.fill("miningAcidRim", size - edge - 1, top, 1, size - top - bottom);}
}

// A bank where the water meets land.
function paintBanks(paint: Brush, x: number, y: number, zone: Zone): void
{
    const bank: Role = zone === "colony" ? "colonyCanalBank" : "miningSlag";
    const land = (dx: number, dy: number): boolean =>
    {
        const there = zoneAt(x + dx, y + dy);
        return !isWater(x + dx, y + dy, there) || isBridge(x + dx, y + dy, there);
    };
    const edge = zone === "colony" ? 4 : 2;
    if (land(0, -1)) {paint.fill(bank, 0, 0, size, edge);}
    if (land(0, 1)) {paint.fill(bank, 0, size - edge, size, edge);}
    if (land(-1, 0)) {paint.fill(bank, 0, 0, edge, size);}
    if (land(1, 0)) {paint.fill(bank, size - edge, 0, edge, size);}
}

function paintLot(paint: Brush, x: number, y: number, zone: SettlementKind, open: boolean): void
{
    const { lot, lotSpeck, lotSpeckDark } = roles[zone];
    paint.fill(lot, 0, 0, size, size);
    const centre = lotCentre(x, y);
    if (zone === "colony")
    {
        paint.specks(lotSpeck, lotSpeckDark, 10, 43);
        // Oily stains on built lots; an open lot is a paved square with a seam grid.
        if (!open)
        {
            for (let i = 0; i < 2; i++)
            {
                if (hash(x, y, 60 + i) < 0.4)
                {
                    paint.fill(lotSpeck, Math.floor(hash(x, y, 62 + i) * 22), Math.floor(hash(x, y, 64 + i) * 24), 10, 6);
                }
            }
        }
        else
        {
            paint.fill(lotSpeck, size / 2, 0, 1, size);
            paint.fill(lotSpeck, 0, size / 2, size, 1);
        }
    }
    else if (zone === "refinery")
    {
        paint.specks(lotSpeck, lotSpeckDark, 36, 44);
        // An open lot is a yard, black with spilt oil.
        if (open) {paint.ring("refineryOil", centre.x + hash(x, y, 66) - 0.5, centre.y + hash(x, y, 67) - 0.5, 0.9, 0);}
        // The flare's glow on the ground round its foot.
        const flare = flareAt(x, y);
        if (flare)
        {
            paint.ring("refineryFlarePool", flare.x, flare.y, 1.5, 0);
            paint.ring("refineryFlareGlow", flare.x, flare.y, 0.95, 0);
        }
    }
    else if (zone === "mining")
    {
        paint.specks(lotSpeck, lotSpeckDark, 30, 45);
        // An open lot is a yard of trodden spill, with the tyre tracks of the haul trucks across it.
        if (open)
        {
            paint.ring("miningYardSpill", centre.x + hash(x, y, 68) - 0.5, centre.y + hash(x, y, 69) - 0.5, 1.1, 0);
            const alongX = hash(Math.floor(x / lotPitch), Math.floor(y / lotPitch), 70) < 0.5;
            for (const offset of [9, 20])
            {
                if (alongX) {paint.fill("miningRockDark", 0, offset, size, 2);}
                else {paint.fill("miningRockDark", offset, 0, 2, size);}
            }
        }
    }
    else if (!insideOutpostWall(x, y)) {paintOutsideWall(paint);}
    else
    {
        // Concrete slabs with seams; a pad lot is a landing pad with markings and a hazard border.
        paint.fill(lotSpeck, 0, 0, size, 1);
        paint.fill(lotSpeck, 0, 0, 1, size);
        paint.fill(lotSpeck, size / 2, 0, 1, size);
        paint.fill(lotSpeck, 0, size / 2, size, 1);
        if (open && outpostLotGround(x, y) === "pad") {paintPad(paint, x, y);}
    }
}

// A landing pad over a whole lot: one of three markings round its centre (a ring with a cross, two
// rings, or an H in a square) and hazard stripes round its border.
function paintPad(paint: Brush, x: number, y: number): void
{
    const { x: cx, y: cy } = lotCentre(x, y);
    const marking = Math.floor(hash(Math.floor(x / lotPitch), Math.floor(y / lotPitch), 47) * 3);
    const mark = "outpostPadPaint";
    if (marking === 0)
    {
        paint.ring(mark, cx, cy, 1.15, 2);
        paint.line(mark, cx - 0.5, cy, cx + 0.5, cy, 3);
        paint.line(mark, cx, cy - 0.5, cx, cy + 0.5, 3);
    }
    else if (marking === 1)
    {
        paint.ring(mark, cx, cy, 1.2, 2);
        paint.ring(mark, cx, cy, 0.5, 2);
    }
    else
    {
        // The square's four sides, thin, then the H's three strokes.
        const strokes = [[-1, -1, 1, -1], [1, -1, 1, 1], [1, 1, -1, 1], [-1, 1, -1, -1], [-0.35, -0.5, -0.35, 0.5], [0.35, -0.5, 0.35, 0.5], [-0.35, 0, 0.35, 0]] as const;
        strokes.forEach(([x0, y0, x1, y1], i) => { paint.line(mark, cx + x0, cy + y0, cx + x1, cy + y1, i < 4 ? 2 : 3); });
    }
    const [px, py] = [wrap(x, lotPitch), wrap(y, lotPitch)];
    const edge = size - 3;
    for (let d = 0; d < size; d += 8)
    {
        if (py === 1 || py === 3)
        {
            paint.fill("outpostHazard", d, py === 1 ? 0 : edge, 4, 3);
            paint.fill("outpostHazardDark", d + 4, py === 1 ? 0 : edge, 4, 3);
        }
        if (px === 1 || px === 3)
        {
            paint.fill("outpostHazard", px === 1 ? 0 : edge, d, 3, 4);
            paint.fill("outpostHazardDark", px === 1 ? 0 : edge, d + 4, 3, 4);
        }
    }
}
