import type { BufferGeometry } from "three";
import { BoxGeometry, CircleGeometry, Color, CylinderGeometry, InstancedMesh, Matrix4, MeshBasicMaterial, Quaternion, Vector3 } from "three";

import type { AirShadow } from "./air-shadows.ts";
import type { EnemyPose, Hit, Shoot, Strike, Target } from "./enemy-parts.ts";
import { closest, enemyToughness, merge, outside, partMeshes, screenOffset } from "./enemy-parts.ts";
import { topSpeed } from "./flight.ts";
import { isPortrait, pixelHeight, pixelWidth, playCentre, screenOffsetToWorld, snapToView, toScene, viewWidth, worldToScreen } from "./iso.ts";
import { aimRims, painted, paintedToon, rimmed } from "./painted.ts";
import type { Role } from "./palette.ts";
import { color } from "./palette.ts";
import { seeded } from "./random.ts";
import type { Ship } from "./ship.ts";
import { trailGap, trailSmoke } from "./smoke.ts";
import { pushOut } from "./solids.ts";
import { airAltitude } from "./world.ts";

// Gunships: big, slow brass catamarans that hold off at a distance, circling the ship, and fire
// three-way spreads from the muzzles on their nose, which glow up just before each volley. They
// take a dozen bolts, smoke once they're down to half, and go up in a big blast. They never bank.
// A stage's boss pair are gunships that never leave and take three times the bolts. Until it leaves,
// a gunship keeps near the view: the edge pulls it back, and off screen it turns hard and hurries.

// Room for a stage's boss pair beside one that came earlier.
const cap = 3;
const hp = 12;
const bossHp = 3 * hp;
const points = 1000;
const colours: readonly Role[] = ["gunshipArmour", "gunshipDark", "gunshipArmourLight"];
const speed = 0.3 * topSpeed;
/** A gunship's hit points (alone and in the boss pair) and points at stage 1, and its speed in screen pixels a second, for the field guide. */
export const gunshipStats = { hp, bossHp, points, speed } as const;
const turnRate = 0.7;
// Near the view's edge it is pulled back towards the middle, from this many game pixels inside the
// edge, harder (with the square) the further out. Once outside, or turned well away from where it
// wants to go, it turns this much faster and slows while it turns, so a trip off screen stays short.
const edgeMargin = 56;
const edgePull = 2.5;
const hardTurnRate = 2.6;
const hardTurn = Math.PI / 3;
const turnSlow = 0.5;
// Out of sight it hurries back, up to this many times its speed this many game pixels out.
const catchUp = 3;
const catchUpAt = 60;
// It circles at about this screen distance from the ship, in game pixels, closing or backing off
// over the band either side.
const range = 130;
const band = 40;
// Gunships steer away from each other inside this screen distance, in game pixels, harder the
// closer, and are pushed apart outright below this many tiles, so two never stack.
const apart = 140;
const shove = 2.5;
const leastGap = 2.4;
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
// Smoke from one pod of a damaged hull: every 0.2 s at half its hit points, every 0.08 s from a fifth down.
const smokeEvery = [0.08, 0.2] as const;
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

// The gunship in its own units (scaled into the scene by its matrix), nose along +X, y up, z to
// its right: a unit across or along is two texels of the frame at most, a unit up two texels. A
// brass shell over a dark keel, its prow tapering to a dark backing for three sleeved muzzles; a
// squat bridge aft (a shaded pad, a dark pedestal and visor, a light roof); an octagonal engine pod
// on an outrigger either side with a dark gap between (the catamaran look), each with a brass cover
// and band, lighter collars, a dark intake and a red exhaust ring round a warm core at the back.
const unit = pixelWidth * 1.5;
const height = pixelHeight * 1.5;
const podSide = 14;
// A unit up spans more scene than one across, so round things are squashed by this in y.
const round = unit / height;
const box = (x: number, y: number, z: number, at: readonly [number, number, number]): BufferGeometry => new BoxGeometry(x, y, z).translate(...at);
// An eight-sided prism with flat faces top, bottom and sides, `long` along x, flat-shaded.
function octagon(radius: number, long: number, at: readonly [number, number, number], squash = round): BufferGeometry
{
    const shape = new CylinderGeometry(radius / Math.cos(Math.PI / 8), radius / Math.cos(Math.PI / 8), long, 8).rotateY(Math.PI / 8).rotateZ(Math.PI / 2).scale(1, squash, 1).translate(...at).toNonIndexed();
    shape.computeVertexNormals();
    return shape;
}
// An octagonal block standing up, `x` by `z` across, flat-shaded: the bridge's clipped tiers.
function tier(x: number, tall: number, z: number, at: readonly [number, number, number]): BufferGeometry
{
    const shape = new CylinderGeometry(0.5 / Math.cos(Math.PI / 8), 0.5 / Math.cos(Math.PI / 8), tall, 8).rotateY(Math.PI / 8).scale(x, 1, z).translate(...at).toNonIndexed();
    shape.computeVertexNormals();
    return shape;
}
// The prow: 6 long from x = 7, narrowing from 12 to 10 across and its top dropping 1.
function prow(): BufferGeometry
{
    const shape = new BoxGeometry(6, 5, 12);
    const position = shape.getAttribute("position");
    for (let i = 0; i < position.count; i++)
    {
        if (position.getX(i) <= 0) {continue;}
        position.setZ(i, (position.getZ(i) * 10) / 12);
        if (position.getY(i) > 0) {position.setY(i, position.getY(i) - 1);}
    }
    shape.computeVertexNormals();
    return shape.translate(10, 0.5, 0);
}
const pod = (side: number, radius: number, x0: number, x1: number): BufferGeometry => octagon(radius, x1 - x0, [(x0 + x1) / 2, 0, side * podSide]);
// The big shapes, which carry the contour.
const outline = {
    keel: box(24, 2, 10, [-1, -2.5, 0]),
    shell: box(18, 5, 12, [-2, 0.5, 0]),
    prow: prow(),
    stern: box(2, 3, 10, [-12, -0.5, 0]),
    bridge: tier(8, 2.5, 7, [-7, 5, 0]),
    pods: [-1, 1].map(side => pod(side, 3.25, -11.35, 4)),
    outriggers: box(5, 2, podSide * 2, [-3, 0, 0]),
};
const sides = [-1, 1] as const;
const body = painted([
    ["gunshipArmour", [outline.shell, ...sides.map(side => box(9, 1, 4, [2.5, 3.5, side * 3])), ...sides.map(side => box(8, 1, 4, [-2, 2.75, side * podSide])), ...sides.map(side => pod(side, 3.5, -6, -3))]],
    ["gunshipArmourShade", [outline.prow, tier(11, 0.5, 10, [-7, 3.25, 0])]],
    ["gunshipArmourLight", [tier(8, 0.5, 7, [-7, 6.25, 0]), ...sides.map(side => box(5, 0.5, 2, [-3, 1.25, side * 8.5]))]],
    ["gunshipDark", [outline.keel, outline.outriggers, tier(9, 1.5, 8, [-7, 4.25, 0]), ...sides.map(side => pod(side, 3.25, -9, 3))]],
    ["gunshipDarkLight", [outline.stern, tier(8, 1, 7, [-7, 5.5, 0]), ...sides.flatMap(side => [pod(side, 3.5, -10, -8), pod(side, 3.5, 2, 4)])]],
    ["gunshipDarkDeep", [box(12, 0.5, 2, [4, 3.25, 0]), box(1, 4, 10, [13.5, 0.5, 0]), ...sides.flatMap(side => [pod(side, 3.25, -11.35, -10), pod(side, 2.25, 4, 4.25)])]],
]);
// The muzzles: dark sleeves on the nose, fanned, with a glowing tip each that lights before a volley.
const fanned = (shape: BufferGeometry, turn: number): BufferGeometry => shape.rotateY(turn);
const sleeves = [fan, 0, -fan].map(turn => fanned(octagon(1.8, 3, [14.5, 0.5, 0]), turn));
const tips = merge([fan, 0, -fan].map(turn => fanned(octagon(1.4, 1, [16.5, 0.5, 0]), turn)));
// The exhausts: a red ring round a warm core, just behind each pod's dark housing.
const exhaustDisc = (radius: number, side: number, x: number): BufferGeometry => new CircleGeometry(radius, 8, Math.PI / 8).rotateY(-Math.PI / 2).scale(1, round, 1).translate(x, 0, side * podSide);
const exhausts = painted([
    ["gunshipExhaust", sides.map(side => exhaustDisc(2.5, side, -11.4))],
    ["gunshipExhaustCore", sides.map(side => exhaustDisc(1.25, side, -11.45))],
]);

const parts = partMeshes(cap, [[merge([body, painted([["gunshipDark", sleeves]])]), paintedToon()]]);
const exhaustMesh = new InstancedMesh(exhausts, new MeshBasicMaterial({ vertexColors: true }), cap);
exhaustMesh.count = 0;
exhaustMesh.frustumCulled = false;
// The muzzle tips glow in steps from dim to white-hot before a volley, so they draw unlit, coloured per instance.
const glowMesh = new InstancedMesh(tips, new MeshBasicMaterial(), cap);
glowMesh.count = 0;
glowMesh.frustumCulled = false;
const ramp = (["gunshipMuzzle", "shotEnemy", "shotEnemyPulse", "shotEnemyCore"] as const).map(role => new Color(color(role)));
for (let i = 0; i < cap; i++) {glowMesh.setColorAt(i, ramp[0] ?? new Color());}
const rim = rimmed(parts.meshes[0], [outline.keel, outline.shell, outline.prow, outline.stern, outline.bridge, ...outline.pods, outline.outriggers]);

/** The meshes that draw the gunships; add them to the scene once. */
export const gunshipMeshes = [...parts.meshes, exhaustMesh, glowMesh, rim];

/** Puts a gunship into the world at a pose; it closes in from there. Ignored at the cap. */
export function spawnGunship(pose: EnemyPose): void
{
    if (gunships.length >= cap) {return;}
    const angle = pose.angle ?? 0;
    gunships.push({
        x: pose.x, y: pose.y, px: pose.x, py: pose.y, angle, pangle: angle,
        // A boss pair circle the same way, so they follow each other round rather than meet head-on.
        orbit: (pose.boss ? gunships.find(other => other.boss)?.orbit : undefined) ?? (random() < 0.5 ? 1 : -1),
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
    const radial = Math.max(-1, Math.min(1, (distance - (isPortrait() ? 96 : range)) / band));
    const [ux, uy] = [towards.x / distance, towards.y / distance];
    let wx = ux * radial - uy * gunship.orbit * 0.8;
    let wy = uy * radial + ux * gunship.orbit * 0.8;
    for (const other of gunships)
    {
        if (other === gunship) {continue;}
        const away = screenOffset(other.x, other.y, gunship.x, gunship.y);
        const gap = Math.hypot(away.x, away.y);
        if (gap >= apart) {continue;}
        const push = (shove * (1 - gap / apart)) / (gap || 1);
        wx += (gap > 0 ? away.x : 1) * push;
        wy += (gap > 0 ? away.y : 0) * push;
    }
    const pull = edgePull * Math.max(0, (outside(gunship.x, gunship.y, airAltitude) + (isPortrait() ? 20 : 0)) / edgeMargin + 1) ** 2;
    if (pull > 0)
    {
        const screen = worldToScreen(gunship.x, gunship.y, airAltitude);
        const [cx, cy] = [viewWidth / 2 - screen.x, playCentre - screen.y];
        const centre = Math.hypot(cx, cy) || 1;
        wx += (cx / centre) * pull;
        wy += (cy / centre) * pull;
    }
    return Math.atan2(wy * 2, wx);
}

function fly(gunship: Gunship, ship: Ship, dt: number): void
{
    const wanted = wantedAngle(gunship, ship);
    const offset = Math.atan2(Math.sin(wanted - gunship.angle), Math.cos(wanted - gunship.angle));
    const leaving = !gunship.boss && gunship.age >= gunship.stay;
    const out = leaving ? 0 : outside(gunship.x, gunship.y, airAltitude);
    const hard = !leaving && (Math.abs(offset) > hardTurn || out > 0);
    gunship.angle += Math.sign(offset) * Math.min(Math.abs(offset), (hard ? hardTurnRate : turnRate) * dt);
    const hx = Math.cos(gunship.angle);
    const hy = Math.sin(gunship.angle) / 2;
    const h = Math.hypot(hx, hy);
    const pace = speed * (gunship.pace ?? 1) * (hard ? turnSlow + (1 - turnSlow) * Math.max(0, Math.cos(offset)) : 1)
        * (1 + (catchUp - 1) * Math.min(1, Math.max(0, out) / catchUpAt));
    const move = screenOffsetToWorld((hx / h) * pace * dt, (hy / h) * pace * dt);
    gunship.x += move.x + gunship.kx * dt;
    gunship.y += move.y + gunship.ky * dt;
    pushOut(gunship, reach);
    const drag = Math.exp(-knockDrag * dt);
    gunship.kx *= drag;
    gunship.ky *= drag;
}

// Pushes any two gunships closer than the least gap apart, half each, then out of solids again,
// a few rounds so three in a row settle too; solids win where both can't hold.
const apartRounds = 3;
function keepApart(): void
{
    for (let round = 0; round < apartRounds; round++)
    {
        gunships.forEach((one, i) =>
        {
            for (const other of gunships.slice(i + 1))
            {
                const [dx, dy] = [other.x - one.x, other.y - one.y];
                const gap = Math.hypot(dx, dy);
                if (gap >= leastGap) {continue;}
                const [ux, uy] = gap > 0 ? [dx / gap, dy / gap] : [1, 0];
                const half = (leastGap - gap) / 2;
                Object.assign(one, { x: one.x - ux * half, y: one.y - uy * half });
                Object.assign(other, { x: other.x + ux * half, y: other.y + uy * half });
            }
        });
        for (const gunship of gunships) {pushOut(gunship, reach);}
    }
}

const smokeYaw = new Quaternion();
const smokeAt = new Vector3();

// A gunship down to half its hit points trails smoke from its right pod, the thicker the lower it gets.
function smokeIfDamaged(gunship: Gunship, dt: number): void
{
    const left = gunship.hp / (gunship.fullHp ?? hp);
    if (left > 0.5) {return;}
    gunship.puff -= dt;
    if (gunship.puff > 0) {return;}
    const [often, seldom] = smokeEvery;
    gunship.puff = trailGap(often + (seldom - often) * Math.min(1, Math.max(0, (left - 0.2) / 0.3)));
    const c = Math.cos(gunship.angle);
    const s = Math.sin(gunship.angle);
    smokeAt.set(-4 * unit, 0, podSide * unit).applyQuaternion(smokeYaw.setFromAxisAngle(up, Math.atan2(c - s, c + s)));
    trailSmoke(gunship.x + smokeAt.x, gunship.y + smokeAt.z, airAltitude + 4);
}

/** Moves every gunship one step, smokes the damaged ones and fires three-orb volleys at the ship through `shoot` (null holds fire). */
export function updateGunships(ship: Ship, dt: number, shoot: Shoot | null): void
{
    for (const gunship of gunships)
    {
        Object.assign(gunship, { px: gunship.x, py: gunship.y, pangle: gunship.angle });
        gunship.flash = Math.max(0, gunship.flash - 1);
        fly(gunship, ship, dt);
        gunship.age += dt;
    }
    keepApart();
    for (let i = gunships.length - 1; i >= 0; i--)
    {
        const gunship = gunships[i];
        if (!gunship) {continue;}
        smokeIfDamaged(gunship, dt);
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
const scale = new Vector3(unit, height, unit);

/** Poses every gunship `blend` of the way through the last step, glows its muzzles as a volley nears, and adds a blob shadow for each. */
export function drawGunships(blend: number, shadows: AirShadow[]): void
{
    aimRims();
    gunships.forEach((gunship, i) =>
    {
        const turn = Math.atan2(Math.sin(gunship.angle - gunship.pangle), Math.cos(gunship.angle - gunship.pangle));
        const angle = gunship.pangle + turn * blend;
        const [x, y] = [gunship.px + (gunship.x - gunship.px) * blend, gunship.py + (gunship.y - gunship.py) * blend];
        snapToView(toScene(x, y, airAltitude, position));
        shadows.push({ x, y, radius: shadowRadius, key: gunship });
        const c = Math.cos(angle);
        const s = Math.sin(angle);
        matrix.compose(position, yaw.setFromAxisAngle(up, Math.atan2(c - s, c + s)), scale);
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
