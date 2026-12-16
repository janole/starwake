import { BoxGeometry, BufferAttribute, BufferGeometry, Color, InstancedMesh, Matrix4, MeshBasicMaterial, Quaternion, Vector3 } from "three";

import type { AirShadow } from "./air-shadows.ts";
import type { Hit, Target } from "./enemy-parts.ts";
import { closest, outside, screenOffset } from "./enemy-parts.ts";
import { trail } from "./explosions.ts";
import type { Velocity } from "./flight.ts";
import { topSpeed } from "./flight.ts";
import { pixelHeight, pixelWidth, screenOffsetToWorld, snapToView, toScene } from "./iso.ts";
import type { Role } from "./palette.ts";
import { color } from "./palette.ts";
import type { Ship } from "./ship.ts";
import { shipPoint } from "./ship.ts";
import { airAltitude } from "./world.ts";

// Homing rockets: Z launches a pair, one from each wing, out of a rack that holds a few. Each locks
// at launch onto the best enemy ahead (gunships and turrets before drones at a like distance),
// boosts straight for a moment, then steers at a limited turn rate, so some still miss. One whose
// target dies takes the nearest other; after a while it burns out. Rockets steer in screen space
// (game pixels) and live in world tiles at the air layer; the simulation counts in 60 Hz steps.

/** Rockets each life starts with, and the most the rack holds. */
export const startRockets = 6;
export const maxRockets = 12;
const cap = 16;
// Steps between salvos, of the straight boost and of the whole flight.
const cooldownSteps = 24;
const boostSteps = 9;
const lifeSteps = 150;
// Screen pixels per second: at launch (on top of the ship's own speed forward), and at full burn.
const launchSpeed = 1.2 * topSpeed;
const fullSpeed = 2 * topSpeed;
const thrust = 3 * topSpeed;
// Radians per second the seeker turns, and each rocket's kick off the heading at launch.
const turnRate = 7.5;
const splay = 0.3;
// The lock cone either side of the nose, and how much nearer a bigger prize counts.
const cone = (70 * Math.PI) / 180;
const worth: Record<Target["kind"], number> = { drone: 1, bug: 1, turret: 1.5, gunship: 1.5, carrier: 2, serpent: 2, crawler: 2, whale: 2 };
// A target moves less than this (tiles) between steps, so the nearest one this close to where it was is the same one.
const track = 0.4;
// Hit points a direct hit takes, and a burst takes off every other enemy this near (tiles).
const direct = 5;
/** A rocket's hit points off what it strikes, and its speed at full burn in screen pixels a second, for the field guide. */
export const rocketStats = { damage: direct, speed: fullSpeed } as const;
const splash = 2;
const splashReach = 1.1;
// The rack flashes this many steps when Z finds it empty; a trail puff every so many steps.
const alarmSteps = 30;
const puffEvery = 2;
// The pods sit under the wings, inside the guns, in ship units (forward, right).
const pod = { forward: 0, right: 0.28 };
// Rocket size in game pixels: a red nose, a pale body and a hot exhaust behind.
const nose = 2;
const body = 6;
const exhaust = 2;
const thickness = 3;
// The blob under a rocket, in tiles.
const shadowRadius = 0.08;

interface Rocket {
    x: number;
    y: number;
    px: number;
    py: number;
    /** Heading on screen, radians clockwise from screen-right, and screen pixels per second. */
    heading: number;
    speed: number;
    age: number;
    /** Where its target was last step, or null with none. */
    tx: number | null;
    ty: number | null;
}

const rockets: Rocket[] = [];
let ammo = startRockets;
let cooldown = 0;
let alarm = 0;

// Boxes along +X from the origin, nose first; vertex colours carry the tones.
function rocketGeometry(): BufferGeometry
{
    const parts: [number, number, Role][] = [[nose, body + nose / 2, "rocketNose"], [body, body / 2, "rocketBody"], [exhaust, -exhaust / 2, "rocketExhaust"]];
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

const rocketMesh = new InstancedMesh(rocketGeometry(), new MeshBasicMaterial({ vertexColors: true }), cap);
rocketMesh.count = 0;
// Instances move every frame; a bounding sphere cached from old ones would cull new ones.
rocketMesh.frustumCulled = false;

/** The mesh that draws the rockets; add it to the scene once. */
export const rocketMeshes = [rocketMesh];

// How far a target is off a screen heading, in radians.
function offHeading(fromX: number, fromY: number, heading: number, target: Target): number
{
    const to = screenOffset(fromX, fromY, target.x, target.y);
    const off = Math.atan2(to.y, to.x) - heading;
    return Math.abs(Math.atan2(Math.sin(off), Math.cos(off)));
}

// The targets in view, best first: nearest, a bigger prize counting nearer. With a heading, those
// inside its cone come first; the rest of the view only when the cone is empty.
function ranked(x: number, y: number, targets: readonly Target[], heading: number | null): Target[]
{
    const score = (target: Target): number => Math.hypot(target.x - x, target.y - y) / worth[target.kind];
    const inView = targets.filter(target => outside(target.x, target.y, airAltitude) <= 0).sort((a, b) => score(a) - score(b));
    if (heading === null) {return inView;}
    const ahead = inView.filter(target => offHeading(x, y, heading, target) <= cone);
    return ahead.length > 0 ? ahead : inView;
}

/** What a press of Z did: launched a pair, found the rack empty, or waited on the cooldown. */
export type Salvo = "fired" | "empty" | "wait";

/** Launches a pair from the wings, each locked onto one of the best targets, once the cooldown is up and while the rack holds any. */
export function fireRockets(ship: Ship, velocity: Velocity, targets: readonly Target[]): Salvo
{
    if (cooldown > 0) {return "wait";}
    if (ammo === 0)
    {
        alarm = alarmSteps;
        return "empty";
    }
    // The last rocket of an odd count goes alone, from the left wing.
    const sides = ammo >= 2 ? [-1, 1] as const : [-1] as const;
    ammo -= sides.length;
    cooldown = cooldownSteps;
    // The heading's screen direction: its y is squashed 2:1, as the ship's facing unsquashes it.
    const heading = Math.atan2(Math.sin(ship.angle) / 2, Math.cos(ship.angle));
    const forward = Math.max(0, velocity.x * Math.cos(heading) + velocity.y * Math.sin(heading));
    const [first, second] = ranked(ship.x, ship.y, targets, heading);
    for (const side of sides)
    {
        if (rockets.length >= cap) {rockets.shift();}
        const start = shipPoint(ship, pod.forward, side * pod.right);
        // The left rocket takes the best target, the right one the next best when there is one.
        const target = side === 1 ? second ?? first : first;
        rockets.push({ x: start.x, y: start.y, px: start.x, py: start.y, heading: heading + side * splay, speed: launchSpeed + forward, age: 0, tx: target?.x ?? null, ty: target?.y ?? null });
    }
    return "fired";
}

// The rocket's target this step: the one nearest where its target was, or if that is gone, the best one in view.
function seek(rocket: Rocket, targets: readonly Target[]): Target | null
{
    if (rocket.tx === null || rocket.ty === null) {return null;}
    const { tx, ty } = rocket;
    let same: Target | null = null;
    let nearest = track;
    for (const target of targets)
    {
        const distance = Math.hypot(target.x - tx, target.y - ty);
        if (distance < nearest)
        {
            same = target;
            nearest = distance;
        }
    }
    return same ?? ranked(rocket.x, rocket.y, targets, null)[0] ?? null;
}

// Turns the rocket towards its target, as far as its turn rate allows, and burns on to full speed.
function steer(rocket: Rocket, targets: readonly Target[], dt: number): void
{
    const target = seek(rocket, targets);
    rocket.tx = target?.x ?? null;
    rocket.ty = target?.y ?? null;
    if (target)
    {
        const to = screenOffset(rocket.x, rocket.y, target.x, target.y);
        const off = Math.atan2(to.y, to.x) - rocket.heading;
        const wrapped = Math.atan2(Math.sin(off), Math.cos(off));
        rocket.heading += Math.sign(wrapped) * Math.min(Math.abs(wrapped), turnRate * dt);
    }
    rocket.speed = Math.min(fullSpeed, rocket.speed + thrust * dt);
}

// The first target the rocket's path this step crosses, and how far along (tiles).
function struckBy(rocket: Rocket, targets: readonly Target[]): { target: Target; along: number } | null
{
    let found: { target: Target; along: number } | null = null;
    for (const target of targets)
    {
        const { along, distance } = closest(rocket.px, rocket.py, rocket.x, rocket.y, target.x, target.y);
        if (distance <= target.radius && (!found || along < found.along)) {found = { target, along };}
    }
    return found;
}

// Hurts the enemy hit hard and every other one in reach a little; reports what each hit did.
function burst(x: number, y: number, struck: Target, targets: readonly Target[], ux: number, uy: number): Hit[]
{
    const near = targets.filter(target => target !== struck && Math.hypot(target.x - x, target.y - y) <= splashReach);
    const hits = [struck.hurt(direct, ux, uy)];
    for (const target of near)
    {
        const distance = Math.hypot(target.x - x, target.y - y) || 1;
        hits.push(target.hurt(splash, (target.x - x) / distance, (target.y - y) / distance));
    }
    return hits;
}

/**
 * Moves the rockets one step: each seeks and steers, trails smoke and bursts on the first enemy its
 * path crosses (`detonate` gets the burst point and the hits), or burns out (`burnOut`). `targets`
 * is asked afresh for each rocket, so one burst never hurts an enemy another already killed.
 */
export function updateRockets(dt: number, targets: () => Target[], detonate: (x: number, y: number, hits: Hit[]) => void, burnOut: (x: number, y: number) => void): void
{
    cooldown = Math.max(0, cooldown - 1);
    alarm = Math.max(0, alarm - 1);
    for (let i = rockets.length - 1; i >= 0; i--)
    {
        const rocket = rockets[i];
        if (!rocket) {continue;}
        const live = targets();
        rocket.px = rocket.x;
        rocket.py = rocket.y;
        rocket.age++;
        if (rocket.age > boostSteps) {steer(rocket, live, dt);}
        const move = screenOffsetToWorld(Math.cos(rocket.heading) * rocket.speed * dt, Math.sin(rocket.heading) * rocket.speed * dt);
        rocket.x += move.x;
        rocket.y += move.y;
        if (rocket.age % puffEvery === 0) {trail(rocket.px, rocket.py, airAltitude);}
        const struck = struckBy(rocket, live);
        if (struck)
        {
            rockets.splice(i, 1);
            const length = Math.hypot(move.x, move.y) || 1;
            const [ux, uy] = [move.x / length, move.y / length];
            const [bx, by] = [rocket.px + ux * struck.along, rocket.py + uy * struck.along];
            detonate(bx, by, burst(bx, by, struck.target, live, ux, uy));
        }
        else if (rocket.age >= lifeSteps)
        {
            rockets.splice(i, 1);
            burnOut(rocket.x, rocket.y);
        }
    }
}

/** Adds up to `count` rockets to the rack, never past full, and returns how many went in. */
export function stockRockets(count: number): number
{
    const added = Math.min(count, maxRockets - ammo);
    ammo += added;
    return added;
}

/** Fills the rack back to what a life starts with. */
export function refillRockets(): void
{
    ammo = startRockets;
    cooldown = 0;
    alarm = 0;
}

/** Removes every rocket in flight, as on a cut to a stage or the title. */
export function clearRockets(): void
{
    rockets.length = 0;
}

/** Rockets left in the rack. */
export function rocketAmmo(): number
{
    return ammo;
}

/** Rockets in flight. */
export function rocketCount(): number
{
    return rockets.length;
}

/** Whether the rack is flashing after Z found it empty. */
export function rackAlarm(): boolean
{
    return alarm > 0;
}

/** The rockets for a saved scene: those in flight, the rack and its cooldown and alarm. */
export interface SavedRockets {
    rockets: Rocket[];
    ammo: number;
    cooldown: number;
    alarm: number;
}

/** A copy of the rockets' state, for a saved scene. */
export function saveRockets(): SavedRockets
{
    return structuredClone({ rockets, ammo, cooldown, alarm });
}

/** Puts the rockets back as a saved scene had them; a scene from before rockets has a fresh rack. */
export function restoreRockets(saved: SavedRockets | undefined): void
{
    rockets.splice(0, rockets.length, ...structuredClone(saved?.rockets ?? []));
    ({ ammo, cooldown, alarm } = saved ?? { ammo: startRockets, cooldown: 0, alarm: 0 });
}

const matrix = new Matrix4();
const position = new Vector3();
const rotation = new Quaternion();
const up = new Vector3(0, 1, 0);
const one = new Vector3(1, 1, 1);

/** Poses the rockets `blend` of the way through the last step, each pointing along its heading, and adds a blob shadow for each. */
export function drawRockets(blend: number, shadows: AirShadow[]): void
{
    rockets.forEach((rocket, i) =>
    {
        const x = rocket.px + (rocket.x - rocket.px) * blend;
        const y = rocket.py + (rocket.y - rocket.py) * blend;
        shadows.push({ x, y, radius: shadowRadius, key: rocket });
        snapToView(toScene(x, y, airAltitude, position));
        const along = screenOffsetToWorld(Math.cos(rocket.heading), Math.sin(rocket.heading));
        // Scene X is tile x and scene Z tile y; turning about Y by θ points X at (cos θ, -sin θ).
        rotation.setFromAxisAngle(up, Math.atan2(-along.y, along.x));
        rocketMesh.setMatrixAt(i, matrix.compose(position, rotation, one));
    });
    rocketMesh.count = rockets.length;
    rocketMesh.instanceMatrix.needsUpdate = true;
}
