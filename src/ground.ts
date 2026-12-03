import { context2d, offscreen } from "./canvas.ts";
import { screenToWorld, tileHeight, tileWidth, worldToScreen } from "./iso.ts";
import type { Role } from "./palette.ts";
import { color } from "./palette.ts";
import { biome, hash, isPatch, isStreet } from "./world.ts";

// Flat ground is painted into cached chunk canvases around the camera and dropped behind it.

/** Tiles along each side of a ground chunk. */
export const chunkTiles = 16;
const chunkWidth = chunkTiles * tileWidth;
const chunkHeight = chunkTiles * tileHeight;
// Chunks this far past the canvas edge are painted ahead, one per frame; past `keepMargin` they go.
const prepareMargin = 128;
const keepMargin = 384;

const chunks = new Map<string, HTMLCanvasElement>();

function chunkKey(cx: number, cy: number): string
{
    return cx + "," + cy;
}

interface TileLook {
    base: Role;
    seam: Role | null;
    speck: Role;
}

function tileLook(x: number, y: number): TileLook
{
    switch (biome(x, y))
    {
        case "city":
            return isStreet(x, y)
                ? { base: "street", seam: null, speck: "streetLine" }
                : { base: "plaza", seam: "plazaSeam", speck: "plazaSeam" };
        case "woods":
            return { base: isPatch(x, y) ? "grassDark" : "grass", seam: null, speck: "grassSeam" };
        case "fallow":
            return { base: isPatch(x, y) ? "earthDark" : "earth", seam: null, speck: "earthSeam" };
    }
}

// Paints one tile as a pixel diamond whose rows are 2, 6, … 30, 30, … 2 px wide, so neighbours
// meet with no gap or overlap. (left, top) is the tile's top vertex. City plazas get seams along
// their upper edges so they read as paving; open land stays seamless.
function paintTile(ctx: CanvasRenderingContext2D, left: number, top: number, x: number, y: number): void
{
    const look = tileLook(x, y);
    const rows = tileHeight;
    for (let row = 0; row < rows; row++)
    {
        const half = row < rows / 2 ? 2 * row + 1 : 2 * (rows - row) - 1;
        ctx.fillStyle = color(look.base);
        ctx.fillRect(left - half, top + row, half * 2, 1);
        if (look.seam && row < rows / 2)
        {
            ctx.fillStyle = color(look.seam);
            ctx.fillRect(left - half, top + row, 2, 1);
            ctx.fillRect(left + half - 2, top + row, 2, 1);
        }
    }
    if (look.base === "street")
    {
        // A dash down the middle of the street, left out at crossings.
        if (x % 4 !== 0 || y % 4 !== 0)
        {
            ctx.fillStyle = color(look.speck);
            ctx.fillRect(left - 1, top + 7, 2, 1);
        }
        return;
    }
    if (hash(x, y, 2) < 0.3)
    {
        ctx.fillStyle = color(look.speck);
        const dx = Math.floor(hash(x, y, 3) * 12) - 6;
        const dy = Math.floor(hash(x, y, 4) * 6) + 5;
        ctx.fillRect(left + dx, top + dy, 2, 1);
    }
    if (look.speck === "earthSeam" && hash(x, y, 5) < 0.04)
    {
        // The odd rock on fallow land: a lit lump over its own shadow.
        const dx = Math.floor(hash(x, y, 6) * 10) - 5;
        ctx.fillStyle = color("rockShadow");
        ctx.fillRect(left + dx - 1, top + 9, 6, 1);
        ctx.fillStyle = color("rock");
        ctx.fillRect(left + dx, top + 7, 3, 2);
        ctx.fillRect(left + dx - 1, top + 8, 5, 1);
    }
}

function paintChunk(cx: number, cy: number): HTMLCanvasElement
{
    const surface = offscreen(chunkWidth, chunkHeight);
    const ctx = context2d(surface);
    for (let ty = 0; ty < chunkTiles; ty++)
    {
        for (let tx = 0; tx < chunkTiles; tx++)
        {
            const left = chunkWidth / 2 + ((tx - ty) * tileWidth) / 2;
            const top = ((tx + ty) * tileHeight) / 2;
            paintTile(ctx, left, top, cx * chunkTiles + tx, cy * chunkTiles + ty);
        }
    }
    return surface;
}

interface ChunkSpot {
    key: string;
    cx: number;
    cy: number;
    left: number;
    top: number;
}

// Every chunk whose bounding box reaches within `margin` pixels of the canvas.
function chunksNear(width: number, height: number, margin: number): ChunkSpot[]
{
    const corners = [
        screenToWorld(-margin, -margin),
        screenToWorld(width + margin, -margin),
        screenToWorld(-margin, height + margin),
        screenToWorld(width + margin, height + margin),
    ];
    const xs = corners.map(corner => corner.x);
    const ys = corners.map(corner => corner.y);
    const spots: ChunkSpot[] = [];
    for (let cy = Math.floor(Math.min(...ys) / chunkTiles); cy <= Math.floor(Math.max(...ys) / chunkTiles); cy++)
    {
        for (let cx = Math.floor(Math.min(...xs) / chunkTiles); cx <= Math.floor(Math.max(...xs) / chunkTiles); cx++)
        {
            const origin = worldToScreen(cx * chunkTiles, cy * chunkTiles);
            const left = origin.x - chunkWidth / 2;
            const top = origin.y;
            if (left > width + margin || left + chunkWidth < -margin) {continue;}
            if (top > height + margin || top + chunkHeight < -margin) {continue;}
            spots.push({ key: chunkKey(cx, cy), cx, cy, left, top });
        }
    }
    return spots;
}

/** Draws the ground under the camera, painting one chunk ahead and dropping far ones. */
export function drawGround(ctx: CanvasRenderingContext2D): void
{
    const { width, height } = ctx.canvas;
    for (const spot of chunksNear(width, height, 0))
    {
        let chunk = chunks.get(spot.key);
        if (!chunk)
        {
            chunk = paintChunk(spot.cx, spot.cy);
            chunks.set(spot.key, chunk);
        }
        ctx.drawImage(chunk, spot.left, spot.top);
    }
    const ahead = chunksNear(width, height, prepareMargin).find(spot => !chunks.has(spot.key));
    if (ahead) {chunks.set(ahead.key, paintChunk(ahead.cx, ahead.cy));}
    const keep = new Set(chunksNear(width, height, keepMargin).map(spot => spot.key));
    for (const key of chunks.keys())
    {
        if (!keep.has(key)) {chunks.delete(key);}
    }
}

/** How many ground chunks are cached right now. */
export function chunkCount(): number
{
    return chunks.size;
}
