import type { MeshToonMaterial } from "three";
import { BackSide, BufferGeometry, Color, Float32BufferAttribute, InstancedMesh, MeshBasicMaterial, Vector2, Vector3 } from "three";

import { merge } from "./enemy-parts.ts";
import { frameHeight, frameWidth, margin } from "./iso.ts";
import type { Role } from "./palette.ts";
import { color } from "./palette.ts";
import { toon } from "./toon.ts";

// Big air things built from many small shapes (the carrier, the gunships): shapes baked into one
// vertex-coloured geometry per part, so a part draws in one call, and a dark contour one texel
// wide round their big shapes, as the ship has.

/** Shapes in palette colours, baked into one geometry so a part draws in one call. */
export function painted(parts: readonly (readonly [Role, readonly BufferGeometry[]])[]): BufferGeometry
{
    return merge(parts.flatMap(([role, shapes]) =>
    {
        const tint = new Color(color(role));
        return shapes.map(shape =>
        {
            const flat = shape.index ? shape.toNonIndexed() : shape.clone();
            const count = flat.getAttribute("position").count;
            flat.setAttribute("color", new Float32BufferAttribute(Array.from({ length: count }, () => [tint.r, tint.g, tint.b]).flat(), 3));
            return flat;
        });
    }));
}

/** A toon material that takes its colours from the geometry. */
export function paintedToon(): MeshToonMaterial
{
    const material = toon({ color: "airOutline" });
    material.color.setScalar(1);
    material.vertexColors = true;
    return material;
}

// The contour: the shapes' back faces again, pushed out in screen space along normals smoothed
// over shared corners (so box edges close up), one texel of the frame.
const rimTexel = { value: new Vector2() };
const rimMaterial = new MeshBasicMaterial({ color: color("airOutline"), side: BackSide });
rimMaterial.onBeforeCompile = shader =>
{
    shader.uniforms.rimTexel = rimTexel;
    shader.vertexShader = "uniform vec2 rimTexel;\nattribute vec3 rimNormal;\n" + shader.vertexShader.replace(
        "#include <project_vertex>",
        `#include <project_vertex>
        vec3 rimLocal = rimNormal;
        #ifdef USE_INSTANCING
        rimLocal = transpose(inverse(mat3(instanceMatrix))) * rimLocal;
        #endif
        vec2 rimAway = (normalMatrix * rimLocal).xy;
        gl_Position.xy += normalize(rimAway + vec2(1e-6)) * rimTexel * gl_Position.w;`,
    );
};

/** Sizes the contour to the frame now; called by each drawing that has one, before it draws. */
export function aimRims(): void
{
    rimTexel.value.set(2 / (frameWidth + 2 * margin), 2 / (frameHeight + 2 * margin));
}

/** The contour for an instanced part: `shapes` merged, normals summed per corner; it shares the part's instance matrices, so posing the part poses it. */
export function rimmed(part: InstancedMesh | undefined, shapes: readonly BufferGeometry[]): InstancedMesh
{
    const flat = merge(shapes.map(shape => shape.index ? shape.toNonIndexed() : shape.clone()));
    const position = flat.getAttribute("position");
    const normal = flat.getAttribute("normal");
    const key = (i: number): string => [position.getX(i), position.getY(i), position.getZ(i)].map(value => value.toFixed(2)).join();
    const sums = new Map<string, Vector3>();
    for (let i = 0; i < position.count; i++)
    {
        const sum = sums.get(key(i)) ?? new Vector3();
        sums.set(key(i), sum.add(new Vector3().fromBufferAttribute(normal, i)));
    }
    const away = Array.from({ length: position.count }, (_, i) => (sums.get(key(i)) ?? new Vector3()).clone().normalize().toArray()).flat();
    const geometry = new BufferGeometry();
    geometry.setAttribute("position", position);
    geometry.setAttribute("normal", normal);
    geometry.setAttribute("rimNormal", new Float32BufferAttribute(away, 3));
    const count = part?.instanceMatrix.count ?? 1;
    const mesh = new InstancedMesh(geometry, rimMaterial, count);
    if (part) {mesh.instanceMatrix = part.instanceMatrix;}
    mesh.count = 0;
    mesh.frustumCulled = false;
    return mesh;
}
