import { canalDrop, isCanalCut, isOpenColonyLot, lampAt } from "./colony.ts";
import type { Role } from "./palette.ts";
import { color } from "./palette.ts";
import { flareAt, isOpenRefineryLot, refineryLampAt } from "./refinery.ts";
import type { SettlementKind, Zone } from "./world.ts";
import { avenueAt, fringeAt, hash, inLandmark, isBridge, isOpenLot, isPatch, isStreet, isWater, lotCentre, lotPitch, settlementAt, zoneAt } from "./world.ts";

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
    mining: { lot: "miningRock", lotSpeck: "miningSlag", lotSpeckDark: "miningRockDark", street: "miningRoad", marking: "miningRockDark" },
    outpost: { lot: "outpostConcrete", lotSpeck: "outpostSeam", lotSpeckDark: "outpostSeam", street: "outpostRoad", marking: "outpostPadMark" },
};

/** A painter for one tile of a chunk texture, with the tile's top-left texel at (left, top). */
interface Brush {
    fill(role: Role, dx: number, dy: number, width: number, height: number): void;
    /** Leaves the whole tile transparent, for the ground shader to discard. */
    cut(): void;
    specks(light: Role, dark: Role, count: number, salt: number): void;
    ring(role: Role, cx: number, cy: number, radius: number, width: number): void;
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
        return;
    }
    if (water)
    {
        paintWater(paint, x, y, zone);
        return;
    }
    const depth = settlementAt(x, y)?.depth ?? 0;
    paintLot(paint, x, y, zone, zone === "colony" ? isOpenColonyLot(x, y) : zone === "refinery" ? isOpenRefineryLot(x, y) : isOpenLot(x, y, depth));
    paintLampPools(paint, x, y, zone);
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

// The pool of sodium light under each street lamp on or next to a colony or refinery tile, clipped to the tile.
function paintLampPools(paint: Brush, x: number, y: number, zone: SettlementKind): void
{
    if (zone !== "colony" && zone !== "refinery") {return;}
    const [find, pool, glow]: [typeof lampAt, Role, Role] = zone === "colony" ? [lampAt, "colonyLampPool", "colonyLampGlow"] : [refineryLampAt, "refineryLampPool", "refineryLampGlow"];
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
    paint.fill(woods ? (patch ? "grassDark" : "grass") : (patch ? "earthDark" : "earth"), 0, 0, size, size);
    paint.specks(woods ? "grassSpeck" : "earthSpeck", woods ? "grassSpeckDark" : "earthSpeckDark", 40, 9);
    // Near a settlement its dust spreads out over the in-between land, thinning with distance.
    const fringe = fringeAt(x, y);
    if (fringe)
    {
        const { lot, lotSpeck } = roles[fringe.kind];
        paint.specks(lot, lotSpeck, Math.round(fringe.near * fringe.near * 60), 40);
    }
}

function paintStreet(paint: Brush, x: number, y: number, zone: SettlementKind): void
{
    const { street, marking } = roles[zone];
    paint.fill(street, 0, 0, size, size);
    const alongX = wrap(y, lotPitch) === 0;
    const alongY = wrap(x, lotPitch) === 0;
    if (alongX && alongY) {return;}
    const avenue = avenueAt(x, y) !== null;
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
    else if (zone === "mining")
    {
        // Tyre tracks along the haul road.
        strip(marking, -8, 3);
        strip(marking, 5, 3);
        paint.specks("miningSlag", "miningRockDark", 12, 42);
    }
    else
    {
        if (avenue)
        {
            // Hazard stripes along both edges of an avenue.
            for (let d = 0; d < size; d += 8)
            {
                strip("outpostHazard", -16, 3, d, 4);
                strip("outpostHazardDark", -16, 3, d + 4, 4);
                strip("outpostHazard", 13, 3, d + 4, 4);
                strip("outpostHazardDark", 13, 3, d, 4);
            }
        }
        for (let d = 4; d < size; d += 16) {strip(marking, -1, 2, d, 8);}
    }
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
        paint.fill("miningAcidDeep", 0, 0, size, size);
        // Bright ripples on the acid, not specks, so it never reads as grass.
        for (let i = 0; i < 4; i++)
        {
            paint.fill("miningAcid", Math.floor(hash(x, y, 51 + i) * 20), i * 8 + Math.floor(hash(x, y, 55 + i) * 6), 12, 1);
        }
    }
    paintBanks(paint, x, y, zone);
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
        // An open lot is a pit, terraced in rings down to its floor.
        if (open)
        {
            paint.ring("miningRockDark", centre.x, centre.y, 1.45, 0);
            for (const radius of [1.35, 1.05, 0.75])
            {
                paint.ring("miningPitRing", centre.x, centre.y, radius, 3);
            }
            paint.ring("miningPitFloor", centre.x, centre.y, 0.6, 0);
        }
    }
    else
    {
        // Concrete slabs with seams; an open lot is a landing pad with a ring and a hazard border.
        paint.fill(lotSpeck, 0, 0, size, 1);
        paint.fill(lotSpeck, 0, 0, 1, size);
        paint.fill(lotSpeck, size / 2, 0, 1, size);
        paint.fill(lotSpeck, 0, size / 2, size, 1);
        if (open) {paintPad(paint, x, y);}
    }
}

// A landing pad over a whole lot: a ring round its centre and hazard stripes round its border.
function paintPad(paint: Brush, x: number, y: number): void
{
    const centre = lotCentre(x, y);
    paint.ring("outpostPadMark", centre.x, centre.y, 1.2, 2);
    paint.ring("outpostPadMark", centre.x, centre.y, 0.5, 2);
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
