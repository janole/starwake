import { Color, CylinderGeometry, IcosahedronGeometry, InstancedMesh, Matrix4, MeshBasicMaterial, Quaternion, TorusGeometry, Vector3 } from "three";

import type { Hit, Strike, Target } from "./enemy-parts.ts";
import { enemyToughness, merge, outside, partMeshes, screenOffset } from "./enemy-parts.ts";
import { smoke } from "./explosions.ts";
import { pixelHeight, pixelWidth, screenOffsetToWorld, snapToView, toScene, viewBox, viewHeight, viewWidth, worldToScreen } from "./iso.ts";
import type { Role } from "./palette.ts";
import { color } from "./palette.ts";
import { seeded } from "./random.ts";
import type { Ship } from "./ship.ts";
import type { StructurePart } from "./structures.ts";
import { structureAt } from "./structures.ts";
import { toon } from "./toon.ts";
import { airAltitude, hash, heightCap, lotPitch, zoneAt } from "./world.ts";

// Rooftop turrets: the ground targets. Some colony buildings carry one on their highest roof,
// picked by the world's hash for the lot, so like the props they're a pure function of the
// world and nothing stores them. A turret tracks the ship with its barrel and lobs slow orbs up
// into the air layer; its violet ring glows up just before it fires, and the barrel holds still.
// It's hit by what the eye sees: a bolt whose screen position (at the air layer) passes over the
// turret's top on screen; three such hits destroy it. A destroyed turret leaves a smoking stub, and stays destroyed until
// the view has moved well away from it (as the ground chunk under it would be thrown away).

const share = 0.3;
const cap = 24;
const points = 300;
const hp = 3;
/** A turret's hit points and points at stage 1, for the field guide. */
export const turretStats = { hp, points } as const;
const colours: readonly Role[] = ["turretBody", "turretBarrel", "wreckDark"];
// In game pixels: the turret's top above its roof, and its radius on screen against bolts. The
// ring is about 13 px across, but the guns sit about 11 px either side of the ship's centre, so
// the radius reaches that far: a ship lined up dead on still lands both streams on it.
const top = 5;
const screenRadius = 11;
// A rocket bursts this near (tiles) the air-layer point over a turret's top.
const groundRadius = 0.45;
// Turrets this far outside the view (game pixels) are left out; destroyed ones are forgotten
// once this far out.
const margin = 24;
const forget = 600;
// Fire: the first orb after about a second in view, then every 3 s or so (sooner when tougher); the ring glows up
// over the last stretch before each. The barrel turns at most this fast (radians a second).
const firstShot = [1, 1.5] as const;
const fireEvery = [2.6, 3.6] as const;
const tell = 0.45;
const fireInset = 8;
const traverse = 2.5;
const flashSteps = 2;
// The narrowest roof (tiles) that holds a turret's pad, and the one wide enough to move it off-centre.
const minRoof = 0.9;
const roomyRoof = 1.6;
const wreckSmoke = 0.45;

const random = seeded(321);
const between = ([low, high]: readonly [number, number]): number => low + (high - low) * random();

/** Where a turret stands: the lot it's on, and its base on the roof (tiles, and game pixels up). */
interface Site {
    id: string;
    x: number;
    y: number;
    z: number;
}

interface Turret {
    site: Site;
    reload: number;
    /** The barrel's heading on screen, in the ship's convention. */
    aim: number;
    hp: number;
    flash: number;
}

// Sites per lot, as the world has them; a pure function, kept only so it isn't worked out every step.
const sites = new Map<string, Site | null>();
// Turrets near the view, in the order they came into it, and the ones destroyed (with where they stood).
const live = new Map<string, Turret>();
const destroyed = new Map<string, Site>();
let active = true;
let smokeClock = 0;

function covers(part: StructurePart, x: number, y: number, slack: number): boolean
{
    return Math.abs(x - part.x) <= part.width / 2 + slack && Math.abs(y - part.y) <= part.depth / 2 + slack;
}

// The highest wide flat roof among a lot's parts, under the cap.
function highestRoof(parts: readonly StructurePart[]): StructurePart | null
{
    let roof: StructurePart | null = null;
    for (const part of parts)
    {
        const height = part.z + part.height;
        if (part.shape !== "box" || part.width < minRoof || part.depth < minRoof || part.wall === "glow" || height > heightCap) {continue;}
        if (!roof || height > roof.z + roof.height) {roof = part;}
    }
    return roof;
}

// The turret on the lot whose first tile is (ax, ay), if it has one: on its highest wide flat roof,
// at the centre or (on a big roof) a quarter in, wherever no roof clutter stands.
function siteAt(ax: number, ay: number): Site | null
{
    if (zoneAt(ax + 1, ay + 1) !== "colony" || hash(ax, ay, 190) >= share) {return null;}
    const parts = structureAt(ax, ay)?.parts ?? [];
    const roof = highestRoof(parts);
    if (!roof) {return null;}
    const z = roof.z + roof.height;
    const roomy = Math.min(roof.width, roof.depth) >= roomyRoof;
    const spots = roomy ? [[0, 0], [0.25, 0.25], [-0.25, -0.25], [0.25, -0.25], [-0.25, 0.25]] as const : [[0, 0]] as const;
    for (const [u, v] of spots)
    {
        const [x, y] = [roof.x + u * roof.width, roof.y + v * roof.depth];
        if (parts.some(part => part !== roof && part.z + part.height > z - 0.5 && covers(part, x, y, 0.2))) {continue;}
        return { id: String(ax) + "," + String(ay), x, y, z };
    }
    return null;
}

function cachedSite(ax: number, ay: number): Site | null
{
    const key = String(ax) + "," + String(ay);
    let site = sites.get(key);
    if (site === undefined)
    {
        if (sites.size > 4000) {sites.clear();}
        site = siteAt(ax, ay);
        sites.set(key, site);
    }
    return site;
}

// Where a site's top shows on screen, in game pixels.
const topOnScreen = (site: Site): { x: number; y: number } => worldToScreen(site.x, site.y, site.z + top);

function offView(site: Site): number
{
    const screen = topOnScreen(site);
    return Math.max(-screen.x, screen.x - viewWidth, -screen.y, screen.y - viewHeight);
}

// Every site in or near the view, in a fixed order (row by row of lots).
function sitesNearView(): Site[]
{
    // Roofs show up to the cap above their ground point, so the box reaches that far further down.
    const box = viewBox(margin + heightCap);
    const found: Site[] = [];
    const first = (value: number): number => Math.floor((value - 1) / lotPitch) * lotPitch + 1;
    for (let ay = first(box.y0); ay <= box.y1; ay += lotPitch)
    {
        for (let ax = first(box.x0); ax <= box.x1; ax += lotPitch)
        {
            const site = cachedSite(ax, ay);
            if (site && offView(site) <= margin) {found.push(site);}
        }
    }
    return found;
}

/** A turret's gun: fires from a point in the air layer towards the ship. */
export type TurretShoot = (x: number, y: number, z: number, targetX: number, targetY: number) => void;

// Wakes the turrets coming near the view and lets go of those leaving it.
function wake(): void
{
    const near = new Set<string>();
    for (const site of sitesNearView())
    {
        if (destroyed.has(site.id)) {continue;}
        near.add(site.id);
        if (!live.has(site.id)) {live.set(site.id, { site, reload: between(firstShot) / enemyToughness(), aim: Math.PI / 2, hp: Math.round(hp * enemyToughness()), flash: 0 });}
    }
    for (const id of live.keys())
    {
        if (!near.has(id)) {live.delete(id);}
    }
}

// Turns a turret's barrel towards the ship (holding still during the tell, so the orb goes where it
// showed) and fires once its reload is up, while it's in view.
function aimAndFire(turret: Turret, ship: Ship, dt: number, shoot: TurretShoot | null): void
{
    turret.flash = Math.max(0, turret.flash - 1);
    const inView = outside(turret.site.x, turret.site.y, turret.site.z + top) <= -fireInset;
    if (!(inView && turret.reload < tell))
    {
        const towards = screenOffset(turret.site.x, turret.site.y, ship.x, ship.y);
        const offset = Math.atan2(towards.y * 2, towards.x) - turret.aim;
        const wrapped = Math.atan2(Math.sin(offset), Math.cos(offset));
        turret.aim += Math.sign(wrapped) * Math.min(Math.abs(wrapped), traverse * dt);
    }
    if (!inView) {return;}
    turret.reload -= dt;
    if (turret.reload > 0) {return;}
    turret.reload = between(fireEvery) / enemyToughness();
    // The orb starts where the turret's top shows, at the air layer's height: the point there
    // that the eye puts on top of the turret.
    const lift = screenOffsetToWorld(0, airAltitude - (turret.site.z + top));
    shoot?.(turret.site.x + lift.x, turret.site.y + lift.y, airAltitude, ship.x, ship.y);
}

// Destroyed turrets in view smoke now and then; those far from the view are forgotten.
function smokeWrecks(dt: number): void
{
    for (const [id, site] of destroyed)
    {
        if (offView(site) > forget) {destroyed.delete(id);}
    }
    smokeClock += dt;
    if (smokeClock < wreckSmoke) {return;}
    smokeClock = 0;
    for (const site of destroyed.values())
    {
        if (offView(site) <= 0) {smoke(site.x, site.y, site.z + 2);}
    }
}

/**
 * Wakes the turrets coming into view and lets go of those leaving it, turns each barrel towards the
 * ship and fires through `shoot` (null holds fire). Inactive (explore mode), there are none.
 */
export function updateTurrets(ship: Ship, dt: number, shoot: TurretShoot | null, on: boolean): void
{
    active = on;
    if (!on)
    {
        live.clear();
        return;
    }
    smokeWrecks(dt);
    wake();
    for (const turret of live.values()) {aimAndFire(turret, ship, dt, shoot);}
}

/**
 * Tests a bolt's path this step, at the air layer, against the turrets by what shows on screen: the
 * first whose top the bolt passes over within its radius loses a hit point, and is destroyed at none. Striking it is kept apart, so the nearest of several targets takes the bolt.
 */
export function strikeTurrets(x0: number, y0: number, x1: number, y1: number): Strike | null
{
    const from = worldToScreen(x0, y0, airAltitude);
    const to = worldToScreen(x1, y1, airAltitude);
    const [dx, dy] = [to.x - from.x, to.y - from.y];
    const length = Math.hypot(dx, dy);
    let struck: Turret | null = null;
    let first = Infinity;
    for (const turret of live.values())
    {
        const at = topOnScreen(turret.site);
        const along = length > 0 ? Math.max(0, Math.min(length, ((at.x - from.x) * dx + (at.y - from.y) * dy) / length)) : 0;
        const [cx, cy] = length > 0 ? [from.x + (dx / length) * along, from.y + (dy / length) * along] : [from.x, from.y];
        if (Math.hypot(at.x - cx, at.y - cy) <= screenRadius && along < first)
        {
            first = along;
            struck = turret;
        }
    }
    const turret = struck;
    if (!turret) {return null;}
    // How far along the ground path, for comparing with hits in the air.
    const ground = length > 0 ? (first / length) * Math.hypot(x1 - x0, y1 - y0) : 0;
    return { along: ground, apply: () => hurt(turret, 1) };
}

// Takes hit points off a turret and flashes it; at none left it's destroyed.
function hurt(turret: Turret, amount: number): Hit
{
    const { site } = turret;
    turret.flash = flashSteps;
    turret.hp -= amount;
    const killed = turret.hp <= 0;
    if (killed)
    {
        live.delete(site.id);
        destroyed.set(site.id, site);
    }
    return { kind: "turret", x: site.x, y: site.y, z: site.z + top, killed, points: killed ? points : 0, power: 1.3, colours };
}

/** The live turrets as rocket targets, each at the air-layer point that shows on top of it. */
export function turretTargets(): Target[]
{
    return [...live.values()].map(turret =>
    {
        const lift = screenOffsetToWorld(0, airAltitude - (turret.site.z + top));
        return { kind: "turret", x: turret.site.x + lift.x, y: turret.site.y + lift.y, radius: groundRadius, hurt: amount => hurt(turret, amount) };
    });
}

/** How many live turrets show inside the view. */
export function turretsInView(): number
{
    let count = 0;
    for (const turret of live.values())
    {
        if (offView(turret.site) <= 0) {count++;}
    }
    return count;
}

/** The live turret nearest a point within `within` tiles, as the world places them (for the checks). */
export function turretNear(x: number, y: number, within: number): Site | null
{
    let best: Site | null = null;
    let bestDistance = within;
    const first = (value: number): number => Math.floor((value - 1) / lotPitch) * lotPitch + 1;
    for (let ay = first(y - within); ay <= y + within; ay += lotPitch)
    {
        for (let ax = first(x - within); ax <= x + within; ax += lotPitch)
        {
            const site = cachedSite(ax, ay);
            const distance = site ? Math.hypot(site.x - x, site.y - y) : Infinity;
            if (site && !destroyed.has(site.id) && distance < bestDistance)
            {
                best = site;
                bestDistance = distance;
            }
        }
    }
    return best;
}

/** Forgets every destroyed turret and lets the live ones go, for a fresh run. */
export function clearTurrets(): void
{
    live.clear();
    destroyed.clear();
    smokeClock = 0;
}

/** The live turrets and the wrecks' smoke clock as plain data, for a checksum. */
export function turretStates(): object
{
    return { live: [...live.values()], smokeClock };
}

/** The destroyed turrets, for a saved scene. */
export function saveTurrets(): Site[]
{
    return structuredClone([...destroyed.values()]);
}

/** Puts back the destroyed turrets of a saved scene; the live ones wake again from the world. */
export function restoreTurrets(saved: readonly Site[] | undefined): void
{
    clearTurrets();
    for (const site of structuredClone(saved ?? [])) {destroyed.set(site.id, site);}
}

// The turret in scene units, its base at the origin on the roof: a squat pedestal under a low
// dome, a pale barrel pitched up that turns on its own, a flat violet ring round it on the roof,
// and for a destroyed one only a charred stub.
const unit = pixelWidth;
const pad = 1;
const body = merge([
    new CylinderGeometry(5 * unit, 5 * unit, 3 * pixelHeight, 10).translate(0, (pad + 1.5) * pixelHeight, 0),
    new IcosahedronGeometry(4 * unit, 1).scale(1, 0.6, 1).translate(0, (pad + 3) * pixelHeight, 0),
]);
const pitch = 0.6;
const barrel = new CylinderGeometry(1.6 * unit, 1.6 * unit, 11 * unit, 6).rotateZ(-Math.PI / 2).translate(5.5 * unit, 0, 0).rotateZ(pitch).translate(0, (pad + 3.5) * pixelHeight, 0);
const parts = partMeshes(cap, [
    [body, toon({ color: "turretBody" })],
    [barrel, toon({ color: "turretBarrel" })],
]);
const ringMesh = new InstancedMesh(new TorusGeometry(7.5 * unit, 1.4 * unit, 4, 16).rotateX(Math.PI / 2).translate(0, (pad + 0.4) * pixelHeight, 0), new MeshBasicMaterial(), cap);
const stubMesh = new InstancedMesh(new CylinderGeometry(4 * unit, 5 * unit, 2 * pixelHeight, 8).translate(0, (pad + 1) * pixelHeight, 0), toon({ color: "wreckDark" }), cap);
// A pale pad under every turret, live or destroyed, so it stands out on any roof like a target.
const padMesh = new InstancedMesh(new CylinderGeometry(9 * unit, 9 * unit, pad * pixelHeight, 12).translate(0, (pad / 2) * pixelHeight, 0), toon({ color: "turretPad" }), cap * 2);
const ramp = (["shotEnemy", "turretRingCharge", "shotEnemyPulse", "shotEnemyCore"] as const).map(role => new Color(color(role)));
for (const mesh of [ringMesh, stubMesh, padMesh])
{
    mesh.count = 0;
    mesh.frustumCulled = false;
}
for (let i = 0; i < cap; i++) {ringMesh.setColorAt(i, ramp[0] ?? new Color());}

/** The meshes that draw the turrets; add them to the scene once. */
export const turretMeshes = [...parts.meshes, ringMesh, stubMesh, padMesh];

const matrix = new Matrix4();
const position = new Vector3();
const yaw = new Quaternion();
const none = new Quaternion();
const up = new Vector3(0, 1, 0);
const one = new Vector3(1, 1, 1);

/** Poses the live turrets and the stubs of destroyed ones in view, glowing each ring as its shot nears. */
export function drawTurrets(): void
{
    let shown = 0;
    for (const turret of active ? live.values() : [])
    {
        if (shown >= cap) {break;}
        const { site } = turret;
        snapToView(toScene(site.x, site.y, site.z, position));
        ringMesh.setMatrixAt(shown, matrix.compose(position, none, one));
        padMesh.setMatrixAt(shown, matrix);
        parts.meshes[0]?.setMatrixAt(shown, matrix);
        const c = Math.cos(turret.aim);
        const s = Math.sin(turret.aim);
        parts.meshes[1]?.setMatrixAt(shown, matrix.compose(position, yaw.setFromAxisAngle(up, Math.atan2(c - s, c + s)), one));
        parts.flashes.setX(shown, turret.flash > 0 ? 1 : 0);
        const charge = turret.reload < tell && outside(site.x, site.y, site.z + top) <= -fireInset ? 1 + Math.min(2, Math.floor((1 - turret.reload / tell) * 3)) : 0;
        ringMesh.setColorAt(shown, ramp[charge] ?? ramp[0] ?? new Color());
        shown++;
    }
    parts.flashes.needsUpdate = true;
    for (const mesh of [...parts.meshes, ringMesh])
    {
        mesh.count = shown;
        mesh.instanceMatrix.needsUpdate = true;
    }
    if (ringMesh.instanceColor) {ringMesh.instanceColor.needsUpdate = true;}
    drawStubs(shown);
}

// The stubs of destroyed turrets in view, each on its pad (placed after the live turrets' pads).
function drawStubs(pads: number): void
{
    let stubs = 0;
    for (const site of active ? destroyed.values() : [])
    {
        if (stubs >= cap || offView(site) > margin) {continue;}
        snapToView(toScene(site.x, site.y, site.z, position));
        stubMesh.setMatrixAt(stubs, matrix.compose(position, none, one));
        padMesh.setMatrixAt(pads + stubs++, matrix);
    }
    stubMesh.count = stubs;
    padMesh.count = pads + stubs;
    for (const mesh of [stubMesh, padMesh]) {mesh.instanceMatrix.needsUpdate = true;}
}
