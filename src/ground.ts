import { CanvasTexture, Group, Mesh, PlaneGeometry, SRGBColorSpace } from "three";

import { screenToWorld, tileHeight, tileWidth, viewHeight, viewWidth, worldToScreen } from "./iso.ts";
import type { Role } from "./palette.ts";
import { color } from "./palette.ts";
import { buildProps, tallest } from "./props.ts";
import { scene } from "./renderer.ts";
import { toon } from "./toon.ts";
import { biome, hash, isPatch, isStreet } from "./world.ts";

// The endless ground is built in 16 × 16-tile chunks around the camera and disposed behind it:
// one plane with a painted texture per chunk, plus its towers and trees as instanced meshes.

/** Tiles along each side of a ground chunk. */
export const chunkTiles = 16;
const texelsPerTile = 32;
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

// Paints one tile into the chunk texture at (left, top).
function paintTile(g: CanvasRenderingContext2D, left: number, top: number, x: number, y: number): void
{
    const size = texelsPerTile;
    const fill = (role: Role, dx: number, dy: number, width: number, height: number): void =>
    {
        g.fillStyle = color(role);
        g.fillRect(left + dx, top + dy, width, height);
    };
    const here = biome(x, y);
    if (here === "city" && isStreet(x, y))
    {
        fill("street", 0, 0, size, size);
        const alongX = y % 4 === 0;
        // A dashed line down the middle of the street, left out at crossings.
        if (alongX && x % 4 === 0) {return;}
        for (let d = 2; d < size; d += 16)
        {
            if (alongX) {fill("streetLine", d, size / 2 - 1, 8, 2);}
            else {fill("streetLine", size / 2 - 1, d, 2, 8);}
        }
        return;
    }
    if (here === "city")
    {
        fill("plaza", 0, 0, size, size);
        fill("plazaSeam", 0, 0, size, 1);
        fill("plazaSeam", 0, 0, 1, size);
        fill("plazaGrid", size / 2, 0, 1, size);
        fill("plazaGrid", 0, size / 2, size, 1);
        return;
    }
    const woods = here === "woods";
    const patch = isPatch(x, y);
    fill(woods ? (patch ? "grassDark" : "grass") : (patch ? "earthDark" : "earth"), 0, 0, size, size);
    for (let i = 0; i < 40; i++)
    {
        const light = hash(x * 64 + i, y, 9) < 0.5;
        const speck: Role = woods ? (light ? "grassSpeck" : "grassSpeckDark") : (light ? "earthSpeck" : "earthSpeckDark");
        fill(speck, Math.floor(hash(x, y * 64 + i, 10) * size), Math.floor(hash(x + i, y, 11) * size), 2, 2);
    }
}

function buildChunk(cx: number, cy: number): Chunk
{
    const surface = document.createElement("canvas");
    surface.width = chunkTiles * texelsPerTile;
    surface.height = chunkTiles * texelsPerTile;
    const g = surface.getContext("2d");
    if (!g) {throw new Error("Starwake requires Canvas 2D.");}
    for (let ty = 0; ty < chunkTiles; ty++)
    {
        for (let tx = 0; tx < chunkTiles; tx++)
        {
            paintTile(g, tx * texelsPerTile, ty * texelsPerTile, cx * chunkTiles + tx, cy * chunkTiles + ty);
        }
    }
    const texture = new CanvasTexture(surface);
    texture.colorSpace = SRGBColorSpace;
    texture.anisotropy = 8;
    const material = toon({ color: "untinted", map: texture });
    const ground = new Mesh(plane, material);
    ground.rotation.x = -Math.PI / 2;
    ground.position.set((cx + 0.5) * chunkTiles, 0, (cy + 0.5) * chunkTiles);
    ground.receiveShadow = true;
    const props = buildProps(cx * chunkTiles, cy * chunkTiles, chunkTiles);
    const group = new Group();
    group.add(ground, ...props.meshes);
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

/** How many ground chunks are built right now. */
export function chunkCount(): number
{
    return chunks.size;
}
