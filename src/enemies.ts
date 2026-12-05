import type { BufferGeometry, Material } from "three";
import { BoxGeometry, IcosahedronGeometry, InstancedMesh, Matrix4, Quaternion, SphereGeometry, TorusGeometry, Vector3 } from "three";

import type { Velocity } from "./flight.ts";
import { topSpeed } from "./flight.ts";
import { pixelWidth, screenOffsetToWorld, screenToWorld, snapToView, toScene, viewHeight, viewWidth, worldToScreen } from "./iso.ts";
import { seeded } from "./random.ts";
import type { Ship } from "./ship.ts";
import { toon } from "./toon.ts";

// Enemies fly in the ship's air layer. For now there is one kind, the drone: it enters from
// outside the view, swings towards the ship with a limited turn rate and, after a while, gives up
// and flies on out. A seeded spawner sends drones in small groups from ahead of the ship's travel.
// One instanced mesh per drone part draws them all.

/** The kinds of enemy there are. */
export type EnemyKind = "drone";

/** Where an enemy appears: tile position, and heading in the ship's convention (0 screen-right, clockwise). */
export interface EnemyPose {
    x: number;
    y: number;
    angle?: number;
}

interface Drone {
    kind: EnemyKind;
    x: number;
    y: number;
    angle: number;
    /** -1 leans fully left, 1 fully right, as the ship's bank. */
    bank: number;
    /** Where the drone was before the last step. */
    px: number;
    py: number;
    pangle: number;
    pbank: number;
    /** Radians per second it can turn, and screen pixels per second it flies. */
    turnRate: number;
    speed: number;
    /** Seconds it chases before flying on out; it has left once its age passes this. */
    chase: number;
    age: number;
    phase: number;
}

const cap = 32;
const maxAlive = 12;
// Drones fly at the ship's altitude, bobbing a little, in game pixels.
const altitude = 28;
const bob = 1.5;
const speed = 0.6 * topSpeed;
// Turn rates around 1.7 rad/s give a turning circle of about 70 px: wide enough to circle and outfly.
const turnRate = 1.7;
const bankRoll = 0.4;
// Drones appear this far outside the view, in game pixels, so they never pop in at the edge; chasing
// ones are dropped once this far out, and ones flying away as soon as they're clear of it.
const enterMargin = 36;
const dropMargin = 220;
const leaveMargin = 40;
// The spawner's pace: a group of 3–5 every few seconds, members a short stagger apart, from
// within this many radians of the ship's travel direction.
const firstGroup = 1.5;
const groupEvery = [3.5, 6] as const;
const stagger = 0.3;
const spread = 0.9;
const formationGap = 20;

const random = seeded(301);
const between = (low: number, high: number): number => low + (high - low) * random();

const drones: Drone[] = [];
// Members of a group still to enter: when (seconds from now), from which screen direction, and
// how far along the formation line.
const pending: { due: number; dx: number; dy: number; offset: number }[] = [];
let spawning = true;
let nextGroup = firstGroup;

// The drone in scene units, nose along +X: a squat round hull, a glowing armour band, stubby wings
// and a red eye at the front. Each part is baked into its geometry so every part shares one matrix.
const radius = 7 * pixelWidth;
const hull = new IcosahedronGeometry(radius, 1).scale(1, 0.7, 1);
const band = new TorusGeometry(radius * 1.02, radius * 0.2, 4, 12).rotateX(Math.PI / 2);
const wings = new BoxGeometry(radius * 0.6, radius * 0.18, radius * 3.2).translate(-radius * 0.2, 0, 0);
const eye = new SphereGeometry(radius * 0.38, 8, 6).translate(radius * 0.82, radius * 0.12, 0);

function partMesh(geometry: BufferGeometry, material: Material): InstancedMesh
{
    const mesh = new InstancedMesh(geometry, material, cap);
    mesh.count = 0;
    mesh.castShadow = true;
    // Instances move every frame; a bounding sphere cached from old ones would cull new ones.
    mesh.frustumCulled = false;
    return mesh;
}

const parts = [
    partMesh(hull, toon({ color: "droneHull" })),
    partMesh(band, toon({ color: "droneTrim", emissive: "droneTrimGlow" })),
    partMesh(wings, toon({ color: "droneHullDark" })),
    partMesh(eye, toon({ color: "droneEye", emissive: "droneEye" })),
];

/** The meshes that draw the enemies; add them to the scene once. */
export const enemyMeshes = parts;

// The screen offset from one world point to another at the same height, in game pixels.
function screenOffset(fromX: number, fromY: number, toX: number, toY: number): { x: number; y: number }
{
    const from = worldToScreen(fromX, fromY);
    const to = worldToScreen(toX, toY);
    return { x: to.x - from.x, y: to.y - from.y };
}

// How far outside the view a point at drone height is, in game pixels; 0 or less is inside.
function outside(x: number, y: number): number
{
    const screen = worldToScreen(x, y, altitude);
    return Math.max(-screen.x, screen.x - viewWidth, -screen.y, screen.y - viewHeight);
}

/** Puts an enemy into the world at a pose; it chases the ship from there. Ignored at the cap. */
export function spawnEnemy(kind: EnemyKind, pose: EnemyPose): void
{
    if (drones.length >= cap) {return;}
    const angle = pose.angle ?? 0;
    drones.push({
        kind,
        x: pose.x, y: pose.y, angle, bank: 0,
        px: pose.x, py: pose.y, pangle: angle, pbank: 0,
        turnRate: turnRate * between(0.85, 1.2),
        speed: speed * between(0.92, 1.06),
        chase: between(9, 13),
        age: 0,
        phase: random() * Math.PI * 2,
    });
}

/** How many enemies are alive. */
export function enemyCount(): number
{
    return drones.length;
}

/** Turns the timed spawner on or off; turning it off also cancels groups still entering. */
export function setSpawning(on: boolean): void
{
    spawning = on;
    if (!on) {pending.length = 0;}
}

// Plans the next group: from just outside the view, ahead of where the ship is going.
function planGroup(ship: Ship, velocity: Velocity): void
{
    const moving = Math.hypot(velocity.x, velocity.y) > topSpeed * 0.1;
    const travel = moving ? Math.atan2(velocity.y, velocity.x) : Math.atan2(Math.sin(ship.angle) / 2, Math.cos(ship.angle));
    const direction = travel + (random() * 2 - 1) * spread;
    const size = Math.min(3 + Math.floor(random() * 3), maxAlive - drones.length);
    for (let i = 0; i < size; i++)
    {
        pending.push({ due: i * stagger, dx: Math.cos(direction), dy: Math.sin(direction), offset: (i - (size - 1) / 2) * formationGap });
    }
}

// Enters one group member where its screen direction from the view centre leaves the view,
// pushed out by the margin and along the formation line, nose towards the ship.
function enter(ship: Ship, member: { dx: number; dy: number; offset: number }): void
{
    const reach = Math.min((viewWidth / 2 + enterMargin) / Math.abs(member.dx || 1e-9), (viewHeight / 2 + enterMargin) / Math.abs(member.dy || 1e-9));
    const sx = viewWidth / 2 + member.dx * reach - member.dy * member.offset;
    const sy = viewHeight / 2 + member.dy * reach + member.dx * member.offset;
    // The ground point under a screen point at drone height lies `altitude` pixels further down.
    const at = screenToWorld(sx, sy + altitude);
    const towards = screenOffset(at.x, at.y, ship.x, ship.y);
    spawnEnemy("drone", { x: at.x, y: at.y, angle: Math.atan2(towards.y * 2, towards.x) });
}

function spawner(ship: Ship, velocity: Velocity, dt: number): void
{
    for (let i = pending.length - 1; i >= 0; i--)
    {
        const member = pending[i];
        if (!member) {continue;}
        member.due -= dt;
        if (member.due > 0) {continue;}
        pending.splice(i, 1);
        if (drones.length < maxAlive) {enter(ship, member);}
    }
    if (!spawning) {return;}
    nextGroup -= dt;
    if (nextGroup > 0) {return;}
    nextGroup = between(...groupEvery);
    if (drones.length < maxAlive) {planGroup(ship, velocity);}
}

// Turns towards the ship (while still chasing), leans into the turn and flies on.
function fly(drone: Drone, ship: Ship, dt: number): void
{
    let lean = 0;
    if (drone.age < drone.chase)
    {
        const towards = screenOffset(drone.x, drone.y, ship.x, ship.y);
        // Like the ship's heading, the angle unsquashes the screen's 2:1 y.
        const target = Math.atan2(towards.y * 2, towards.x);
        const offset = Math.atan2(Math.sin(target - drone.angle), Math.cos(target - drone.angle));
        drone.angle += Math.sign(offset) * Math.min(Math.abs(offset), drone.turnRate * dt);
        lean = Math.sign(offset) * Math.min(1, Math.abs(offset) / (Math.PI / 4));
    }
    drone.bank += (lean - drone.bank) * Math.min(1, 4 * dt);
    // A constant screen speed along the heading, as the ship flies.
    const hx = Math.cos(drone.angle);
    const hy = Math.sin(drone.angle) / 2;
    const h = Math.hypot(hx, hy);
    const move = screenOffsetToWorld((hx / h) * drone.speed * dt, (hy / h) * drone.speed * dt);
    drone.x += move.x;
    drone.y += move.y;
}

/** Runs the spawner and moves every enemy one step, dropping those far outside the view. */
export function updateEnemies(ship: Ship, velocity: Velocity, dt: number): void
{
    spawner(ship, velocity, dt);
    for (let i = drones.length - 1; i >= 0; i--)
    {
        const drone = drones[i];
        if (!drone) {continue;}
        Object.assign(drone, { px: drone.x, py: drone.y, pangle: drone.angle, pbank: drone.bank });
        fly(drone, ship, dt);
        drone.age += dt;
        const out = outside(drone.x, drone.y);
        if (out > dropMargin || (drone.age >= drone.chase && out > leaveMargin)) {drones.splice(i, 1);}
    }
}

const matrix = new Matrix4();
const position = new Vector3();
const yaw = new Quaternion();
const roll = new Quaternion();
const up = new Vector3(0, 1, 0);
const forward = new Vector3(1, 0, 0);
const one = new Vector3(1, 1, 1);

/** Poses every enemy `blend` of the way through the last step, bobbing on the scene clock. */
export function drawEnemies(blend: number, time: number): void
{
    drones.forEach((drone, i) =>
    {
        const turn = Math.atan2(Math.sin(drone.angle - drone.pangle), Math.cos(drone.angle - drone.pangle));
        const angle = drone.pangle + turn * blend;
        const height = altitude + bob * Math.sin(time * 3 + drone.phase);
        snapToView(toScene(drone.px + (drone.x - drone.px) * blend, drone.py + (drone.y - drone.py) * blend, height, position));
        // The screen heading as a ground direction, turned about Y as the ship is, then rolled into the lean.
        const c = Math.cos(angle);
        const s = Math.sin(angle);
        yaw.setFromAxisAngle(up, Math.atan2(c - s, c + s));
        roll.setFromAxisAngle(forward, (drone.pbank + (drone.bank - drone.pbank) * blend) * bankRoll);
        matrix.compose(position, yaw.multiply(roll), one);
        for (const part of parts) {part.setMatrixAt(i, matrix);}
    });
    for (const part of parts)
    {
        part.count = drones.length;
        part.instanceMatrix.needsUpdate = true;
    }
}
