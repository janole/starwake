import { BoxGeometry, IcosahedronGeometry, Matrix4, Quaternion, SphereGeometry, TorusGeometry, Vector3 } from "three";

import type { AirShadow } from "./air-shadows.ts";
import type { EnemyKind, EnemyPose, Hit, Shoot, Strike, Target } from "./enemy-parts.ts";
import { closest, enemyToughness, nearest, outside as outsideAt, partMeshes, screenOffset } from "./enemy-parts.ts";
import type { ThreatPull, Velocity } from "./flight.ts";
import { topSpeed } from "./flight.ts";
import type { SavedGunships } from "./gunships.ts";
import { bossCount, bossGunshipHp, clearGunships, drawGunships, gunshipBossHp, gunshipCount, gunshipMeshes, gunshipsInView, gunshipSpots, gunshipTargets, ramGunships, restoreGunships, saveGunships, spawnGunship, strikeGunships, updateGunships } from "./gunships.ts";
import { camera, landscapeViewWidth, pixelWidth, playTop, screenOffsetToWorld, screenToWorld, snapToView, toScene, viewHeight, viewWidth, worldOffsetToScreen } from "./iso.ts";
import type { Role } from "./palette.ts";
import type { Pattern } from "./paths.ts";
import { pathHold, pathLength, pathPoint, pathSpeed } from "./paths.ts";
import { seeded } from "./random.ts";
import type { Ship } from "./ship.ts";
import { pushOut, turnAround } from "./solids.ts";
import { toon } from "./toon.ts";
import { airAltitude } from "./world.ts";

// Enemies fly in the ship's air layer. This module holds the drones and the seeded spawner, and
// answers for every air enemy (gunships live in their own module): spawning,
// moving, hits, drawing and saving. A drone enters from outside the view, swings towards the ship
// with a limited turn rate and, after a while, gives up and flies on out. The spawner sends small
// groups from ahead of the ship's travel: mostly drones, now and then a gunship. A stage turns the
// timer off and sends its own groups instead, some on scripted paths (paths.ts): those drones fly
// their path anchored to the scrolling view, then leave, attack or dive at the ship.
// Drones keep apart like a flock: neighbours push each other off, two that close in bump and part
// with a sideways kick and a wobble, and none come closer than a hard gap. On a path that drift is
// an offset from the path point that springs back, so the path still reads.
// One instanced mesh per drone part draws the drones.

export type { EnemyKind, EnemyPose, Hit, Shoot } from "./enemy-parts.ts";

/** The kinds the spawner (and the checks) can put in the air; turrets and bugs come with the world. */
export type AirKind = Exclude<EnemyKind, "turret" | "bug" | "carrier" | "serpent" | "crawler" | "whale">;

/** How a group enters: side by side across its direction, or one behind the other. */
export type Formation = "line" | "file";

/** What a drone does once its scripted path ends: fly on out, chase the ship a while, or make one straight run at it. */
export type AfterPath = "leave" | "attack" | "dive";

/**
 * A wave's scripted path: the pattern, what comes after it, and whether its drones hold fire until
 * they attack; `share` of the path is flown before that (all of it by default), at `speed` times the
 * pattern's own pace. With `from`, the path is moved to start at that view point (a carrier's bay)
 * instead of entering from outside the view.
 */
export interface WavePath {
    pattern: Pattern;
    after: AfterPath;
    holdFire?: boolean;
    share?: number;
    speed?: number;
    from?: { x: number; y: number };
}

// A drone on its path: the ground point the view centre had when it entered, carried along with the
// scroll, seconds on the path and its speed in view pixels per second.
interface DronePath {
    pattern: Pattern;
    mirror: boolean;
    after: AfterPath;
    /** How far along the path, in view pixels, it ends; scenes from before shorter paths lack it. */
    end?: number;
    /** Keep a live path anchored through a change of orientation. */
    entryHeight?: number;
    entryTop?: number;
    entryWidth?: number;
    ax: number;
    ay: number;
    time: number;
    speed: number;
    /** The view point it started at instead of the pattern's own entry, if it was launched there. */
    from?: { x: number; y: number };
}

interface Drone {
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
    hp: number;
    /** Steps of white hit flash left. */
    flash: number;
    /** Knockback from hits, tiles per second, dying away. */
    kx: number;
    ky: number;
    /** Seconds until the next shot; it only counts down while the drone is in view. */
    reload: number;
    /** The scripted path it is still flying, if any. */
    path?: DronePath;
    /** Holds its fire until it attacks. */
    holdFire?: boolean;
    /** Its fire rate as a share of the usual (1 when missing). */
    fire?: number;
    /** Flock drift, screen pixels per second; on a path also its offset from the path point, in screen pixels. Scenes from before flocking lack them. */
    fx?: number;
    fy?: number;
    ox?: number;
    oy?: number;
    /** Seconds of wobble left from the last bump, and which way it rolls. */
    wobble?: number;
    wobbleSide?: number;
}

const cap = 32;
const maxAlive = 12;
// Drones fly in the air layer, bobbing a little, in game pixels.
const altitude = airAltitude;
const bob = 1.5;
// The radius of the blob under a drone, in tiles.
const droneShadow = 0.16;
const speed = 0.6 * topSpeed;
// Turn rates around 1.2 rad/s give a turning circle of about 100 px: a ship breaking sideways makes them
// overshoot, leaving a window to swing round onto them.
const turnRate = 1.2;
const bankRoll = 0.4;
// A drone's radius against solids in tiles, the room it leaves when it steers round one, how far ahead
// it looks for them, and how much harder it turns then.
const reach = 0.4;
const berth = 0.7;
const lookAhead = 6;
const dodgeTurn = 1.6;
// Drones appear this far outside the view, in game pixels, so they never pop in at the edge; chasing
// ones are dropped once this far out, and ones flying away as soon as they're clear of it.
const enterMargin = 36;
const dropMargin = 220;
const leaveMargin = 40;
// The spawner's pace: a group of 3–5 every few seconds, members a short stagger apart, from
// within this many radians of the ship's travel direction. A file enters one behind the other.
const firstGroup = 1.5;
const groupEvery = [3.5, 6] as const;
const stagger = 0.3;
const fileStagger = 0.5;
const spread = 0.9;
const formationGap = 20;
// Of the groups, about this share is a gunship once one hasn't come for this many seconds.
const gunshipShare = 0.18;
const gunshipGap = 20;
// Three bolts bring a drone down. Hits are circle tests in the ground plane, in tiles. The hit
// circle is a little wider than the wings: the ship's guns sit 0.46 tiles either side of its
// centre, so a drone dead ahead must catch both streams.
const droneHp = 3;
const dronePoints = 100;
/** A drone's hit points and points at stage 1, and its speed in screen pixels a second, for the field guide. */
export const droneStats = { hp: droneHp, points: dronePoints, speed } as const;
const droneColours: readonly Role[] = ["droneHull", "droneTrim", "droneHullDark"];
const hitRadius = 0.6;
const flashSteps = 2;
// A hit shoves the drone a few pixels along the bolt.
const knock = 2.5;
const knockDrag = 10;
// A drone fires its first shot after about a second in view, then every 2–3 s, never from outside it
// (sooner for tougher ones).
const firstShot = [0.9, 1.3] as const;
const fireEvery = [2, 3] as const;
// In view means this many game pixels inside its edge, so the drone is plainly on screen when it fires.
const fireInset = 8;
// Drones within this many half-views of the ship (1.5 views) pull the camera; nearer ones and ones
// heading for the ship pull harder.
const threatRange = 3;
// After a path, an attack chases this many seconds; a dive runs at chase speed, so it can be sidestepped.
const attackChase = 4;
// A drone on a path leans fully at this turn rate, in radians per second.
const pathLean = 2.5;
// The flock, in screen pixels: neighbours within about two hulls push each other off, harder the
// closer; two closing in under the bump gap kick apart sideways and wobble (once per cooldown);
// none come closer than the least gap. The drift dies away, and on a path springs back to it.
const flockRange = 30;
const flockPush = 260;
const bumpGap = 22;
const bumpKick = 55;
const bumpCooldown = 0.5;
const leastGap = 16;
const flockDrag = 3;
const pathSpring = 6;
const apartRounds = 3;
// A bump's wobble: seconds, roll at its start (as a share of a full bank) and wobbles per second.
const wobbleTime = 0.6;
const wobbleRoll = 0.9;
const wobbleRate = 4;

const random = seeded(301);
const between = (low: number, high: number): number => low + (high - low) * random();
// Fire timing draws from its own stream, so it doesn't shift the spawner's.
const fireRandom = seeded(302);
const reloadTime = ([low, high]: readonly [number, number], fire = 1): number => (low + (high - low) * fireRandom()) / (enemyToughness() * fire);

interface Pending {
    kind: AirKind;
    due: number;
    dx: number;
    dy: number;
    offset: number;
    boss?: boolean;
    path?: WavePath & { mirror: boolean };
    fire?: number;
}

const drones: Drone[] = [];
// Members of a group still to enter: when (seconds from now), from which screen direction, and
// how far along the formation line.
const pending: Pending[] = [];
let spawning = true;
let nextGroup = firstGroup;
// Seconds of spawning since the last gunship came.
let sinceGunship = 0;

// The drone in scene units, nose along +X: a squat round hull, a glowing armour band, stubby wings
// and a red eye at the front. Each part is baked into its geometry so every part shares one matrix.
const radius = 7 * pixelWidth;
const hull = new IcosahedronGeometry(radius, 1).scale(1, 0.7, 1);
const band = new TorusGeometry(radius * 1.02, radius * 0.2, 4, 12).rotateX(Math.PI / 2);
const wings = new BoxGeometry(radius * 0.6, radius * 0.18, radius * 3.2).translate(-radius * 0.2, 0, 0);
const eye = new SphereGeometry(radius * 0.38, 8, 6).translate(radius * 0.82, radius * 0.12, 0);

const parts = partMeshes(cap, [
    [hull, toon({ color: "droneHull" })],
    [band, toon({ color: "droneTrim", emissive: "droneTrimGlow" })],
    [wings, toon({ color: "droneHullDark" })],
    [eye, toon({ color: "droneEye", emissive: "droneEye" })],
]);

/** The meshes that draw the enemies; add them to the scene once. */
export const enemyMeshes = [...parts.meshes, ...gunshipMeshes];

// How far outside the view a point at drone height is, in game pixels; 0 or less is inside.
const outside = (x: number, y: number): number => outsideAt(x, y, altitude);

/** The air enemies for a saved scene: drones and gunships, group members still to enter and the spawner's clocks. */
export interface SavedEnemies {
    drones: Drone[];
    pending: Pending[];
    nextGroup: number;
    sinceGunship?: number;
    gunships?: SavedGunships;
}

// The air kinds a saved scene may still hold; older scenes may name kinds since removed.
const airKinds: readonly string[] = ["drone", "gunship"] satisfies AirKind[];

/** A copy of the air enemies, for a saved scene. */
export function saveEnemies(): SavedEnemies
{
    return { ...structuredClone({ drones, pending, nextGroup, sinceGunship }), gunships: saveGunships() };
}

/** Puts the air enemies back as a saved scene had them; kinds newer than the scene start out empty, and kinds since removed are dropped. */
export function restoreEnemies(saved: SavedEnemies): void
{
    const copy = structuredClone(saved);
    drones.splice(0, drones.length, ...copy.drones);
    pending.splice(0, pending.length, ...copy.pending
        .map(member => ({ ...member, kind: (member as Partial<Pending>).kind ?? "drone" }))
        .filter(member => airKinds.includes(member.kind)));
    nextGroup = copy.nextGroup;
    sinceGunship = copy.sinceGunship ?? 0;
    restoreGunships(copy.gunships);
}

/** Puts an air enemy into the world at a pose: a drone chases the ship from there, and a gunship closes in. Ignored at a kind's cap; tougher enemies are faster and take more hits. */
export function spawnEnemy(kind: AirKind, pose: EnemyPose): void
{
    if (kind === "gunship") {spawnGunship(pose);}
    else {addDrone(pose);}
}

// Puts a drone into the world at a pose, chasing the ship; none at the cap.
function addDrone(pose: EnemyPose): Drone | null
{
    if (drones.length >= cap) {return null;}
    const angle = pose.angle ?? 0;
    const drone: Drone = {
        x: pose.x, y: pose.y, angle, bank: 0,
        px: pose.x, py: pose.y, pangle: angle, pbank: 0,
        turnRate: turnRate * between(0.85, 1.2),
        speed: speed * between(0.92, 1.06) * enemyToughness(),
        chase: between(9, 13),
        age: 0,
        phase: random() * Math.PI * 2,
        hp: Math.round(droneHp * enemyToughness()),
        flash: 0,
        kx: 0,
        ky: 0,
        reload: reloadTime(firstShot),
    };
    drones.push(drone);
    return drone;
}

/** How many air enemies are alive. */
export function enemyCount(): number
{
    return drones.length + gunshipCount();
}

/** How many air enemies show inside the view; a gunship counts for three. */
export function enemiesInView(): number
{
    return drones.filter(drone => outside(drone.x, drone.y) <= 0).length + 3 * gunshipsInView();
}

/**
 * Where the drones and gunships near the ship lie from it, for the camera to lean towards: each pulls along its
 * direction in half-view units, by how near it is, halved unless it is heading for the ship. Pulls
 * from opposite sides cancel; the weight saturates as they add up.
 */
export function threatPull(ship: Ship): ThreatPull
{
    let x = 0;
    let y = 0;
    for (const drone of [...drones, ...gunshipSpots()])
    {
        const offset = screenOffset(ship.x, ship.y, drone.x, drone.y);
        const nx = offset.x / (viewWidth / 2);
        const ny = offset.y / (viewHeight / 2);
        const distance = Math.hypot(nx, ny);
        const nearness = 1 - distance / threatRange;
        if (nearness <= 0 || distance === 0) {continue;}
        const length = Math.hypot(offset.x, offset.y);
        const hx = Math.cos(drone.angle);
        const hy = Math.sin(drone.angle) / 2;
        const closing = Math.max(0, -(hx * offset.x + hy * offset.y) / (Math.hypot(hx, hy) * length));
        const pull = nearness * (0.5 + 0.5 * closing);
        x += (nx / distance) * pull;
        y += (ny / distance) * pull;
    }
    const total = Math.hypot(x, y);
    if (total === 0) {return { x: 0, y: 0, weight: 0 };}
    return { x: x / total, y: y / total, weight: 1 - Math.exp(-total) };
}

/**
 * Sends a group of one kind from just outside the view, along a screen direction (radians, y down)
 * from its centre: a line of them side by side or a file one behind the other. A boss group's
 * members never leave. Drones with a `path` fly it instead: a file one after another, a line in
 * mirrored pairs. Its drones fire at `fire` times the usual rate.
 */
export function sendGroup(kind: AirKind, count: number, direction: number, formation: Formation, boss = false, path?: WavePath, fire = 1): void
{
    const [dx, dy] = [Math.cos(direction), Math.sin(direction)];
    for (let i = 0; i < count; i++)
    {
        const line = formation === "line";
        if (path && kind === "drone")
        {
            const mirror = line && i % 2 === 1;
            pending.push({ kind, due: (line ? Math.floor(i / 2) : i) * fileStagger, dx, dy, offset: 0, path: { ...path, mirror }, fire });
            continue;
        }
        pending.push({ kind, due: i * (line ? stagger / 2 : fileStagger), dx, dy, offset: line ? (i - (count - 1) / 2) * formationGap * (kind === "gunship" ? 4 : 1) : 0, boss, fire });
    }
}

/** Stage bosses still alive or still to enter. */
export function bossesLeft(): number
{
    return bossCount() + pending.filter(member => member.boss).length;
}

/** The hit points the stage boss gunships have left, counting those still to enter at full. */
export function bossHitPoints(): number
{
    return bossGunshipHp() + pending.filter(member => member.boss).length * gunshipBossHp();
}

/** Turns the timed spawner on or off; turning it off also cancels groups still entering. */
export function setSpawning(on: boolean): void
{
    spawning = on;
    if (!on) {pending.length = 0;}
}

// What the next group is: a gunship now and then (one at a time, a while apart), else drones.
function groupKind(): AirKind
{
    const roll = random();
    if (gunshipCount() === 0 && sinceGunship >= gunshipGap && roll < gunshipShare) {return "gunship";}
    return "drone";
}

// Plans the next group: from just outside the view, ahead of where the ship is going.
function planGroup(ship: Ship, velocity: Velocity): void
{
    const moving = Math.hypot(velocity.x, velocity.y) > topSpeed * 0.1;
    const travel = moving ? Math.atan2(velocity.y, velocity.x) : Math.atan2(Math.sin(ship.angle) / 2, Math.cos(ship.angle));
    const direction = travel + (random() * 2 - 1) * spread;
    const kind = groupKind();
    if (kind === "gunship") {sinceGunship = 0;}
    // A gunship enters alone.
    const size = kind === "drone" ? Math.min(3 + Math.floor(random() * 3), maxAlive - drones.length) : 1;
    for (let i = 0; i < size; i++)
    {
        pending.push({ kind, due: i * stagger, dx: Math.cos(direction), dy: Math.sin(direction), offset: (i - (size - 1) / 2) * formationGap });
    }
}

// Enters one group member where its screen direction from the view centre leaves the view,
// pushed out by the margin and along the formation line, nose towards the ship.
function enter(ship: Ship, member: Pending): void
{
    if (member.path)
    {
        enterPath(member.path, member.fire ?? 1);
        return;
    }
    const margin = enterMargin + (member.kind === "gunship" ? 20 : 0);
    const reach = Math.min((viewWidth / 2 + margin) / Math.abs(member.dx || 1e-9), (viewHeight / 2 + margin) / Math.abs(member.dy || 1e-9));
    const sx = viewWidth / 2 + member.dx * reach - member.dy * member.offset;
    const sy = viewHeight / 2 + member.dy * reach + member.dx * member.offset;
    // The ground point under a screen point at drone height lies `altitude` pixels further down.
    const at = screenToWorld(sx, sy + altitude);
    const towards = screenOffset(at.x, at.y, ship.x, ship.y);
    const aim = Math.atan2(towards.y * 2, towards.x);
    if (member.kind === "gunship")
    {
        spawnGunship({ x: at.x, y: at.y, angle: aim, boss: member.boss });
        return;
    }
    const drone = addDrone({ x: at.x, y: at.y, angle: aim });
    if (drone) {setFire(drone, member.fire ?? 1);}
}

// Gives a drone a fire rate other than the usual, its first shot pushed back to match.
function setFire(drone: Drone, fire: number): void
{
    if (fire === 1) {return;}
    drone.fire = fire;
    drone.reload /= fire;
}

// Enters a drone at the start of its path, anchored to where the view is now.
function enterPath(plan: WavePath & { mirror: boolean }, fire: number): void
{
    const drone = addDrone({ x: 0, y: 0 });
    if (!drone) {return;}
    const speed = pathSpeed(plan.pattern) * (plan.speed ?? 1) * topSpeed * enemyToughness();
    const end = pathLength(plan.pattern) * Math.min(1, plan.share ?? 1);
    const path: DronePath = { pattern: plan.pattern, mirror: plan.mirror, after: plan.after, end, entryHeight: viewHeight, entryWidth: viewWidth, entryTop: playTop, ax: camera.x, ay: camera.y, time: 0, speed };
    // Boss launch points are live screen coordinates. Paths use the authored landscape grid.
    if (plan.from) {path.from = { x: plan.from.x + (landscapeViewWidth - viewWidth) / 2, y: plan.from.y };}
    drone.path = path;
    drone.holdFire = plan.holdFire === true;
    setFire(drone, fire);
    const at = pathAt(path, 0);
    const ahead = pathAt(path, 1);
    Object.assign(drone, { x: at.x, y: at.y, px: at.x, py: at.y });
    drone.angle = drone.pangle = headingTo(at, ahead);
}

// The ground point under a path's view point `distance` pixels along, at drone height.
function pathAt(path: DronePath, distance: number): { x: number; y: number }
{
    const point = pathPoint(path.pattern, distance, path.mirror);
    const scale = (path.entryWidth ?? landscapeViewWidth) / landscapeViewWidth;
    // Keep the authored beat and the launch point. Ease top entries past the HUD before the first bend.
    let x = (point.x - landscapeViewWidth / 2) * scale;
    let y = point.y + (path.entryTop ?? 0) * Math.min(1, distance / 65);
    if (path.from)
    {
        const start = pathPoint(path.pattern, 0, path.mirror);
        x = path.from.x - landscapeViewWidth / 2 + (point.x - start.x) * scale;
        y = path.from.y + point.y - start.y;
    }
    const offset = screenOffsetToWorld(x, y + altitude - (path.entryHeight ?? viewHeight) / 2);
    return { x: path.ax + offset.x, y: path.ay + offset.y };
}

// The heading (ship convention) from one ground point to another.
function headingTo(from: { x: number; y: number }, to: { x: number; y: number }): number
{
    const towards = screenOffset(from.x, from.y, to.x, to.y);
    return Math.atan2(towards.y * 2, towards.x);
}

// Flies a drone one step along its path, carried with the scroll, leaning into the bends; at the
// end it hovers (nose turning to the ship) if the pattern says so, then takes up what comes after.
function followPath(drone: Drone, path: DronePath, ship: Ship, scroll: Velocity, dt: number): void
{
    const carry = screenOffsetToWorld(scroll.x * dt, scroll.y * dt);
    path.ax += carry.x + drone.kx * dt;
    path.ay += carry.y + drone.ky * dt;
    const drag = Math.exp(-knockDrag * dt);
    drone.kx *= drag;
    drone.ky *= drag;
    path.time += dt;
    const length = path.end ?? pathLength(path.pattern);
    const along = path.time * path.speed;
    const at = pathAt(path, along);
    const target = along < length ? headingTo(pathAt(path, along - 1), pathAt(path, along + 1)) : headingTo(at, ship);
    const turn = Math.atan2(Math.sin(target - drone.angle), Math.cos(target - drone.angle));
    const step = along < length ? turn : Math.sign(turn) * Math.min(Math.abs(turn), drone.turnRate * 2 * dt);
    drone.angle += step;
    const lean = Math.max(-1, Math.min(1, step / dt / pathLean));
    drone.bank += (lean - drone.bank) * Math.min(1, 4 * dt);
    const offset = screenOffsetToWorld(drone.ox ?? 0, drone.oy ?? 0);
    drone.x = at.x + offset.x;
    drone.y = at.y + offset.y;
    if (path.time < length / path.speed + pathHold(path.pattern)) {return;}
    delete drone.path;
    drone.ox = drone.oy = 0;
    drone.age = 0;
    drone.chase = path.after === "attack" ? attackChase : 0;
    if (path.after === "attack")
    {
        drone.holdFire = false;
        drone.reload = reloadTime(firstShot, drone.fire);
    }
    if (path.after === "dive")
    {
        drone.angle = headingTo(drone, ship);
    }
}

// Enters group members as they come due and, with `timer`, plans a new group every few seconds.
function spawner(ship: Ship, velocity: Velocity, dt: number, timer: boolean): void
{
    for (let i = pending.length - 1; i >= 0; i--)
    {
        const member = pending[i];
        if (!member) {continue;}
        member.due -= dt;
        if (member.due > 0) {continue;}
        pending.splice(i, 1);
        if (member.kind !== "drone" || drones.length < maxAlive) {enter(ship, member);}
    }
    if (!spawning || !timer) {return;}
    sinceGunship += dt;
    nextGroup -= dt;
    if (nextGroup > 0) {return;}
    nextGroup = between(...groupEvery);
    planGroup(ship, velocity);
}

// How far the drone wants to turn: round something solid ahead, else towards the ship while it still chases.
function wantedTurn(drone: Drone, ship: Ship): { offset: number; rate: number }
{
    // The screen heading as a unit direction on the ground.
    const [c, s] = [Math.cos(drone.angle) * Math.SQRT1_2, Math.sin(drone.angle) * Math.SQRT1_2];
    const chasing = drone.age < drone.chase;
    // What stands behind the ship doesn't put a chasing drone off.
    const ahead = chasing ? Math.min(lookAhead, Math.hypot(ship.x - drone.x, ship.y - drone.y)) : lookAhead;
    const dodge = turnAround(drone.x, drone.y, c + s, s - c, berth, ahead);
    if (dodge !== 0) {return { offset: dodge, rate: drone.turnRate * dodgeTurn };}
    if (!chasing) {return { offset: 0, rate: 0 };}
    const towards = screenOffset(drone.x, drone.y, ship.x, ship.y);
    // Like the ship's heading, the angle unsquashes the screen's 2:1 y.
    const target = Math.atan2(towards.y * 2, towards.x);
    return { offset: Math.atan2(Math.sin(target - drone.angle), Math.cos(target - drone.angle)), rate: drone.turnRate };
}

// Turns round solids or towards the ship, leans into the turn and flies on.
function fly(drone: Drone, ship: Ship, dt: number): void
{
    const { offset, rate } = wantedTurn(drone, ship);
    drone.angle += Math.sign(offset) * Math.min(Math.abs(offset), rate * dt);
    const lean = Math.sign(offset) * Math.min(1, Math.abs(offset) / (Math.PI / 4));
    drone.bank += (lean - drone.bank) * Math.min(1, 4 * dt);
    // A constant screen speed along the heading, as the ship flies.
    const hx = Math.cos(drone.angle);
    const hy = Math.sin(drone.angle) / 2;
    const h = Math.hypot(hx, hy);
    const move = screenOffsetToWorld((hx / h) * drone.speed * dt, (hy / h) * drone.speed * dt);
    drone.x += move.x + drone.kx * dt;
    drone.y += move.y + drone.ky * dt;
    pushOut(drone, reach);
    const drag = Math.exp(-knockDrag * dt);
    drone.kx *= drag;
    drone.ky *= drag;
}

// Moves a drone by a screen offset; on a path the offset from its path point moves with it.
function shift(drone: Drone, sx: number, sy: number): void
{
    const move = screenOffsetToWorld(sx, sy);
    drone.x += move.x;
    drone.y += move.y;
    if (!drone.path) {return;}
    drone.ox = (drone.ox ?? 0) + sx;
    drone.oy = (drone.oy ?? 0) + sy;
}

// Seconds until each drone can bump again; not saved, a restored scene just bumps afresh.
const bumped = new WeakMap<Drone, number>();

// One flock step: separation and bumps feed each drone's drift, a path pulls its drone back, the drift
// moves it, then pairs still under the least gap are pushed apart, half each, and free drones out of solids.
function flock(dt: number): void
{
    for (const drone of drones) {bumped.set(drone, (bumped.get(drone) ?? 0) - dt);}
    drones.forEach((one, i) =>
    {
        for (const other of drones.slice(i + 1))
        {
            const gap = worldOffsetToScreen(other.x - one.x, other.y - one.y);
            const distance = Math.hypot(gap.x, gap.y);
            if (distance >= flockRange) {continue;}
            const [ux, uy] = distance > 0 ? [gap.x / distance, gap.y / distance] : [1, 0];
            const push = flockPush * (1 - distance / flockRange) * dt;
            let kick = 0;
            const before = worldOffsetToScreen(other.px - one.px, other.py - one.py);
            const closing = Math.hypot(before.x, before.y) > distance;
            if (distance < bumpGap && closing && (bumped.get(one) ?? 0) <= 0 && (bumped.get(other) ?? 0) <= 0)
            {
                kick = bumpKick;
                bumped.set(one, bumpCooldown);
                bumped.set(other, bumpCooldown);
                // Each rolls away from the other, as if knocked off its line.
                wobble(one, uy * Math.cos(one.angle) - ux * Math.sin(one.angle));
                wobble(other, ux * Math.sin(other.angle) - uy * Math.cos(other.angle));
            }
            one.fx = (one.fx ?? 0) - ux * (push + kick);
            one.fy = (one.fy ?? 0) - uy * (push + kick);
            other.fx = (other.fx ?? 0) + ux * (push + kick);
            other.fy = (other.fy ?? 0) + uy * (push + kick);
        }
    });
    const drag = Math.exp(-flockDrag * dt);
    for (const drone of drones)
    {
        let [fx, fy] = [drone.fx ?? 0, drone.fy ?? 0];
        if (drone.path)
        {
            fx -= (drone.ox ?? 0) * pathSpring * dt;
            fy -= (drone.oy ?? 0) * pathSpring * dt;
        }
        [drone.fx, drone.fy] = [fx * drag, fy * drag];
        if (fx !== 0 || fy !== 0) {shift(drone, drone.fx * dt, drone.fy * dt);}
        drone.wobble = Math.max(0, (drone.wobble ?? 0) - dt);
    }
    keepApart();
}

// Starts a bump's wobble, its first roll towards `side`'s sign.
function wobble(drone: Drone, side: number): void
{
    drone.wobble = wobbleTime;
    drone.wobbleSide = side < 0 ? -1 : 1;
}

// Pushes each pair of drones under the least screen gap apart, half each; true if any moved.
function pushApart(): boolean
{
    let moved = false;
    drones.forEach((one, i) =>
    {
        for (const other of drones.slice(i + 1))
        {
            const gap = worldOffsetToScreen(other.x - one.x, other.y - one.y);
            const distance = Math.hypot(gap.x, gap.y);
            if (distance >= leastGap) {continue;}
            const [ux, uy] = distance > 0 ? [gap.x / distance, gap.y / distance] : [1, 0];
            const half = (leastGap - distance) / 2;
            shift(one, -ux * half, -uy * half);
            shift(other, ux * half, uy * half);
            moved = true;
        }
    });
    return moved;
}

// Pushes any two drones under the least screen gap apart, a few rounds so a bunch settles too.
function keepApart(): void
{
    for (let round = 0; round < apartRounds; round++)
    {
        if (!pushApart()) {break;}
    }
    for (const drone of drones)
    {
        if (!drone.path) {pushOut(drone, reach);}
    }
}

// The drone a bolt's path this step crosses first, and how far along; applying it flashes the
// drone, knocks it along the bolt and takes a hit point, and it's gone at none left.
function strikeDrones(x0: number, y0: number, x1: number, y1: number): Strike | null
{
    let struck = -1;
    let first = Infinity;
    drones.forEach((drone, i) =>
    {
        const { along, distance } = closest(x0, y0, x1, y1, drone.x, drone.y);
        if (distance <= hitRadius && along < first)
        {
            first = along;
            struck = i;
        }
    });
    const drone = drones[struck];
    if (!drone) {return null;}
    const length = Math.hypot(x1 - x0, y1 - y0);
    return { along: first, apply: () => hurtDrone(drone, 1, length > 0 ? (x1 - x0) / length : 0, length > 0 ? (y1 - y0) / length : 0) };
}

// Takes hit points off a drone, flashes it and knocks it along (ux, uy); it's gone at none left.
function hurtDrone(drone: Drone, amount: number, ux: number, uy: number): Hit
{
    drone.hp -= amount;
    drone.flash = flashSteps;
    drone.kx += ux * knock;
    drone.ky += uy * knock;
    const killed = drone.hp <= 0;
    if (killed) {drones.splice(drones.indexOf(drone), 1);}
    // The spark sits on the hull's near side, facing the bolt (scene units across are tiles).
    const reach = killed ? 0 : radius;
    return { kind: "drone", x: drone.x - ux * reach, y: drone.y - uy * reach, z: altitude, killed, points: killed ? dronePoints : 0, colours: droneColours };
}

/** Incoming drones for the narrow view's early warning, excluding waves already leaving. */
export function incomingDrones(): readonly Drone[]
{
    return drones.filter(drone => !drone.path && drone.age < drone.chase);
}

/** The drones and gunships as rocket targets. */
export function airTargets(): Target[]
{
    const own: Target[] = drones.map(drone => ({ kind: "drone", x: drone.x, y: drone.y, radius: hitRadius, hurt: (amount, ux, uy) => hurtDrone(drone, amount, ux, uy) }));
    return [...own, ...gunshipTargets()];
}

/** Tests a bolt's path this step, from (x0, y0) to (x1, y1), against every air enemy: the first one it crosses takes the hit. */
export function strike(x0: number, y0: number, x1: number, y1: number): Hit | null
{
    return nearest([strikeDrones(x0, y0, x1, y1), strikeGunships(x0, y0, x1, y1)]);
}

/** The first air enemy whose body touches a circle of `reach` tiles round a point, as the ship rams it: a drone is destroyed, a gunship loses a few hit points. */
export function ram(x: number, y: number, reach: number): Hit | null
{
    const index = drones.findIndex(drone => Math.hypot(drone.x - x, drone.y - y) <= radius + reach);
    const drone = drones[index];
    if (!drone) {return ramGunships(x, y, reach);}
    drones.splice(index, 1);
    return { kind: "drone", x: drone.x, y: drone.y, z: altitude, killed: true, points: dronePoints, colours: droneColours };
}

/** Removes every air enemy and cancels groups still entering. */
export function clearEnemies(): void
{
    drones.length = 0;
    pending.length = 0;
    nextGroup = firstGroup;
    sinceGunship = 0;
    clearGunships();
}

// Moves a drone one step along its path or under its own steering.
function moveDrone(drone: Drone, ship: Ship, scroll: Velocity, dt: number): void
{
    Object.assign(drone, { px: drone.x, py: drone.y, pangle: drone.angle, pbank: drone.bank });
    drone.flash = Math.max(0, drone.flash - 1);
    if (drone.path)
    {
        followPath(drone, drone.path, ship, scroll, dt);
        return;
    }
    fly(drone, ship, dt);
    drone.age += dt;
}

/**
 * Enters groups (unless `spawn` is false), runs the timed spawner (unless `timer` is false too) and
 * moves every enemy one step, dropping those far outside the view; drones on a path ride along with
 * the view's `scroll` (screen pixels per second). Drones and gunships in view fire at the ship
 * through `shoot`; pass null to hold their fire.
 */
export function updateEnemies(ship: Ship, velocity: Velocity, scroll: Velocity, dt: number, shoot: Shoot | null, spawn = true, timer = true): void
{
    if (spawn) {spawner(ship, velocity, dt, timer);}
    for (const drone of drones) {moveDrone(drone, ship, scroll, dt);}
    flock(dt);
    for (let i = drones.length - 1; i >= 0; i--)
    {
        const drone = drones[i];
        if (!drone) {continue;}
        const out = outside(drone.x, drone.y);
        if (out > dropMargin || (!drone.path && drone.age >= drone.chase && out > leaveMargin))
        {
            drones.splice(i, 1);
            continue;
        }
        if (out > -fireInset || drone.holdFire) {continue;}
        drone.reload -= dt;
        if (drone.reload > 0) {continue;}
        drone.reload = reloadTime(fireEvery, drone.fire);
        if (shoot) {shoot(drone.x, drone.y, altitude, ship.x, ship.y);}
    }
    updateGunships(ship, dt, shoot);
}

// The extra roll of a bump's wobble: a swing that starts away from the other drone and dies out.
function wobbleAt(drone: Drone): number
{
    const left = drone.wobble ?? 0;
    if (left <= 0) {return 0;}
    const since = wobbleTime - left;
    return (drone.wobbleSide ?? 1) * wobbleRoll * (left / wobbleTime) * Math.cos(since * wobbleRate * Math.PI * 2);
}

const matrix = new Matrix4();
const position = new Vector3();
const yaw = new Quaternion();
const roll = new Quaternion();
const up = new Vector3(0, 1, 0);
const forward = new Vector3(1, 0, 0);
const one = new Vector3(1, 1, 1);

/** Poses every air enemy `blend` of the way through the last step, drones bobbing on the scene clock, and adds a blob shadow for each. */
export function drawEnemies(blend: number, time: number, shadows: AirShadow[]): void
{
    drones.forEach((drone, i) =>
    {
        const turn = Math.atan2(Math.sin(drone.angle - drone.pangle), Math.cos(drone.angle - drone.pangle));
        const angle = drone.pangle + turn * blend;
        const height = altitude + bob * Math.sin(time * 3 + drone.phase);
        const [x, y] = [drone.px + (drone.x - drone.px) * blend, drone.py + (drone.y - drone.py) * blend];
        snapToView(toScene(x, y, height, position));
        shadows.push({ x, y, radius: droneShadow, key: drone });
        // The screen heading as a ground direction, turned about Y as the ship is, then rolled into the lean.
        const c = Math.cos(angle);
        const s = Math.sin(angle);
        yaw.setFromAxisAngle(up, Math.atan2(c - s, c + s));
        roll.setFromAxisAngle(forward, ((drone.pbank + (drone.bank - drone.pbank) * blend) + wobbleAt(drone)) * bankRoll);
        matrix.compose(position, yaw.multiply(roll), one);
        for (const part of parts.meshes) {part.setMatrixAt(i, matrix);}
        parts.flashes.setX(i, drone.flash > 0 ? 1 : 0);
    });
    parts.flashes.needsUpdate = true;
    for (const part of parts.meshes)
    {
        part.count = drones.length;
        part.instanceMatrix.needsUpdate = true;
    }
    drawGunships(blend, shadows);
}
