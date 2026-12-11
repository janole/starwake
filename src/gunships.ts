import { BoxGeometry, Color, CylinderGeometry, IcosahedronGeometry, InstancedMesh, Matrix4, MeshBasicMaterial, Quaternion, Vector3 } from "three";

import type { AirShadow } from "./air-shadows.ts";
import type { EnemyPose, Hit, Shoot, Strike, Target } from "./enemy-parts.ts";
import { closest, enemyToughness, merge, outside, partMeshes, screenOffset } from "./enemy-parts.ts";
import { smoke } from "./explosions.ts";
import { topSpeed } from "./flight.ts";
import { pixelHeight, pixelWidth, screenOffsetToWorld, snapToView, toScene } from "./iso.ts";
import type { Role } from "./palette.ts";
import { color } from "./palette.ts";
import { seeded } from "./random.ts";
import type { Ship } from "./ship.ts";
import { pushOut } from "./solids.ts";
import { toon } from "./toon.ts";
import { airAltitude } from "./world.ts";

// Gunships: big, slow brass catamarans that hold off at a distance, circling the ship, and fire
// three-way spreads from the muzzles on their nose, which glow up just before each volley. They
// take a dozen bolts, smoke once they're down to half, and go up in a big blast. They never bank.
// A stage's boss pair are gunships that never leave and take three times the bolts.

// Room for a stage's boss pair beside one that came earlier.
const cap = 3;
const hp = 12;
const bossHp = 3 * hp;
const points = 1000;
const colours: readonly Role[] = ["gunshipArmour", "gunshipDark", "gunshipArmour"];
const speed = 0.3 * topSpeed;
const turnRate = 0.7;
// It circles at about this screen distance from the ship, in game pixels, closing or backing off
// over the band either side.
const range = 130;
const band = 40;
// After this long it gives up and flies straight on out, dropped once this far outside the view.
const stay = [24, 30] as const;
const leaveMargin = 60;
const dropMargin = 260;
// Its hull in tiles, against bolts, solids and the ship ramming it; a ram knocks off a few hit points.
const hitRadius = 0.95;
const reach = 0.9;
const ramDamage = 4;
const flashSteps = 2;
const knock = 0.8;
const knockDrag = 6;
// Fire: the first volley after about a second in view, then every 2 s or so, three orbs fanned
// this many radians apart; the muzzles glow up over the last stretch before each.
const firstShot = [1, 1.4] as const;
const fireEvery = [1.8, 2.4] as const;
const fan = 0.3;
const tell = 0.4;
const fireInset = 8;
// Smoke puffs from a damaged hull, a few a second.
const smokeEvery = 0.12;
const shadowRadius = 0.6;

const random = seeded(311);
const between = ([low, high]: readonly [number, number]): number => low + (high - low) * random();

/** One gunship in the air, as a saved scene holds it. */
export interface Gunship {
    x: number;
    y: number;
    px: number;
    py: number;
    angle: number;
    pangle: number;
    /** 1 circles clockwise round the ship, -1 the other way. */
    orbit: number;
    age: number;
    stay: number;
    hp: number;
    /** The hit points it started with; it smokes from half of them. */
    fullHp?: number;
    /** Tougher gunships fly faster, as a multiple of the base speed. */
    pace?: number;
    boss?: boolean;
    flash: number;
    kx: number;
    ky: number;
    reload: number;
    puff: number;
}

const gunships: Gunship[] = [];

// The gunship in scene units, nose along +X: a wide slab hull, an engine pod on an outrigger
// either side with a dark gap between (the catamaran look), a red exhaust at the back of each
// pod, a low bridge aft and three stub muzzles fanned on the nose.
const unit = pixelWidth * 1.5;
const height = pixelHeight * 1.5;
const podSide = 14;
const pod = (side: number): CylinderGeometry => new CylinderGeometry(3.5 * unit, 3.5 * unit, 14 * unit, 8).rotateZ(Math.PI / 2).translate(-3 * unit, 0, side * podSide * unit);
const exhaust = (side: number): CylinderGeometry => new CylinderGeometry(3 * unit, 3 * unit, 1.5 * unit, 8).rotateZ(Math.PI / 2).translate(-10.6 * unit, 0, side * podSide * unit);
const armour = merge([
    new BoxGeometry(26 * unit, 7 * height, 12 * unit),
    new BoxGeometry(5 * unit, 2 * height, podSide * 2 * unit).translate(-3 * unit, 0, 0),
    new IcosahedronGeometry(4 * unit, 1).scale(1.3, 0.6, 1).translate(-7 * unit, 4 * height, 0),
]);
const pods = merge([pod(1), pod(-1)]);
const exhausts = merge([exhaust(1), exhaust(-1)]);
const muzzle = (turn: number): CylinderGeometry => new CylinderGeometry(1.8 * unit, 1.8 * unit, 4 * unit, 6).rotateZ(Math.PI / 2).translate(15 * unit, 0, 0).rotateY(turn);
const muzzles = merge([muzzle(fan), muzzle(0), muzzle(-fan)]);

const parts = partMeshes(cap, [
    [armour, toon({ color: "gunshipArmour" })],
    [pods, toon({ color: "gunshipDark" })],
    [exhausts, toon({ color: "gunshipExhaust", emissive: "gunshipExhaust" })],
]);
// The muzzles glow in steps from dim to white-hot before a volley, so they draw unlit, coloured per instance.
const glowMesh = new InstancedMesh(muzzles, new MeshBasicMaterial(), cap);
glowMesh.count = 0;
glowMesh.frustumCulled = false;
const ramp = (["gunshipMuzzle", "shotEnemy", "shotEnemyPulse", "shotEnemyCore"] as const).map(role => new Color(color(role)));
for (let i = 0; i < cap; i++) {glowMesh.setColorAt(i, ramp[0] ?? new Color());}

/** The meshes that draw the gunships; add them to the scene once. */
export const gunshipMeshes = [...parts.meshes, glowMesh];

/** Puts a gunship into the world at a pose; it closes in from there. Ignored at the cap. */
export function spawnGunship(pose: EnemyPose): void
{
    if (gunships.length >= cap) {return;}
    const angle = pose.angle ?? 0;
    gunships.push({
        x: pose.x, y: pose.y, px: pose.x, py: pose.y, angle, pangle: angle,
        orbit: random() < 0.5 ? 1 : -1,
        age: 0, stay: between(stay), flash: 0, kx: 0, ky: 0,
        hp: pose.boss ? gunshipBossHp() : Math.round(hp * enemyToughness()),
        fullHp: pose.boss ? gunshipBossHp() : Math.round(hp * enemyToughness()),
        pace: enemyToughness(),
        boss: pose.boss ?? false,
        reload: between(firstShot) / enemyToughness(), puff: 0,
    });
}

// The heading it wants: round the ship at its range, closing or backing off towards it; straight on once it leaves.
function wantedAngle(gunship: Gunship, ship: Ship): number
{
    if (!gunship.boss && gunship.age >= gunship.stay) {return gunship.angle;}
    const towards = screenOffset(gunship.x, gunship.y, ship.x, ship.y);
    const distance = Math.hypot(towards.x, towards.y) || 1;
    const radial = Math.max(-1, Math.min(1, (distance - range) / band));
    const [ux, uy] = [towards.x / distance, towards.y / distance];
    const wx = ux * radial - uy * gunship.orbit * 0.8;
    const wy = uy * radial + ux * gunship.orbit * 0.8;
    return Math.atan2(wy * 2, wx);
}

function fly(gunship: Gunship, ship: Ship, dt: number): void
{
    const offset = Math.atan2(Math.sin(wantedAngle(gunship, ship) - gunship.angle), Math.cos(wantedAngle(gunship, ship) - gunship.angle));
    gunship.angle += Math.sign(offset) * Math.min(Math.abs(offset), turnRate * dt);
    const hx = Math.cos(gunship.angle);
    const hy = Math.sin(gunship.angle) / 2;
    const h = Math.hypot(hx, hy);
    const pace = speed * (gunship.pace ?? 1);
    const move = screenOffsetToWorld((hx / h) * pace * dt, (hy / h) * pace * dt);
    gunship.x += move.x + gunship.kx * dt;
    gunship.y += move.y + gunship.ky * dt;
    pushOut(gunship, reach);
    const drag = Math.exp(-knockDrag * dt);
    gunship.kx *= drag;
    gunship.ky *= drag;
}

/** Moves every gunship one step, smokes the damaged ones and fires three-orb volleys at the ship through `shoot` (null holds fire). */
export function updateGunships(ship: Ship, dt: number, shoot: Shoot | null): void
{
    for (let i = gunships.length - 1; i >= 0; i--)
    {
        const gunship = gunships[i];
        if (!gunship) {continue;}
        Object.assign(gunship, { px: gunship.x, py: gunship.y, pangle: gunship.angle });
        gunship.flash = Math.max(0, gunship.flash - 1);
        fly(gunship, ship, dt);
        gunship.age += dt;
        if (gunship.hp <= (gunship.fullHp ?? hp) / 2)
        {
            gunship.puff -= dt;
            if (gunship.puff <= 0)
            {
                gunship.puff = smokeEvery;
                smoke(gunship.x, gunship.y, airAltitude + 4);
            }
        }
        const out = outside(gunship.x, gunship.y, airAltitude);
        if (!gunship.boss && (out > dropMargin || (gunship.age >= gunship.stay && out > leaveMargin)))
        {
            gunships.splice(i, 1);
            continue;
        }
        if (out > -fireInset) {continue;}
        gunship.reload -= dt;
        if (gunship.reload > 0) {continue;}
        gunship.reload = between(fireEvery) / enemyToughness();
        for (const turn of shoot ? [-fan, 0, fan] : []) {shoot?.(gunship.x, gunship.y, airAltitude, ship.x, ship.y, turn);}
    }
}

// Takes hit points off a gunship and reports it; at none left it's gone.
function damage(index: number, gunship: Gunship, amount: number, ux: number, uy: number): Hit
{
    gunship.hp -= amount;
    gunship.flash = flashSteps;
    gunship.kx += ux * knock;
    gunship.ky += uy * knock;
    const killed = gunship.hp <= 0;
    if (killed) {gunships.splice(index, 1);}
    return { kind: "gunship", x: gunship.x - ux * (killed ? 0 : hitRadius * 0.7), y: gunship.y - uy * (killed ? 0 : hitRadius * 0.7), z: airAltitude, killed, points: killed ? points : 0, power: 3, colours, boss: gunship.boss };
}

/** The gunship a bolt's path this step crosses first; striking it takes a hit point. */
export function strikeGunships(x0: number, y0: number, x1: number, y1: number): Strike | null
{
    let struck = -1;
    let first = Infinity;
    gunships.forEach((gunship, i) =>
    {
        const { along, distance } = closest(x0, y0, x1, y1, gunship.x, gunship.y);
        if (distance <= hitRadius && along < first)
        {
            first = along;
            struck = i;
        }
    });
    const gunship = gunships[struck];
    if (!gunship) {return null;}
    const length = Math.hypot(x1 - x0, y1 - y0) || 1;
    return { along: first, apply: () => damage(gunships.indexOf(gunship), gunship, 1, (x1 - x0) / length, (y1 - y0) / length) };
}

/** The first gunship touching a circle of `reach` tiles round a point, as the ship rams it: it loses a few hit points, and is gone at none. */
export function ramGunships(x: number, y: number, reach: number): Hit | null
{
    const index = gunships.findIndex(gunship => Math.hypot(gunship.x - x, gunship.y - y) <= hitRadius + reach);
    const gunship = gunships[index];
    if (!gunship) {return null;}
    const distance = Math.hypot(gunship.x - x, gunship.y - y) || 1;
    return damage(index, gunship, ramDamage, (gunship.x - x) / distance, (gunship.y - y) / distance);
}

/** The gunships as rocket targets. */
export function gunshipTargets(): Target[]
{
    return gunships.map(gunship => ({ kind: "gunship", x: gunship.x, y: gunship.y, radius: hitRadius, hurt: (amount, ux, uy) => damage(gunships.indexOf(gunship), gunship, amount, ux, uy) }));
}

/** How many gunships are alive. */
export function gunshipCount(): number
{
    return gunships.length;
}

/** How many stage boss gunships are alive. */
export function bossCount(): number
{
    return gunships.filter(gunship => gunship.boss).length;
}

/** The hit points a boss gunship starts with at the toughness now. */
export function gunshipBossHp(): number
{
    return Math.round(bossHp * enemyToughness());
}

/** The hit points the stage boss gunships alive have left between them. */
export function bossGunshipHp(): number
{
    return gunships.reduce((sum, gunship) => sum + (gunship.boss ? Math.max(0, gunship.hp) : 0), 0);
}

/** How many gunships show inside the view. */
export function gunshipsInView(): number
{
    return gunships.filter(gunship => outside(gunship.x, gunship.y, airAltitude) <= 0).length;
}

/** Where the gunships are, for the camera's threat lean. */
export function gunshipSpots(): readonly { x: number; y: number; angle: number }[]
{
    return gunships;
}

/** Removes every gunship. */
export function clearGunships(): void
{
    gunships.length = 0;
}

/** The gunships, for a saved scene. */
export type SavedGunships = Gunship[];

/** A copy of the gunships, for a saved scene. */
export function saveGunships(): SavedGunships
{
    return structuredClone(gunships);
}

/** Puts the gunships back as a saved scene had them; a scene from before gunships has none. */
export function restoreGunships(saved: SavedGunships | undefined): void
{
    gunships.splice(0, gunships.length, ...structuredClone(saved ?? []));
}

const matrix = new Matrix4();
const position = new Vector3();
const yaw = new Quaternion();
const up = new Vector3(0, 1, 0);
const one = new Vector3(1, 1, 1);

/** Poses every gunship `blend` of the way through the last step, glows its muzzles as a volley nears, and adds a blob shadow for each. */
export function drawGunships(blend: number, shadows: AirShadow[]): void
{
    gunships.forEach((gunship, i) =>
    {
        const turn = Math.atan2(Math.sin(gunship.angle - gunship.pangle), Math.cos(gunship.angle - gunship.pangle));
        const angle = gunship.pangle + turn * blend;
        const [x, y] = [gunship.px + (gunship.x - gunship.px) * blend, gunship.py + (gunship.y - gunship.py) * blend];
        snapToView(toScene(x, y, airAltitude, position));
        shadows.push({ x, y, radius: shadowRadius, key: gunship });
        const c = Math.cos(angle);
        const s = Math.sin(angle);
        matrix.compose(position, yaw.setFromAxisAngle(up, Math.atan2(c - s, c + s)), one);
        for (const mesh of gunshipMeshes) {mesh.setMatrixAt(i, matrix);}
        parts.flashes.setX(i, gunship.flash > 0 ? 1 : 0);
        // Three steps up to white-hot over the tell, dim the rest of the time.
        const charge = gunship.reload < tell && outside(gunship.x, gunship.y, airAltitude) <= -fireInset ? 1 + Math.min(2, Math.floor((1 - gunship.reload / tell) * 3)) : 0;
        glowMesh.setColorAt(i, ramp[charge] ?? ramp[0] ?? new Color());
    });
    parts.flashes.needsUpdate = true;
    for (const mesh of gunshipMeshes)
    {
        mesh.count = gunships.length;
        mesh.instanceMatrix.needsUpdate = true;
    }
    if (glowMesh.instanceColor) {glowMesh.instanceColor.needsUpdate = true;}
}
