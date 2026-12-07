import type { LineTile } from "./corridors.ts";
import { linesAt } from "./corridors.ts";
import type { Brush } from "./ground-paint.ts";
import type { Role } from "./palette.ts";
import type { Patch } from "./wasteland.ts";
import { craterOf, patchAt, spotOf, wreckKindOf } from "./wasteland.ts";
import { hash, lotPitch, valueNoise } from "./world.ts";

// Wasteland ground: drifts of paler dust, flats of cracked dry mud, and under each patch's feature
// its own mark (a crater's bowl, a crash's scorch and skid, talus round rock). Roads, rail lines
// and pipelines are painted over wasteland and woods alike.

// Cracked flats: a lattice of jittered points `crackCell` tiles apart, joined to their neighbours,
// in world coordinates so the cracks run on across tiles.
const crackCell = 0.55;

function crackPoint(i: number, j: number): readonly [number, number]
{
    return [(i + (hash(i, j, 99) - 0.5) * 0.6) * crackCell, (j + (hash(i, j, 100) - 0.5) * 0.6) * crackCell];
}

function paintCracks(paint: Brush, x: number, y: number, strength: number): void
{
    const [i0, j0] = [Math.floor(x / crackCell) - 1, Math.floor(y / crackCell) - 1];
    const [i1, j1] = [Math.ceil((x + 1) / crackCell) + 1, Math.ceil((y + 1) / crackCell) + 1];
    for (let j = j0; j <= j1; j++)
    {
        for (let i = i0; i <= i1; i++)
        {
            const [ax, ay] = crackPoint(i, j);
            for (const [di, dj, salt] of [[1, 0, 101], [0, 1, 102]] as const)
            {
                if (hash(i, j, salt) > strength) {continue;}
                const [bx, by] = crackPoint(i + di, j + dj);
                paint.line("earthCrack", ax, ay, bx, by, 1);
            }
        }
    }
}

// Each patch's kind is asked for by the 9 × 16 tiles round it, and costs four zone lookups, so the
// latest few are kept (chunks are painted one after another, so neighbours repeat).
const kinds = new Map<number, Patch>();

function kindOf(x0: number, y0: number): Patch
{
    const key = x0 * 2_097_152 + y0;
    let kind = kinds.get(key);
    if (kind === undefined)
    {
        if (kinds.size >= 1024) {kinds.clear();}
        kind = patchAt(x0, y0);
        kinds.set(key, kind);
    }
    return kind;
}

// The mark each patch's feature leaves on the ground round it. Marks reach past their patch (a
// crater's ejecta, a crash's skid, talus round rock), so a tile paints those of the patches round
// its own too, clipped to the tile. No mark reaches further than the next patch.
function paintMark(paint: Brush, x0: number, y0: number): void
{
    const kind = kindOf(x0, y0);
    if (kind === "bare") {return;}
    if (kind === "crater")
    {
        const crater = craterOf(x0, y0);
        paint.within(crater.x, crater.y, crater.radius + 0.7, () => { paint.specks("earthDust", "craterRim", 70, 103); });
        paint.ring("craterFloor", crater.x, crater.y, crater.radius, 0);
        paint.ring("wasteRoadTrack", crater.x, crater.y + crater.radius * 0.12, crater.radius * 0.55, 0);
        paint.ring("craterRim", crater.x, crater.y, crater.radius, 4);
        // The rim's lit side, towards the moon.
        paint.within(crater.x - crater.radius * 0.5, crater.y - crater.radius * 0.5, crater.radius, () => { paint.ring("craterRimLit", crater.x, crater.y, crater.radius - 0.03, 2); });
        return;
    }
    if (kind === "wreck")
    {
        const spot = spotOf(x0, y0, wreckKindOf(x0, y0) === "craft" ? 1.45 : 1.2);
        paint.within(spot.x, spot.y, 1.5, () => { paint.specks("wreckScorch", "wasteSlag", 110, 104); });
        if (wreckKindOf(x0, y0) === "craft")
        {
            const [s, c] = [Math.sin(spot.yaw), Math.cos(spot.yaw)];
            // The skid it dug coming down, tapering away behind it.
            for (const [from, to, width] of [[0.6, 2, 9], [2, 3.4, 6], [3.4, 4.6, 3]] as const)
            {
                paint.line("wreckScorch", spot.x - s * from, spot.y - c * from, spot.x - s * to, spot.y - c * to, width);
            }
        }
        return;
    }
    const spot = spotOf(x0, y0, 1.2);
    const [light, dark]: [Role, Role] = kind === "rubble" || kind === "ruin" ? ["wasteSlag", "earthDark"] : ["wasteRock", "wasteRockDark"];
    paint.within(spot.x, spot.y, 2.6, () => { paint.specks(light, dark, 60, 105); });
}

/** Paints over a woods or wasteland tile the ground marks of the wasteland patches round it that reach onto it. */
export function paintMarks(paint: Brush, x: number, y: number): void
{
    const [px, py] = [Math.floor(x / lotPitch) * lotPitch, Math.floor(y / lotPitch) * lotPitch];
    for (let dy = -lotPitch; dy <= lotPitch; dy += lotPitch)
    {
        for (let dx = -lotPitch; dx <= lotPitch; dx += lotPitch) {paintMark(paint, px + dx, py + dy);}
    }
}

// Wind streaks of paler dust, all along the prevailing wind, thicker where the drift field is high.
// Each tile owns a few streaks starting on it, and paints those of the tiles upwind that reach it.
const wind = [0.94, 0.34] as const;

function paintStreaks(paint: Brush, x: number, y: number): void
{
    for (let ty = y - 1; ty <= y + 1; ty++)
    {
        for (let tx = x - 1; tx <= x; tx++)
        {
            const drift = valueNoise(tx, ty, 9, 96);
            const count = Math.floor((drift - 0.52) * 10);
            for (let i = 0; i < count; i++)
            {
                const [sx, sy] = [tx + hash(tx * 8 + i, ty, 106), ty + hash(tx, ty * 8 + i, 107)];
                const length = 0.3 + hash(tx + i, ty, 108) * 0.3;
                paint.line(i % 2 === 0 ? "earthSpeck" : "earthDust", sx, sy, sx + wind[0] * length, sy + wind[1] * length, 3 + Math.floor(hash(tx, ty + i, 109) * 2));
            }
        }
    }
}

/** Paints a wasteland tile over its base: dust drifts and cracked flats. */
export function paintWasteland(paint: Brush, x: number, y: number): void
{
    paintStreaks(paint, x, y);
    const flat = valueNoise(x, y, 14, 98);
    if (flat > 0.58) {paintCracks(paint, x, y, Math.min(0.9, (flat - 0.58) * 4));}
}

// Strokes a line's course over a tile, `offset` tiles to one side of its middle: straight across,
// or round a turn as an arc about the tile corner between its two sides.
function stroke(paint: Brush, x: number, y: number, tile: LineTile, role: Role, offset: number, width: number): void
{
    const [cx, cy] = [x + 0.5, y + 0.5];
    const turnX = tile.xMinus !== tile.xPlus;
    const turnY = tile.yMinus !== tile.yPlus;
    if (turnX && turnY)
    {
        paint.ring(role, x + (tile.xPlus ? 1 : 0), y + (tile.yPlus ? 1 : 0), 0.5 + offset, width);
        return;
    }
    if (tile.xMinus || tile.xPlus) {paint.line(role, tile.xMinus ? x : cx, cy + offset, tile.xPlus ? x + 1 : cx, cy + offset, width);}
    if (tile.yMinus || tile.yPlus) {paint.line(role, cx + offset, tile.yMinus ? y : cy, cx + offset, tile.yPlus ? y + 1 : cy, width);}
}

// Sleepers across a rail line: four along a straight tile, three fanned round a turn.
function sleepers(paint: Brush, x: number, y: number, tile: LineTile): void
{
    const half = 0.24;
    if (tile.xMinus !== tile.xPlus && tile.yMinus !== tile.yPlus)
    {
        const [px, py] = [x + (tile.xPlus ? 1 : 0), y + (tile.yPlus ? 1 : 0)];
        const [sx, sy] = [tile.xPlus ? -1 : 1, tile.yPlus ? -1 : 1];
        for (let k = 0; k < 3; k++)
        {
            const angle = ((k + 0.5) / 3) * (Math.PI / 2);
            const [dx, dy] = [sx * Math.cos(angle), sy * Math.sin(angle)];
            paint.line("wasteSleeper", px + dx * (0.5 - half), py + dy * (0.5 - half), px + dx * (0.5 + half), py + dy * (0.5 + half), 3);
        }
        return;
    }
    const alongX = tile.xMinus || tile.xPlus;
    for (let k = 0; k < 4; k++)
    {
        const t = (k + 0.5) / 4;
        if (alongX) {paint.line("wasteSleeper", x + t, y + 0.5 - half, x + t, y + 0.5 + half, 3);}
        else {paint.line("wasteSleeper", x + 0.5 - half, y + t, x + 0.5 + half, y + t, 3);}
    }
}

/** Paints the roads, rail lines and pipelines crossing an in-between tile. */
export function paintLines(paint: Brush, x: number, y: number): void
{
    for (const tile of linesAt(x, y))
    {
        if (tile.line === "road")
        {
            stroke(paint, x, y, tile, "earthDust", 0, 24);
            stroke(paint, x, y, tile, "wasteRoad", 0, 20);
            stroke(paint, x, y, tile, "wasteRoadTrack", -0.17, 3);
            stroke(paint, x, y, tile, "wasteRoadTrack", 0.17, 3);
        }
        else if (tile.line === "rail")
        {
            stroke(paint, x, y, tile, "wasteBallast", 0, 20);
            sleepers(paint, x, y, tile);
            stroke(paint, x, y, tile, "wasteRail", -0.14, 2);
            stroke(paint, x, y, tile, "wasteRail", 0.14, 2);
        }
        else
        {
            stroke(paint, x, y, tile, "earthDust", 0, 10);
        }
    }
}
