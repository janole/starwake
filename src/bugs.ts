import type { BufferGeometry } from "three";
import { Color, CylinderGeometry, IcosahedronGeometry, InstancedMesh, Matrix4, MeshBasicMaterial, Quaternion, Vector3 } from "three";

import type { Hit, Strike, Target } from "./enemy-parts.ts";
import { enemyToughness, merge, outside, partMeshes } from "./enemy-parts.ts";
import type { Velocity } from "./flight.ts";
import { pixelHeight, screenOffsetToWorld, snapToView, toScene, viewBox, viewHeight, viewWidth, worldToScreen } from "./iso.ts";
import type { Role } from "./palette.ts";
import { color } from "./palette.ts";
import { seeded } from "./random.ts";
import type { Ship } from "./ship.ts";
import { groundLevel } from "./structures.ts";
import { toon } from "./toon.ts";
import type { Wander } from "./wander.ts";
import { groundLoopOf, loopPoint, territoryTiles } from "./wander.ts";
import { airAltitude, hash } from "./world.ts";

// Venom bugs: the woods' ground enemy, the forest's answer to the rooftop turret. Most woods
// territories hold a bug or two, picked by the world's hash, on a loop through the gaps between the
// trees (the harmless creatures' own where they walk one), each starting at its own spot on it: nothing stores where they are
// until they come near the view. A bug creeps along the loop, and when its reload runs low it
// stops, turns to the ship, rears up and its venom sac glows up in three steps, then spits a slow
// glowing glob up at where the ship will be. It's hit as a turret is, by what the eye sees: a bolt
// whose screen position at the air layer passes over the bug's back. A killed bug bursts in goo and
// stays dead until the view has moved well away from it.

const cap = 16;
const points = 200;
const hp = 2;
/** A venom bug's hit points and points at stage 1, for the field guide. */
export const bugStats = { hp, points } as const;
const colours: readonly Role[] = ["goo", "bugShell", "gooDark"];
// The bugs in a territory (about a screen and a half), by a roll of its hash: one for each share it's at or above.
const shares = [0.15, 0.5, 0.85] as const;
// In game pixels: the bug's back above the ground, and its radius on screen against bolts (the
// guns sit about 11 px either side of the ship's centre, so a ship lined up on it lands one stream).
const top = 8;
const screenRadius = 10;
// A rocket bursts this near (tiles) the air-layer point over a bug's back.
const groundRadius = 0.45;
// Bugs wake when their start spot comes this near the view (game pixels outside it), and are let go once
// both it and the bug are this far out; dead ones are forgotten further out. Territories are worked
// out further ahead, one a frame.
const margin = 32;
const aheadMargin = 220;
const release = 80;
const forget = 600;
// Creeping speed (tiles a second) and turning rate (radians a second).
const speed = 0.35;
const turnRate = 6;
// Fire: the first glob after about a second in view, then every 3 s or so (sooner when tougher). For
// the last `tell` seconds the bug stands, faces the ship, rears up and glows; after a spit it stands
// `recoil` seconds more. Venom climbs at `pace` screen pixels a second, aimed `lead` of the way to
// where the ship's drift will take it.
const firstShot = [1, 1.6] as const;
const fireEvery = [2.6, 3.6] as const;
const tell = 0.8;
const recoil = 0.4;
const fireInset = 8;
const pace = 70;
const lead = 0.75;
// How far the bug rears (radians, nose up) and how fast it gets there and back down.
const rearAngle = 0.8;
const rearRate = 5;
const flashSteps = 2;

const random = seeded(337);
const between = ([low, high]: readonly [number, number]): number => low + (high - low) * random();

/** Where a bug starts: its territory's loop, how far along and which way it walks. */
interface Site {
    id: string;
    path: Wander;
    start: number;
    way: 1 | -1;
}

interface Bug {
    site: Site;
    /** Tiles along its loop. */
    at: number;
    x: number;
    y: number;
    /** Facing, as an angle on the ground plane (tiles). */
    heading: number;
    /** 0 on its legs to 1 reared up. */
    rear: number;
    reload: number;
    hold: number;
    hp: number;
    flash: number;
    walked: number;
    before: { x: number; y: number; heading: number; rear: number };
}

const live = new Map<string, Bug>();
const dead = new Map<string, { x: number; y: number }>();
let active = true;

// The bugs a territory holds, on its ground loop if the woods there leave room for one.
function sitesOf(tx: number, ty: number): Site[]
{
    const roll = hash(tx, ty, 520);
    const count = shares.filter(share => roll >= share).length;
    const path = count > 0 ? groundLoopOf(tx, ty) : null;
    if (!path) {return [];}
    return Array.from({ length: count }, (_, i) => ({
        id: String(tx) + "," + String(ty) + "," + String(i),
        path,
        start: ((hash(tx, ty, 521) + i / count) % 1) * path.length,
        way: hash(tx, ty, 522 + i) < 0.5 ? 1 : -1,
    }));
}

function offView(x: number, y: number): number
{
    const screen = worldToScreen(x, y, groundLevel(x, y) + top);
    return Math.max(-screen.x, screen.x - viewWidth, -screen.y, screen.y - viewHeight);
}

// Sites per territory, as the world has them; a pure function, kept because finding a loop takes a
// few milliseconds the first time.
const sites = new Map<string, Site[]>();

function cachedSites(tx: number, ty: number): Site[]
{
    const key = String(tx) + "," + String(ty);
    let found = sites.get(key);
    if (!found)
    {
        const oldest = sites.keys().next().value;
        if (sites.size >= 256 && oldest !== undefined) {sites.delete(oldest);}
        found = sitesOf(tx, ty);
        sites.set(key, found);
    }
    return found;
}

// The territories a box of ground round the view touches.
function territoriesNearView(extra: number): [number, number][]
{
    const box = viewBox(extra);
    const found: [number, number][] = [];
    for (let ty = Math.floor(box.y0 / territoryTiles); ty <= Math.floor(box.y1 / territoryTiles); ty++)
    {
        for (let tx = Math.floor(box.x0 / territoryTiles); tx <= Math.floor(box.x1 / territoryTiles); tx++) {found.push([tx, ty]);}
    }
    return found;
}

// Every bug site in the territories round the view.
function sitesNearView(extra: number): Site[]
{
    return territoriesNearView(extra).flatMap(([tx, ty]) => cachedSites(tx, ty));
}

// Wakes the bugs whose start spot comes near the view and lets go of those well away from it.
function wake(): void
{
    for (const site of sitesNearView(margin))
    {
        if (live.has(site.id) || dead.has(site.id) || live.size >= cap) {continue;}
        const spot = loopPoint(site.path, site.start);
        if (offView(spot.x, spot.y) > margin) {continue;}
        const heading = Math.atan2(spot.headingY * site.way, spot.headingX * site.way);
        live.set(site.id, {
            site, at: site.start, x: spot.x, y: spot.y, heading, rear: 0,
            reload: between(firstShot) / enemyToughness(), hold: 0, hp: Math.round(hp * enemyToughness()), flash: 0, walked: 0,
            before: { x: spot.x, y: spot.y, heading, rear: 0 },
        });
    }
    for (const [id, bug] of live)
    {
        const start = loopPoint(bug.site.path, bug.site.start);
        if (offView(bug.x, bug.y) > release && offView(start.x, start.y) > release) {live.delete(id);}
    }
}

function turnTowards(bug: Bug, angle: number, dt: number): void
{
    const offset = Math.atan2(Math.sin(angle - bug.heading), Math.cos(angle - bug.heading));
    bug.heading += Math.sign(offset) * Math.min(Math.abs(offset), turnRate * dt);
}

// Spits a glob from the point in the air layer that shows over the bug's back, aimed a share of the
// way to where the ship's drift takes it while the glob climbs.
function spit(bug: Bug, ship: Ship, velocity: Velocity, shoot: BugShoot): void
{
    const lift = screenOffsetToWorld(0, airAltitude - (groundLevel(bug.x, bug.y) + top));
    const [x, y] = [bug.x + lift.x, bug.y + lift.y];
    const from = worldToScreen(x, y);
    const to = worldToScreen(ship.x, ship.y);
    const flight = Math.hypot(to.x - from.x, to.y - from.y) / pace;
    const ahead = screenOffsetToWorld(velocity.x * flight * lead, velocity.y * flight * lead);
    shoot(x, y, airAltitude, ship.x + ahead.x, ship.y + ahead.y);
}

// One step of a bug: creeping along its loop, or standing, facing the ship, rearing and spitting.
function act(bug: Bug, ship: Ship, velocity: Velocity, dt: number, shoot: BugShoot | null): void
{
    bug.before = { x: bug.x, y: bug.y, heading: bug.heading, rear: bug.rear };
    bug.flash = Math.max(0, bug.flash - 1);
    bug.hold = Math.max(0, bug.hold - dt);
    const inView = outside(bug.x, bug.y, groundLevel(bug.x, bug.y) + top) <= -fireInset;
    if (inView) {bug.reload -= dt;}
    const telling = inView && bug.reload < tell;
    bug.rear = Math.max(0, Math.min(1, bug.rear + (telling ? 1 : -1) * rearRate * dt));
    if (telling || bug.hold > 0)
    {
        turnTowards(bug, Math.atan2(ship.y - bug.y, ship.x - bug.x), dt);
    }
    else
    {
        bug.at += bug.site.way * speed * dt;
        bug.walked += speed * dt;
        const spot = loopPoint(bug.site.path, bug.at);
        Object.assign(bug, { x: spot.x, y: spot.y });
        turnTowards(bug, Math.atan2(spot.headingY * bug.site.way, spot.headingX * bug.site.way), dt);
    }
    if (!inView || bug.reload > 0) {return;}
    bug.reload = between(fireEvery) / enemyToughness();
    bug.hold = recoil;
    if (shoot) {spit(bug, ship, velocity, shoot);}
}

/** A bug's spit: venom from a point in the air layer towards a target on the ground plane. */
export type BugShoot = (x: number, y: number, z: number, targetX: number, targetY: number) => void;

/**
 * Wakes the bugs coming near the view and lets go of those leaving it, creeps them along their loops
 * and has them spit through `shoot` (null holds fire). Inactive (explore mode), there are none.
 */
export function updateBugs(ship: Ship, velocity: Velocity, dt: number, shoot: BugShoot | null, on: boolean): void
{
    active = on;
    if (!on)
    {
        live.clear();
        return;
    }
    for (const [id, spot] of dead)
    {
        if (offView(spot.x, spot.y) > forget) {dead.delete(id);}
    }
    wake();
    for (const bug of live.values()) {act(bug, ship, velocity, dt, shoot);}
}

/**
 * Tests a bolt's path this step, at the air layer, against the bugs by what shows on screen: the
 * first whose back the bolt passes over loses a hit point, and bursts at none. Striking it is kept apart, so the nearest of several targets takes the bolt.
 */
export function strikeBugs(x0: number, y0: number, x1: number, y1: number): Strike | null
{
    const from = worldToScreen(x0, y0, airAltitude);
    const to = worldToScreen(x1, y1, airAltitude);
    const [dx, dy] = [to.x - from.x, to.y - from.y];
    const length = Math.hypot(dx, dy);
    let struck: Bug | null = null;
    let first = Infinity;
    for (const bug of live.values())
    {
        const at = worldToScreen(bug.x, bug.y, groundLevel(bug.x, bug.y) + top);
        const along = length > 0 ? Math.max(0, Math.min(length, ((at.x - from.x) * dx + (at.y - from.y) * dy) / length)) : 0;
        const [cx, cy] = length > 0 ? [from.x + (dx / length) * along, from.y + (dy / length) * along] : [from.x, from.y];
        if (Math.hypot(at.x - cx, at.y - cy) <= screenRadius && along < first)
        {
            first = along;
            struck = bug;
        }
    }
    const bug = struck;
    if (!bug) {return null;}
    const ground = length > 0 ? (first / length) * Math.hypot(x1 - x0, y1 - y0) : 0;
    return { along: ground, apply: () => hurt(bug, 1) };
}

// Takes hit points off a bug and flashes it; at none left it bursts.
function hurt(bug: Bug, amount: number): Hit
{
    bug.flash = flashSteps;
    bug.hp -= amount;
    const killed = bug.hp <= 0;
    if (killed)
    {
        live.delete(bug.site.id);
        dead.set(bug.site.id, { x: bug.x, y: bug.y });
    }
    return { kind: "bug", x: bug.x, y: bug.y, z: groundLevel(bug.x, bug.y) + top / 2, killed, points: killed ? points : 0, colours };
}

/** The live bugs as rocket targets, each at the air-layer point that shows on its back. */
export function bugTargets(): Target[]
{
    return [...live.values()].map(bug =>
    {
        const lift = screenOffsetToWorld(0, airAltitude - (groundLevel(bug.x, bug.y) + top));
        return { kind: "bug", x: bug.x + lift.x, y: bug.y + lift.y, radius: groundRadius, hurt: amount => hurt(bug, amount) };
    });
}

/** How many live bugs show inside the view. */
export function bugsInView(): number
{
    let count = 0;
    for (const bug of live.values())
    {
        if (offView(bug.x, bug.y) <= 0) {count++;}
    }
    return count;
}

/** The bug nearest a point within `within` tiles, where it is now if awake, else where it starts (for the checks). */
export function bugNear(x: number, y: number, within: number): { id: string; x: number; y: number } | null
{
    let best: { id: string; x: number; y: number } | null = null;
    let bestDistance = within;
    for (let ty = Math.floor((y - within) / territoryTiles); ty <= Math.floor((y + within) / territoryTiles); ty++)
    {
        for (let tx = Math.floor((x - within) / territoryTiles); tx <= Math.floor((x + within) / territoryTiles); tx++)
        {
            for (const site of cachedSites(tx, ty))
            {
                if (dead.has(site.id)) {continue;}
                const spot = live.get(site.id) ?? loopPoint(site.path, site.start);
                const distance = Math.hypot(spot.x - x, spot.y - y);
                if (distance < bestDistance)
                {
                    best = { id: site.id, x: spot.x, y: spot.y };
                    bestDistance = distance;
                }
            }
        }
    }
    return best;
}

/** Forgets every dead bug and lets the live ones go, for a fresh run. */
export function clearBugs(): void
{
    live.clear();
    dead.clear();
}

/** The live bugs as plain data, each with its site's id for the site, for a checksum. */
export function bugStates(): object[]
{
    return [...live.values()].map(({ site, ...bug }) => ({ id: site.id, ...bug }));
}

/** The dead bugs, for a saved scene. */
export function saveBugs(): [string, { x: number; y: number }][]
{
    return structuredClone([...dead]);
}

/** Puts back the dead bugs of a saved scene; the live ones wake again from the world. */
export function restoreBugs(saved: readonly [string, { x: number; y: number }][] | undefined): void
{
    clearBugs();
    for (const [id, spot] of structuredClone(saved ?? [])) {dead.set(id, spot);}
}

// The bug in scene units (tiles across, game pixels up), facing +X with its origin on the ground
// under its middle: a squat orange shell with two black bands, a black head with orange jaws, six
// black legs bent up at the knee, and a swollen venom sac behind that glows before each spit.
const px = pixelHeight;
const up = new Vector3(0, 1, 0);

function ellipsoid(rx: number, ry: number, rz: number, x: number, y: number, z = 0): BufferGeometry
{
    return new IcosahedronGeometry(1, 1).scale(rx, ry, rz).translate(x, y, z);
}

function strut(from: Vector3, to: Vector3, radius: number): BufferGeometry
{
    const along = to.clone().sub(from);
    const geometry = new CylinderGeometry(radius, radius, along.length(), 4);
    geometry.applyQuaternion(new Quaternion().setFromUnitVectors(up, along.normalize()));
    return geometry.translate((from.x + to.x) / 2, (from.y + to.y) / 2, (from.z + to.z) / 2);
}

const shellSize = { x: 0.3, y: 3 * px, z: 0.24, lift: 3 * px };
function band(x: number): BufferGeometry
{
    const s = Math.sqrt(1 - (x / shellSize.x) ** 2);
    return ellipsoid(0.04, shellSize.y * s + 0.5 * px, shellSize.z * s + 0.012, x, shellSize.lift);
}

const legs: BufferGeometry[] = [];
for (const [x, reach] of [[0.12, 0.12], [0, 0], [-0.12, -0.12]] as const)
{
    for (const side of [-1, 1])
    {
        const hip = new Vector3(x, 2.5 * px, side * 0.14);
        const knee = new Vector3(x + reach * 0.6, 5 * px, side * 0.3);
        const foot = new Vector3(x + reach, 0, side * 0.4);
        legs.push(strut(hip, knee, 0.025), strut(knee, foot, 0.02));
    }
}
// The jaws are orange like the shell, so the way it faces shows against dark ground.
const jaws = [-1, 1].map(side => strut(new Vector3(0.38, 2.2 * px, side * 0.06), new Vector3(0.49, 1.6 * px, side * 0.02), 0.03));
const shell = merge([ellipsoid(shellSize.x, shellSize.y, shellSize.z, 0, shellSize.lift), ...jaws]);
const dark = merge([ellipsoid(0.1, 2.2 * px, 0.12, 0.31, 2.6 * px), band(-0.06), band(0.1), ...legs]);
const parts = partMeshes(cap, [
    [shell, toon({ color: "bugShell" })],
    [dark, toon({ color: "bugDark" })],
]);
const sacAt = new Vector3(-0.33, 4 * px, 0);
const sacMesh = new InstancedMesh(ellipsoid(0.17, 3 * px, 0.16, 0, 0), new MeshBasicMaterial(), cap);
sacMesh.count = 0;
sacMesh.castShadow = true;
sacMesh.frustumCulled = false;
const ramp = (["bugSac", "bugSacCharge", "shotVenom", "shotVenomPulse"] as const).map(role => new Color(color(role)));
const hitTone = new Color(color("shotVenomCore"));
// The sac's size at each charge step (each adds about a pixel), and spent, just after a spit.
const swells = [1, 1.2, 1.45, 1.7] as const;
const spent = 0.75;
for (let i = 0; i < cap; i++) {sacMesh.setColorAt(i, ramp[0] ?? new Color());}

/** The meshes that draw the bugs; add them to the scene once. */
export const bugMeshes = [...parts.meshes, sacMesh];

const position = new Vector3();
const body = new Matrix4();
const step = new Matrix4();
const sac = new Matrix4();
// The bug rears about a point under the back of its shell. It's built at a beetle's scale and drawn
// this much bigger, so it stands out from the harmless creatures at 640 × 360.
const pivot = -0.15;
const size = 1.35;

// Swells and lights a bug's sac on the body it was just posed on: brighter at each charge step,
// blinking at the last, spent just after a spit and pale while hit.
function poseSac(i: number, bug: Bug, charging: boolean): void
{
    const charge = charging ? 1 + Math.min(2, Math.floor((1 - Math.max(0, bug.reload) / tell) * 3)) : 0;
    const swell = bug.hold > 0 ? spent : swells[charge] ?? 1;
    sac.copy(body).multiply(step.makeTranslation(sacAt.x, sacAt.y, sacAt.z)).multiply(step.makeScale(swell, swell, swell));
    sacMesh.setMatrixAt(i, sac);
    const blink = charge === 3 && Math.floor(bug.reload * 15) % 2 === 0 ? 2 : charge;
    sacMesh.setColorAt(i, bug.flash > 0 ? hitTone : ramp[blink] ?? new Color());
}

/** Poses the live bugs `blend` of the way through the last step, rearing and glowing each sac as its spit nears. */
export function drawBugs(blend: number): void
{
    // One territory a frame is worked out ahead, so flying into new woods never holds a step up.
    const ahead = active && territoriesNearView(aheadMargin).find(([tx, ty]) => !sites.has(String(tx) + "," + String(ty)));
    if (ahead) {cachedSites(...ahead);}
    let shown = 0;
    for (const bug of active ? live.values() : [])
    {
        const { before } = bug;
        const x = before.x + (bug.x - before.x) * blend;
        const y = before.y + (bug.y - before.y) * blend;
        const turn = Math.atan2(Math.sin(bug.heading - before.heading), Math.cos(bug.heading - before.heading));
        const heading = before.heading + turn * blend;
        const rear = before.rear + (bug.rear - before.rear) * blend;
        snapToView(toScene(x, y, groundLevel(x, y), position));
        // A step's sway from side to side while it creeps.
        const sway = rear > 0 ? 0 : Math.sin(bug.walked * 40) * 0.08;
        body.makeTranslation(position.x, position.y, position.z)
            .multiply(step.makeRotationY(-heading))
            .multiply(step.makeScale(size, size, size))
            .multiply(step.makeTranslation(pivot, 0, 0))
            .multiply(step.makeRotationZ(rear * rearAngle))
            .multiply(step.makeRotationX(sway))
            .multiply(step.makeTranslation(-pivot, 0, 0));
        for (const mesh of parts.meshes) {mesh.setMatrixAt(shown, body);}
        parts.flashes.setX(shown, bug.flash > 0 ? 1 : 0);
        poseSac(shown++, bug, rear > 0 && bug.reload < tell);
    }
    parts.flashes.needsUpdate = true;
    for (const mesh of bugMeshes)
    {
        mesh.count = shown;
        mesh.instanceMatrix.needsUpdate = true;
    }
    if (sacMesh.instanceColor) {sacMesh.instanceColor.needsUpdate = true;}
}
