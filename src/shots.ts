import { BoxGeometry, BufferAttribute, BufferGeometry, Color, IcosahedronGeometry, InstancedMesh, Matrix4, Mesh, MeshBasicMaterial, Quaternion, Vector3 } from "three";

import { atan2, cos, hypot, sin } from "./exact.ts";
import type { Velocity } from "./flight.ts";
import { topSpeed } from "./flight.ts";
import { landscapeViewWidth, pixelHeight, pixelWidth, screenOffsetToWorld, snapToView, toScene, viewHeight, viewWidth, worldToScreen } from "./iso.ts";
import type { Role } from "./palette.ts";
import { color } from "./palette.ts";
import type { Ship } from "./ship.ts";
import { hover, shipPoint } from "./ship.ts";

// The player's guns: twin bolts from the wing tips, alternating sides, along the ship's heading.
// The simulation counts in 60 Hz steps; one instanced mesh draws every bolt.

const cap = 128;
// Screen pixels per second along the heading, on top of the ship's own velocity.
const speed = 3 * topSpeed;
// A bolt lives as long as it takes to cross 1.2 landscape view widths.
const lifeSteps = Math.round((1.2 * landscapeViewWidth) / speed * 60);
// 10 shots a second per side, alternating: one every 3 steps.
const fireEvery = 3;
const flashSteps = 2;
// Bolts this far outside the view, in game pixels, are gone.
const offView = 48;
// The guns sit on the wings' leading edge where the tip trim starts, in ship units (forward, right).
const gun = { forward: -0.2, right: 0.4 };
// Bolt size in game pixels: a darker tail at the gun and a bright head ahead of it, so a bolt
// never reaches back behind the wing.
const head = 7;
const tail = 6;
const thickness = 2;

interface Bolt {
    x: number;
    y: number;
    z: number;
    /** Where the bolt was before the last step. */
    px: number;
    py: number;
    /** Tiles per second. */
    vx: number;
    vy: number;
    age: number;
}

const bolts: Bolt[] = [];
let cooldown = 0;
// The side the next bolt leaves from: 1 right, -1 left.
let side: 1 | -1 = 1;
// Steps of muzzle flash left on the right and left gun.
const flashes = { [1]: 0, [-1]: 0 };
// The guns heat up over 4 s of continuous fire and cool down over 2.5 s; 0 is cold, 1 white-hot.
const heatUp = 1 / 4;
const coolDown = 1 / 2.5;
// Up to this much heat (2 s of fire) the guns aim true, so short bursts stay sharp.
const sharpUpTo = 0.5;
let heat = 0;

// Two boxes along +X from the origin, the tail one palette step darker; vertex colours carry the two tones.
function boltGeometry(): BufferGeometry
{
    const parts: [number, number, Role][] = [[head, tail + head / 2, "shotPlayer"], [tail, tail / 2, "shotPlayerTail"]];
    const positions: number[] = [];
    const colors: number[] = [];
    for (const [length, offset, role] of parts)
    {
        const box = new BoxGeometry(length * pixelWidth, thickness * pixelHeight, thickness * pixelWidth).toNonIndexed();
        box.translate(offset * pixelWidth, 0, 0);
        const array = box.getAttribute("position").array;
        positions.push(...array);
        const tone = new Color(color(role));
        for (let i = 0; i < array.length / 3; i++) {colors.push(tone.r, tone.g, tone.b);}
        box.dispose();
    }
    const geometry = new BufferGeometry();
    geometry.setAttribute("position", new BufferAttribute(new Float32Array(positions), 3));
    geometry.setAttribute("color", new BufferAttribute(new Float32Array(colors), 3));
    return geometry;
}

const boltMesh = new InstancedMesh(boltGeometry(), new MeshBasicMaterial({ vertexColors: true }), cap);
boltMesh.count = 0;
// Instances move every frame; a bounding sphere cached from old ones would cull new ones.
boltMesh.frustumCulled = false;

const flashGeometry = new IcosahedronGeometry(2.5 * pixelWidth, 0);
const flashMaterial = new MeshBasicMaterial({ color: color("muzzleFlash") });
const flashMeshes = { [1]: new Mesh(flashGeometry, flashMaterial), [-1]: new Mesh(flashGeometry, flashMaterial) };

/** The meshes that draw the shots; add them to the scene once. */
export const shotMeshes = [boltMesh, flashMeshes[1], flashMeshes[-1]];

/** A bolt's speed over the view the ship rides, in screen pixels per second, fired along a unit direction on screen: only the ship's speed that way counts, so sliding doesn't bend the shot. */
export function boltPace(velocity: Velocity, x: number, y: number): number
{
    return speed + Math.max(0, velocity.x * x + velocity.y * y);
}

function launch(ship: Ship, velocity: Velocity, dt: number, carry: Velocity | null): void
{
    if (bolts.length >= cap) {bolts.shift();}
    const start = shipPoint(ship, gun.forward, side * gun.right);
    // The heading's screen direction: its y is squashed 2:1, as the ship's facing unsquashes it.
    const hx = cos(ship.angle);
    const hy = sin(ship.angle) / 2;
    const h = hypot(hx, hy);
    const own = screenOffsetToWorld(velocity.x + (carry?.x ?? 0), velocity.y + (carry?.y ?? 0));
    const pace = carry ? boltPace(velocity, hx / h, hy / h) : speed;
    const base = carry ?? velocity;
    const v = screenOffsetToWorld(base.x + (hx / h) * pace, base.y + (hy / h) * pace);
    // Before this step the gun was a step of the ship's own motion back.
    bolts.push({ ...start, px: start.x - own.x * dt, py: start.y - own.y * dt, vx: v.x, vy: v.y, age: 0 });
    flashes[side] = flashSteps;
    side = side === 1 ? -1 : 1;
}

/** Moves the bolts one step, drops spent ones and fires the next bolt while `firing` is held; true if it fired. `carry` is the velocity of the view the ship rides, if it does. */
export function updateShots(ship: Ship, velocity: Velocity, firing: boolean, dt: number, carry: Velocity | null = null): boolean
{
    for (let i = bolts.length - 1; i >= 0; i--)
    {
        const bolt = bolts[i];
        if (!bolt) {continue;}
        bolt.px = bolt.x;
        bolt.py = bolt.y;
        bolt.x += bolt.vx * dt;
        bolt.y += bolt.vy * dt;
        const screen = worldToScreen(bolt.x, bolt.y, bolt.z);
        const outside = screen.x < -offView || screen.x > viewWidth + offView || screen.y < -offView || screen.y > viewHeight + offView;
        if (++bolt.age >= lifeSteps || outside) {bolts.splice(i, 1);}
    }
    flashes[1] = Math.max(0, flashes[1] - 1);
    flashes[-1] = Math.max(0, flashes[-1] - 1);
    cooldown = Math.max(0, cooldown - 1);
    heat = Math.min(1, Math.max(0, heat + (firing ? heatUp : -coolDown) * dt));
    if (firing && cooldown === 0)
    {
        launch(ship, velocity, dt, carry);
        cooldown = fireEvery;
        return true;
    }
    return false;
}

/** Removes every bolt whose path this step, from (x0, y0) to (x1, y1) in tiles, `hits` something. */
export function strikeBolts(hits: (x0: number, y0: number, x1: number, y1: number) => boolean): void
{
    for (let i = bolts.length - 1; i >= 0; i--)
    {
        const bolt = bolts[i];
        if (bolt && hits(bolt.px, bolt.py, bolt.x, bolt.y)) {bolts.splice(i, 1);}
    }
}

/** How hot the guns are from sustained fire: 0 cold, 1 white-hot. */
export function gunHeat(): number
{
    return heat;
}

/** How far the heat spoils the tracking nose's aim: 0 up to half heat, rising to 1 white-hot. */
export function aimSpoilt(): number
{
    return Math.max(0, (heat - sharpUpTo) / (1 - sharpUpTo));
}

/** The guns for a saved scene: bolts in flight, the cooldown, the next side, the muzzle flashes and the heat. */
export interface SavedShots {
    bolts: Bolt[];
    cooldown: number;
    side: 1 | -1;
    flashes: { right: number; left: number };
    heat: number;
}

/** A retry can leave a paused fight with bolts still in the air. */
export function clearShots(): void
{
    bolts.length = 0;
    cooldown = heat = flashes[1] = flashes[-1] = 0;
    side = 1;
}

/** A copy of the guns' state, for a saved scene. */
export function saveShots(): SavedShots
{
    return structuredClone({ bolts, cooldown, side, flashes: { right: flashes[1], left: flashes[-1] }, heat });
}

/** Puts the guns back as a saved scene had them. */
export function restoreShots(saved: SavedShots): void
{
    bolts.splice(0, bolts.length, ...structuredClone(saved.bolts));
    ({ cooldown, side, heat } = saved);
    flashes[1] = saved.flashes.right;
    flashes[-1] = saved.flashes.left;
}

/** How many player bolts are in flight. */
export function shotCount(): number
{
    return bolts.length;
}

const matrix = new Matrix4();
const position = new Vector3();
const rotation = new Quaternion();
const up = new Vector3(0, 1, 0);
const one = new Vector3(1, 1, 1);

/** Poses the bolts `blend` of the way through the last step and the muzzle flashes on the (blended) ship. */
export function drawShots(ship: Ship, blend: number, time: number): void
{
    bolts.forEach((bolt, i) =>
    {
        snapToView(toScene(bolt.px + (bolt.x - bolt.px) * blend, bolt.py + (bolt.y - bolt.py) * blend, bolt.z, position));
        // Scene X is tile x and scene Z tile y; turning about Y by θ points X at (cos θ, -sin θ).
        rotation.setFromAxisAngle(up, atan2(-bolt.vy, bolt.vx));
        boltMesh.setMatrixAt(i, matrix.compose(position, rotation, one));
    });
    boltMesh.count = bolts.length;
    boltMesh.instanceMatrix.needsUpdate = true;
    for (const gunSide of [1, -1] as const)
    {
        const mesh = flashMeshes[gunSide];
        mesh.visible = flashes[gunSide] > 0;
        if (!mesh.visible) {continue;}
        const at = shipPoint(ship, gun.forward, gunSide * gun.right);
        snapToView(toScene(at.x, at.y, at.z + hover(time), mesh.position));
        mesh.scale.setScalar(flashes[gunSide] / flashSteps);
    }
}
