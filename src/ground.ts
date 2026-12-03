import { context2d, offscreen } from "./canvas.ts";
import { screenToWorld, tileHeight, tileWidth, worldToScreen } from "./iso.ts";
import type { Role } from "./palette.ts";
import { color } from "./palette.ts";
import { hash, tileKind } from "./world.ts";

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

// Paints one tile as a pixel diamond whose rows are 2, 6, … 30, 30, … 2 px wide, so neighbours
// meet with no gap or overlap. (left, top) is the tile's top vertex.
function paintTile(ctx: CanvasRenderingContext2D, left: number, top: number, x: number, y: number): void
{
    const base: Role = tileKind(x, y) === "field" ? "groundLit" : "groundShadow";
    const rows = tileHeight;
    for (let row = 0; row < rows; row++)
    {
        const half = row < rows / 2 ? 2 * row + 1 : 2 * (rows - row) - 1;
        ctx.fillStyle = color(base);
        ctx.fillRect(left - half, top + row, half * 2, 1);
        if (row < rows / 2)
        {
            ctx.fillStyle = color("gridLine");
            ctx.fillRect(left - half, top + row, 2, 1);
            ctx.fillRect(left + half - 2, top + row, 2, 1);
        }
    }
    if (hash(x, y, 2) < 0.3)
    {
        ctx.fillStyle = color("groundSpeck");
        const dx = Math.floor(hash(x, y, 3) * 12) - 6;
        const dy = Math.floor(hash(x, y, 4) * 6) + 5;
        ctx.fillRect(left + dx, top + dy, 2, 1);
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
