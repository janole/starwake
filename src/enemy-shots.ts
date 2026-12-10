import { Color, IcosahedronGeometry, InstancedMesh, Matrix4, MeshBasicMaterial, Quaternion, Vector3 } from "three";

import type { AirSpot } from "./clouds.ts";
import { pixelWidth, sceneCamera, screenOffsetToWorld, snapToView, toScene, viewHeight, viewWidth, worldToScreen } from "./iso.ts";
import { color } from "./palette.ts";

// The enemies' fire (drones, gunships and turrets): slow round orbs, violet with a white-hot core, pulsing, aimed at where the
// ship was when they left. Shaped and coloured unlike the player's bolts so a threat reads at a
// glance. They fly in the air layer; one instanced mesh draws the glows and one the cores.

const cap = 128;
// Screen pixels per second: slow enough to see coming and slip past.
const speed = 95;
// An orb that hits nothing fades out after this long, or once this far outside the view, in game pixels.
const lifeSeconds = 6;
const offView = 24;
// The orb's hit circle in the ground plane, in tiles, and its drawn size in game pixels.
const hitRadius = 0.12;
const glowSize = 4;
const coreSize = 2;
// The orb's size in tiles, for the clouds to open round.
const spotRadius = 0.1;
// The glow swells and brightens on and off, this many times a second.
const pulseRate = 7;

interface Orb {
    x: number;
    y: number;
    z: number;
    px: number;
    py: number;
    /** Tiles per second. */
    vx: number;
    vy: number;
    age: number;
}

const orbs: Orb[] = [];

const glowMesh = new InstancedMesh(new IcosahedronGeometry(glowSize * pixelWidth, 1), new MeshBasicMaterial(), cap);
const coreMesh = new InstancedMesh(new IcosahedronGeometry(coreSize * pixelWidth, 0), new MeshBasicMaterial({ color: color("shotEnemyCore") }), cap);
const pulse = [new Color(color("shotEnemy")), new Color(color("shotEnemyPulse"))] as const;
for (const mesh of [glowMesh, coreMesh])
{
    mesh.count = 0;
    // Instances move every frame; a bounding sphere cached from old ones would cull new ones.
    mesh.frustumCulled = false;
}
// Creates the per-instance colour buffer once, at boot.
for (let i = 0; i < cap; i++) {glowMesh.setColorAt(i, pulse[0]);}

/** The meshes that draw the enemy fire; add them to the scene once. */
export const enemyShotMeshes = [glowMesh, coreMesh];

/**
 * Fires an orb from a point at the height `z` towards a target on the ground plane, turned `turn`
 * radians on screen and at `pace` screen pixels a second; the oldest makes room at the cap.
 */
export function fireAt(x: number, y: number, z: number, targetX: number, targetY: number, turn = 0, pace = speed): void
{
    if (orbs.length >= cap) {orbs.shift();}
    const from = worldToScreen(x, y);
    const to = worldToScreen(targetX, targetY);
    const angle = Math.atan2(to.y - from.y, to.x - from.x) + turn;
    const v = screenOffsetToWorld(Math.cos(angle) * pace, Math.sin(angle) * pace);
    orbs.push({ x, y, z, px: x, py: y, vx: v.x, vy: v.y, age: 0 });
}

/** Moves the orbs one step and drops spent ones. */
export function updateEnemyShots(dt: number): void
{
    for (let i = orbs.length - 1; i >= 0; i--)
    {
        const orb = orbs[i];
        if (!orb) {continue;}
        orb.px = orb.x;
        orb.py = orb.y;
        orb.x += orb.vx * dt;
        orb.y += orb.vy * dt;
        orb.age += dt;
        const screen = worldToScreen(orb.x, orb.y, orb.z);
        const outside = screen.x < -offView || screen.x > viewWidth + offView || screen.y < -offView || screen.y > viewHeight + offView;
        if (orb.age >= lifeSeconds || outside) {orbs.splice(i, 1);}
    }
}

/** Removes every orb whose path this step, from (x0, y0) to (x1, y1) in tiles, `stops` on something. */
export function stopEnemyShots(stops: (x0: number, y0: number, x1: number, y1: number) => boolean): void
{
    for (let i = orbs.length - 1; i >= 0; i--)
    {
        const orb = orbs[i];
        if (orb && stops(orb.px, orb.py, orb.x, orb.y)) {orbs.splice(i, 1);}
    }
}

/** Removes every orb within `radius` tiles (plus its own) of a point and says whether any was there. */
export function strikeTarget(x: number, y: number, radius: number): boolean
{
    let struck = false;
    for (let i = orbs.length - 1; i >= 0; i--)
    {
        const orb = orbs[i];
        if (orb && Math.hypot(orb.x - x, orb.y - y) <= radius + hitRadius)
        {
            orbs.splice(i, 1);
            struck = true;
        }
    }
    return struck;
}

/** A copy of the orbs in flight, for a saved scene. */
export function saveEnemyShots(): Orb[]
{
    return structuredClone(orbs);
}

/** Puts back the orbs a saved scene had in flight. */
export function restoreEnemyShots(saved: readonly Orb[]): void
{
    orbs.splice(0, orbs.length, ...structuredClone(saved));
}

/** Removes every orb in flight. */
export function clearEnemyShots(): void
{
    orbs.length = 0;
}

/** How many enemy orbs are in flight. */
export function enemyShotCount(): number
{
    return orbs.length;
}

const matrix = new Matrix4();
const position = new Vector3();
const scale = new Vector3();
const none = new Quaternion();
// The core sits inside the glow, pushed out of it towards the camera so it shows on top.
const coreLift = sceneCamera.getWorldDirection(new Vector3()).multiplyScalar(-glowSize * 1.4 * pixelWidth);

/** Poses the orbs `blend` of the way through the last step, each pulsing on its own age, and adds each one's spot for the clouds to open round. */
export function drawEnemyShots(blend: number, spots: AirSpot[]): void
{
    orbs.forEach((orb, i) =>
    {
        const [x, y] = [orb.px + (orb.x - orb.px) * blend, orb.py + (orb.y - orb.py) * blend];
        snapToView(toScene(x, y, orb.z, position));
        spots.push({ x, y, radius: spotRadius, key: orb });
        const swell = Math.floor(orb.age * pulseRate * 2) % 2 === 0 ? 0 : 1;
        glowMesh.setMatrixAt(i, matrix.compose(position, none, scale.setScalar(1 + swell * 0.3)));
        glowMesh.setColorAt(i, pulse[swell]);
        coreMesh.setMatrixAt(i, matrix.compose(position.add(coreLift), none, scale.setScalar(1)));
    });
    for (const mesh of enemyShotMeshes)
    {
        mesh.count = orbs.length;
        mesh.instanceMatrix.needsUpdate = true;
    }
    if (glowMesh.instanceColor) {glowMesh.instanceColor.needsUpdate = true;}
}
