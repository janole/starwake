import type { Object3D } from "three";

import { reflections } from "./canal.ts";
import { kitMeshes } from "./kit.ts";
import { addSmoke } from "./smoke.ts";
import type { StructurePart } from "./structures.ts";
import { structureAt } from "./structures.ts";

// A chunk's structures, built from the shared kit: the chunk owns its instance data and nothing else.

/** The instanced meshes of one chunk's structures, and how to free what belongs to the chunk alone. */
export interface ChunkProps {
    meshes: Object3D[];
    dispose(): void;
}

/** Builds the structures on the square of tiles starting at (x0, y0). */
export function buildProps(x0: number, y0: number, tiles: number): ChunkProps
{
    const parts: StructurePart[] = [];
    for (let y = y0; y < y0 + tiles; y++)
    {
        for (let x = x0; x < x0 + tiles; x++)
        {
            const structure = structureAt(x, y);
            if (structure) {parts.push(...structure.parts);}
        }
    }
    const meshes = kitMeshes(parts);
    const clearSmoke = addSmoke(parts);
    const mirror = reflections(parts);
    if (mirror) {meshes.push(mirror);}
    return {
        meshes,
        dispose: () =>
        {
            for (const mesh of meshes) {mesh.dispose();}
            clearSmoke();
        },
    };
}
