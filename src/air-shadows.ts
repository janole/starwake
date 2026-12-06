import { CircleGeometry, InstancedMesh, Matrix4, MeshBasicMaterial, MultiplyBlending, Quaternion, Vector3 } from "three";

import { snapToView, toScene } from "./iso.ts";
import { color } from "./palette.ts";
import { standingHeight } from "./structures.ts";

// A small dark blob straight under each thing in the air, on the roof or ground below it. The
// moon's shadow falls far off at the air layer's height; this one says where the ship and the
// drones really are over the ground, which is what dodging needs.

/** Something in the air that casts a blob: where it is in tiles, the blob's radius in tiles, and what it is. */
export interface AirShadow {
    x: number;
    y: number;
    radius: number;
    key: object;
}

const cap = 48;
// Just above the surface, so the blob never fights the roof or ground for depth.
const lift = 0.3;

// Multiplied in like the scorch marks, writing no depth, so it darkens whatever lies under it.
const material = new MeshBasicMaterial({ color: color("airShadow"), transparent: true, premultipliedAlpha: true, blending: MultiplyBlending, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
const mesh = new InstancedMesh(new CircleGeometry(1, 10).rotateX(-Math.PI / 2), material, cap);
mesh.count = 0;
mesh.frustumCulled = false;

/** The mesh that draws the blobs; add it to the scene once. */
export const airShadowMesh = mesh;

const matrix = new Matrix4();
const position = new Vector3();
const scale = new Vector3();
const none = new Quaternion();

/** Draws one blob under each given air thing, up to the cap. */
export function drawAirShadows(shadows: readonly AirShadow[]): void
{
    const shown = shadows.slice(0, cap);
    shown.forEach((shadow, i) =>
    {
        snapToView(toScene(shadow.x, shadow.y, standingHeight(shadow.x, shadow.y) + lift, position));
        mesh.setMatrixAt(i, matrix.compose(position, none, scale.set(shadow.radius, 1, shadow.radius)));
    });
    mesh.count = shown.length;
    mesh.instanceMatrix.needsUpdate = true;
}
