import { CanvasTexture, Group, Mesh, PlaneGeometry, SRGBColorSpace } from "three";

import { placeWater, waterMaterial } from "./canal.ts";
import { shadeByClouds } from "./clouds.ts";
import { isCanalCut } from "./colony.ts";
import { paintTile, texelsPerTile } from "./ground-paint.ts";
import { screenToWorld, tileHeight, tileWidth, viewHeight, viewWidth, worldToScreen } from "./iso.ts";
import { buildProps } from "./props.ts";
import { scene } from "./renderer.ts";
import { tallest } from "./structures.ts";
import { toon } from "./toon.ts";
import { lotPitch } from "./world.ts";

// The endless ground is built in 16 × 16-tile chunks around the camera and disposed behind it:
// one plane with a painted texture per chunk, plus its towers and trees as instanced meshes.

/** Tiles along each side of a ground chunk. */
export const chunkTiles = 16;
// Whole lots per chunk, so nothing built on a lot crosses a chunk border.
if (chunkTiles % lotPitch !== 0) {throw new Error("Ground chunks must hold whole lots.");}
const chunkWidth = chunkTiles * tileWidth;
const chunkHeight = chunkTiles * tileHeight;
// Margins in game pixels round the view: chunks within `prepareMargin` are built ahead, one per
// frame; past `keepMargin` they are disposed. `seen` covers the frame's margin and the snap.
const seen = 8;
const prepareMargin = 128;
const keepMargin = 256;

interface Chunk {
    group: Group;
    dispose(): void;
}

const chunks = new Map<string, Chunk>();
const plane = new PlaneGeometry(chunkTiles, chunkTiles);

function buildChunk(cx: number, cy: number): Chunk
{
    const surface = document.createElement("canvas");
    surface.width = chunkTiles * texelsPerTile;
    surface.height = chunkTiles * texelsPerTile;
    const g = surface.getContext("2d");
    if (!g) {throw new Error("Starwake requires Canvas 2D.");}
    let cut = false;
    for (let ty = 0; ty < chunkTiles; ty++)
    {
        for (let tx = 0; tx < chunkTiles; tx++)
        {
            paintTile(g, tx * texelsPerTile, ty * texelsPerTile, cx * chunkTiles + tx, cy * chunkTiles + ty);
            cut ||= isCanalCut(cx * chunkTiles + tx, cy * chunkTiles + ty);
        }
    }
    const texture = new CanvasTexture(surface);
    texture.colorSpace = SRGBColorSpace;
    texture.anisotropy = 8;
    const material = toon({ color: "untinted", map: texture });
    material.onBeforeCompile = shadeByClouds;
    const ground = new Mesh(plane, material);
    ground.rotation.x = -Math.PI / 2;
    ground.position.set((cx + 0.5) * chunkTiles, 0, (cy + 0.5) * chunkTiles);
    ground.receiveShadow = true;
    const props = buildProps(cx * chunkTiles, cy * chunkTiles, chunkTiles);
    const group = new Group();
    group.add(ground, ...props.meshes);
    if (cut)
    {
        // The ground discards its cut texels; the canal's water plane shows through from below.
        material.alphaTest = 0.5;
        const water = new Mesh(plane, waterMaterial);
        water.rotation.x = -Math.PI / 2;
        water.position.set(ground.position.x, 0, ground.position.z);
        placeWater(water);
        group.add(water);
    }
    scene.add(group);
    return {
        group,
        dispose: () =>
        {
            scene.remove(group);
            texture.dispose();
            material.dispose();
            props.dispose();
        },
    };
}

interface ChunkSpot {
    key: string;
    cx: number;
    cy: number;
}

// Every chunk whose screen box, towers included, reaches within `margin` game pixels of the view.
function chunksNear(margin: number): ChunkSpot[]
{
    const corners = [
        screenToWorld(-margin, -margin),
        screenToWorld(viewWidth + margin, -margin),
        screenToWorld(-margin, viewHeight + margin + tallest),
        screenToWorld(viewWidth + margin, viewHeight + margin + tallest),
    ];
    const xs = corners.map(corner => corner.x);
    const ys = corners.map(corner => corner.y);
    const spots: ChunkSpot[] = [];
    for (let cy = Math.floor(Math.min(...ys) / chunkTiles); cy <= Math.floor(Math.max(...ys) / chunkTiles); cy++)
    {
        for (let cx = Math.floor(Math.min(...xs) / chunkTiles); cx <= Math.floor(Math.max(...xs) / chunkTiles); cx++)
        {
            // The chunk's top vertex; its diamond spans chunkWidth across and chunkHeight down.
            const origin = worldToScreen(cx * chunkTiles, cy * chunkTiles);
            const left = origin.x - chunkWidth / 2;
            if (left > viewWidth + margin || left + chunkWidth < -margin) {continue;}
            if (origin.y - tallest > viewHeight + margin || origin.y + chunkHeight < -margin) {continue;}
            spots.push({ key: String(cx) + "," + String(cy), cx, cy });
        }
    }
    return spots;
}

/** Builds the chunks in view and one ahead, and disposes the far ones. */
export function updateGround(): void
{
    for (const spot of chunksNear(seen))
    {
        if (!chunks.has(spot.key)) {chunks.set(spot.key, buildChunk(spot.cx, spot.cy));}
    }
    const ahead = chunksNear(prepareMargin).find(spot => !chunks.has(spot.key));
    if (ahead) {chunks.set(ahead.key, buildChunk(ahead.cx, ahead.cy));}
    const keep = new Set(chunksNear(keepMargin).map(spot => spot.key));
    for (const [key, chunk] of chunks)
    {
        if (keep.has(key)) {continue;}
        chunk.dispose();
        chunks.delete(key);
    }
}

/** Disposes every chunk, so the next frame builds the ground afresh, e.g. after an effect switch that changes it. */
export function rebuildGround(): void
{
    for (const chunk of chunks.values()) {chunk.dispose();}
    chunks.clear();
}

/** How many ground chunks are built right now. */
export function chunkCount(): number
{
    return chunks.size;
}
