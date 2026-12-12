import type { MeshToonMaterial } from "three";
import { BackSide, BoxGeometry, BufferGeometry, Color, CylinderGeometry, Float32BufferAttribute, InstancedMesh, MeshBasicMaterial, Vector2, Vector3 } from "three";
import { ConvexGeometry } from "three/examples/jsm/geometries/ConvexGeometry.js";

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

// Shapes from the kit's primitives and convex hulls, coloured face by face (the whale, the serpent).

/** A shape as the drawing needs it: flat, without texture coordinates, its triangles turned to face away from `inside(centroid)`, with flat or smoothed normals. */
export function solid(geometry: BufferGeometry, inside: (centroid: Vector3) => Vector3, smooth = false): BufferGeometry
{
    const flat = geometry.index ? geometry.toNonIndexed() : geometry.clone();
    flat.deleteAttribute("uv");
    const position = flat.getAttribute("position");
    const [a, b, c, centroid, normal] = [new Vector3(), new Vector3(), new Vector3(), new Vector3(), new Vector3()];
    for (let i = 0; i < position.count; i += 3)
    {
        a.fromBufferAttribute(position, i);
        b.fromBufferAttribute(position, i + 1);
        c.fromBufferAttribute(position, i + 2);
        normal.subVectors(c, b).cross(new Vector3().subVectors(a, b));
        centroid.copy(a).add(b).add(c).divideScalar(3);
        if (normal.dot(centroid.clone().sub(inside(centroid))) >= 0) {continue;}
        position.setXYZ(i + 1, c.x, c.y, c.z);
        position.setXYZ(i + 2, b.x, b.y, b.z);
    }
    flat.computeVertexNormals();
    if (smooth) {smoothNormals(flat);}
    return flat;
}

/** Sets normals summed over the triangles that share a corner. */
export function smoothNormals(geometry: BufferGeometry): void
{
    const position = geometry.getAttribute("position");
    const normal = geometry.getAttribute("normal");
    const key = (i: number): string => [position.getX(i), position.getY(i), position.getZ(i)].map(value => value.toFixed(2)).join();
    const sums = new Map<string, Vector3>();
    for (let i = 0; i < position.count; i++)
    {
        const sum = sums.get(key(i)) ?? new Vector3();
        sums.set(key(i), sum.add(new Vector3().fromBufferAttribute(normal, i)));
    }
    for (let i = 0; i < position.count; i++)
    {
        const sum = (sums.get(key(i)) ?? new Vector3(0, 1, 0)).clone().normalize();
        normal.setXYZ(i, sum.x, sum.y, sum.z);
    }
}

/** A picker for a face's palette role from its centroid and normal. */
export type Pick = Role | ((centroid: Vector3, normal: Vector3) => Role);

// A solid shape coloured face by face.
function tint(shape: BufferGeometry, pick: Pick): BufferGeometry
{
    const painted = shape.clone();
    const position = painted.getAttribute("position");
    const normal = painted.getAttribute("normal");
    const colours: number[] = [];
    const [centroid, facing, corner] = [new Vector3(), new Vector3(), new Vector3()];
    for (let i = 0; i < position.count; i += 3)
    {
        centroid.set(0, 0, 0);
        facing.set(0, 0, 0);
        for (let k = i; k < i + 3; k++)
        {
            centroid.add(corner.fromBufferAttribute(position, k));
            facing.add(corner.fromBufferAttribute(normal, k));
        }
        const tone = new Color(color(typeof pick === "string" ? pick : pick(centroid.divideScalar(3), facing.normalize())));
        for (let k = 0; k < 3; k++) {colours.push(tone.r, tone.g, tone.b);}
    }
    painted.setAttribute("color", new Float32BufferAttribute(colours, 3));
    return painted;
}

/** Shapes coloured by role or picker, merged into one geometry so a part draws in one call. */
export const paint = (parts: readonly (readonly [Pick, readonly BufferGeometry[]])[]): BufferGeometry => merge(parts.flatMap(([pick, shapes]) => shapes.map(shape => tint(shape, pick))));

/** A convex solid round some points. */
export const hull = (points: readonly (readonly [number, number, number])[]): BufferGeometry =>
{
    const geometry = new ConvexGeometry(points.map(([x, y, z]) => new Vector3(x, y, z)));
    const centre = new Vector3();
    for (const [x, y, z] of points) {centre.add(new Vector3(x, y, z));}
    centre.divideScalar(points.length);
    return solid(geometry, () => centre);
};
/** A box of a size centred on a point. */
export const block = (x: number, y: number, z: number, at: readonly [number, number, number]): BufferGeometry =>
    solid(new BoxGeometry(x, y, z).translate(...at), () => new Vector3(...at));
/** A drum along x (or upright), `sides` faces round. */
export const drum = (radius: number, long: number, at: readonly [number, number, number], sides = 8, along = true): BufferGeometry =>
{
    const geometry = new CylinderGeometry(radius, radius, long, sides);
    if (along) {geometry.rotateZ(Math.PI / 2);}
    return solid(geometry.translate(...at), centroid => along ? new Vector3(centroid.x, at[1], at[2]) : new Vector3(at[0], centroid.y, at[2]));
};
/** A slab `width` (x) by `depth` (z) and `thick` high, centred on a point: its corners cut by `cut`, its top edges bevelled in by `inset`, and a ridge along z `crown` above its top. */
export function plate(width: number, thick: number, depth: number, at: readonly [number, number, number], cut = 0, crown = 0, inset = cut): BufferGeometry
{
    const [x, y, z] = at;
    const ring = (halfX: number, halfZ: number, cutBy: number, level: number): [number, number, number][] => [-1, 1].flatMap(sx => [-1, 1].flatMap(sz =>
        cutBy > 0
            ? [[x + sx * halfX, level, z + sz * (halfZ - cutBy)], [x + sx * (halfX - cutBy), level, z + sz * halfZ]] as [number, number, number][]
            : [[x + sx * halfX, level, z + sz * halfZ]] as [number, number, number][]));
    const top = y + thick / 2;
    const ridge: [number, number, number][] = crown > 0 ? [[x, top + crown, z - depth / 2 + cut + inset], [x, top + crown, z + depth / 2 - cut - inset]] : [];
    return hull([...ring(width / 2, depth / 2, cut, y - thick / 2), ...ring(width / 2 - inset, depth / 2 - inset, cut, top), ...ridge]);
}


/** Glowing parts: unlit, coloured per instance, up to `count`, none drawn until posed. */
export function glowing(geometry: BufferGeometry, count: number): InstancedMesh
{
    const mesh = new InstancedMesh(geometry, new MeshBasicMaterial(), count);
    mesh.count = 0;
    mesh.frustumCulled = false;
    for (let i = 0; i < count; i++) {mesh.setColorAt(i, new Color());}
    return mesh;
}
