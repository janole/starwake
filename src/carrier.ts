import type { BufferGeometry } from "three";
import { BoxGeometry, Color, CylinderGeometry, InstancedMesh, Matrix4, MeshBasicMaterial, Quaternion, Vector3 } from "three";

import type { AirShadow } from "./air-shadows.ts";
import type { Boss } from "./bosses.ts";
import { sendGroup } from "./enemies.ts";
import type { Hit, Shoot, Strike, Target } from "./enemy-parts.ts";
import { closest, enemyToughness, merge, partMeshes } from "./enemy-parts.ts";
import { smoke } from "./explosions.ts";
import { pixelHeight, pixelWidth, screenOffsetToWorld, screenToWorld, snapToView, toScene, viewHeight, viewWidth, worldOffsetToScreen, worldToScreen } from "./iso.ts";
import type { Role } from "./palette.ts";
import { color } from "./palette.ts";
import type { Pattern } from "./paths.ts";
import type { Ship } from "./ship.ts";
import { toon } from "./toon.ts";
import { airAltitude } from "./world.ts";

// Stage 2's boss: a big, slow armoured hauler that settles in the top half of the view and drifts
// from side to side. Its two launch bays on the deck take turns: one glows up (the tell), its doors
// slide open and a wave of drones peels out of it on a flight pattern. Each bay is a weak point with
// its own hit points; a destroyed bay stops launching and smokes. Between launches the broadside
// guns on its front edge fire slow fans of orbs. Its phases follow the bays, not its health: with
// one bay left it launches faster; with none, the shutters over its core slide open, the core
// takes hits, and the carrier speeds up and fires rings of orbs. Bolts pass over the rest of the
// hull; the shut core sparks them off. Ramming the hull hurts the ship.

/** One launch bay: its hit points, its cycle (shut, glowing before it opens, open), and its smoke. */
interface Bay {
    hp: number;
    full: number;
    /** Seconds it has been open, -1 while shut. */
    open: number;
    /** Whether its wave has left this opening. */
    launched: boolean;
    flash: number;
    puff: number;
}

/** The carrier as a saved scene holds it. */
interface Carrier {
    x: number;
    y: number;
    px: number;
    py: number;
    age: number;
    /** Seconds along its side-to-side drift, run faster once its core is open. */
    drift: number;
    /** Whether it has reached its drift once; it holds fire and launches nothing before. */
    settled: boolean;
    bays: [Bay, Bay];
    /** The bay that opens next, and seconds until it does. */
    next: number;
    launch: number;
    launches: number;
    core: { hp: number; full: number; flash: number };
    /** How far open the core's shutters are, 0 to 1. */
    shutters: number;
    reload: number;
    volleys: number;
}

let carrier: Carrier | null = null;

// Its parts as offsets from its centre on screen, in game pixels (y down) at its height: the bays
// sit on the deck at either end, the core between them, the guns on the front edge.
const bayOffsets = [-36, 36] as const;
const deckTop = 7;
const coreTop = 5;
const gunOffsets = [-58, -32, 32, 58] as const;
const gunDrop = 13;
// Hit circles in tiles: the bays and the core, and the hull (against the ship ramming it) as
// circles along its length, this many pixels apart.
const partRadius = 0.55;
const hullRadius = 0.95;
const hullSpots = [-52, -26, 0, 26, 52] as const;
// Hit points (times the toughness) and points for each bay and the core.
const bayHp = 40;
const coreHp = 60;
const bayPoints = 1500;
const corePoints = 5000;
const flashSteps = 2;
const colours: readonly Role[] = ["carrierArmour", "carrierPlate", "carrierStripe"];
// It drifts round a point this far down the view, swinging this far either side and a little up
// and down, at up to this many game pixels a second (faster entering, faster with its core open).
const homeY = 74;
const swingX = 110;
const swingY = 12;
const driftRate = 0.22;
const cruise = 40;
const entering = 90;
const coreRush = 1.9;
const settleDistance = 16;
// Launches: the first this long after it settles, then one every so often from the bays in turn
// (faster with one left); the bay glows over the tell before it opens, launches a little after,
// and shuts again.
const firstLaunch = 2.5;
const launchEvery = [7, 4.5] as const;
const tell = 1.3;
const launchAt = 0.35;
const openFor = 1.6;
const doorSlide = 0.4;
const waveSize = 4;
const waveShare = 0.55;
const patterns: readonly Pattern[] = ["swoop", "s-curve", "loop"];
// Guns: a fan of slow orbs from one side's pair, the other side's next, while no bay is busy; with
// the core open, every other volley is a ring of orbs instead. The muzzles glow before each.
const fireEvery = [2.3, 1.9, 1.3] as const;
const fanOrbs = 5;
const fanSpread = 0.22;
const fanPace = 62;
const ringOrbs = 14;
const ringPace = 52;
const gunTell = 0.45;
const shutterRate = 0.8;
// A destroyed bay smokes thickly, one down to half its hit points in wisps.
const smokeEvery = 0.1;
const damagedSmokeEvery = 0.4;
const shadowRadius = 1.1;
const shadowSpots = [-40, 0, 40] as const;

// The carrier in scene units, its length along +X (screen right), its front (+Z) to the viewer.
const u = pixelWidth;
const h = pixelHeight;
const box = (x: number, y: number, z: number, at: readonly [number, number, number]): BoxGeometry => new BoxGeometry(x * u, y * h, z * u).translate(at[0] * u, at[1] * h, at[2] * u);
const upright = (radius: number, tall: number, at: readonly [number, number, number], sides = 8): CylinderGeometry => new CylinderGeometry(radius * u, radius * u, tall * h, sides).translate(at[0] * u, at[1] * h, at[2] * u);
// A wide deck shows from above: the lower hull with thick bow and stern blocks, the upper deck
// with a raised pad at each end holding a bay, the core's collar between them with crimson ticks,
// a low bridge and two engine stacks at the back, and turrets on the front ledge. The bays' and
// core's doors are dark, framed in crimson, on the lighter armour.
const bayZ = 4;
const armour = merge([
    box(132, 6, 56, [0, -2, 0]),
    box(20, 5, 32, [-76, -2.5, 0]),
    box(20, 5, 32, [76, -2.5, 0]),
    box(116, 4, 48, [0, 3, -4]),
    ...bayOffsets.map(x => box(34, 3, 30, [x, 6.5, bayZ])),
    box(20, 6, 10, [0, 8, -21]),
]);
const plates = merge([
    box(8, 1, 40, [-16, 5.5, -4]),
    box(8, 1, 40, [16, 5.5, -4]),
    box(18, 1, 8, [0, 11.5, -21]),
    ...gunOffsets.map(x => box(3, 2, 8, [x, 3, 33])),
]);
const dark = merge([
    ...bayOffsets.map(x => box(26, 1.2, 24, [x, 8, bayZ])),
    upright(12, 1.4, [0, 5.7, bayZ], 12),
    ...gunOffsets.map(x => upright(5, 3, [x, 2.5, 26])),
    ...[-52, 52].map(x => upright(6, 8, [x, 5, -24])),
]);
const ticks = [[12, 0], [-12, 0], [0, 12], [0, -12]] as const;
const stripe = merge([
    box(132.4, 2, 1, [0, -2, 28.2]),
    box(1, 2, 32.4, [-86.2, -2.5, 0]),
    box(1, 2, 32.4, [86.2, -2.5, 0]),
    ...ticks.map(([x, z]) => box(3, 1.6, 3, [x, 5.8, bayZ + z])),
]);
const thrusters = merge([-52, 52].map(x => upright(4, 1, [x, 9.2, -24])));
const muzzles = merge(gunOffsets.map(x => box(3.4, 2.4, 1.5, [x, 3, 37.5])));

const body = partMeshes(1, [
    [armour, toon({ color: "carrierArmour" })],
    [plates, toon({ color: "carrierPlate" })],
    [dark, toon({ color: "carrierDark" })],
    [stripe, toon({ color: "carrierStripe", emissive: "carrierStripe", emissiveIntensity: 0.35 })],
    [thrusters, toon({ color: "carrierThruster", emissive: "carrierThruster" })],
]);
// Each bay's doors are two dark slabs with a crimson front edge that slide apart, a glowing seam
// between and round them; the core's shutters likewise, without the seam.
const doorParts = (width: number, y: number): [BufferGeometry, BufferGeometry] => [box(width, 1.2, 22, [0, y, bayZ]), box(width, 1.4, 1, [0, y, bayZ + 10.5])];
const [door, doorEdge] = doorParts(9, 9.7);
const [shutter, shutterEdge] = doorParts(10, 7.4);
const doors = partMeshes(4, [[door, toon({ color: "carrierDoor" })], [doorEdge, toon({ color: "carrierStripe", emissive: "carrierStripe", emissiveIntensity: 0.35 })]]);
const shutters = partMeshes(2, [[shutter, toon({ color: "carrierDoor" })], [shutterEdge, toon({ color: "carrierStripe", emissive: "carrierStripe", emissiveIntensity: 0.35 })]]);

// The glowing bays, core and muzzles draw unlit, coloured per instance.
function glowing(geometry: BufferGeometry, count: number): InstancedMesh
{
    const mesh = new InstancedMesh(geometry, new MeshBasicMaterial(), count);
    mesh.count = 0;
    mesh.frustumCulled = false;
    for (let i = 0; i < count; i++) {mesh.setColorAt(i, new Color());}
    return mesh;
}
const bayGlow = glowing(box(24, 0.4, 22, [0, 8.8, bayZ]), 2);
const coreGlow = glowing(upright(8, 0.4, [0, 6.6, bayZ], 12), 1);
const gunGlow = glowing(muzzles, 1);
const bayRamp = (["carrierBayDim", "carrierBayWarm", "carrierBayHot", "carrierBayWhite"] as const).map(role => new Color(color(role)));
const bayDead = new Color(color("carrierBayDead"));
const coreRamp = (["carrierBayDim", "carrierCore", "carrierBayHot", "carrierCoreHot"] as const).map(role => new Color(color(role)));
const gunRamp = (["gunshipMuzzle", "shotEnemy", "shotEnemyPulse", "shotEnemyCore"] as const).map(role => new Color(color(role)));

/** The meshes that draw the carrier; add them to the scene once. */
export const carrierMeshes = [...body.meshes, ...doors.meshes, ...shutters.meshes, bayGlow, coreGlow, gunGlow];
for (const mesh of carrierMeshes) {mesh.visible = false;}

// The world point at its height under a screen offset from its centre.
function partAt(state: Carrier, sx: number, sy: number): { x: number; y: number }
{
    const offset = screenOffsetToWorld(sx, sy);
    return { x: state.x + offset.x, y: state.y + offset.y };
}

// Where its drift wants it now, as a ground point at its height.
function home(state: Carrier): { x: number; y: number }
{
    const sx = viewWidth / 2 + swingX * Math.sin(driftRate * state.drift);
    const sy = homeY + swingY * Math.sin(2 * driftRate * state.drift + 1);
    return screenToWorld(sx, sy + airAltitude);
}

function bay(): Bay
{
    const full = Math.round(bayHp * enemyToughness());
    return { hp: full, full, open: -1, launched: false, flash: 0, puff: 0 };
}

const baysLeft = (state: Carrier): number => state.bays.filter(each => each.hp > 0).length;
const coreOpen = (state: Carrier): boolean => state.shutters >= 1;

// Glides towards where its drift wants it, at most at its pace.
function move(state: Carrier, dt: number): void
{
    const rush = baysLeft(state) === 0 ? coreRush : 1;
    state.drift += dt * (state.settled ? rush : 0);
    const target = home(state);
    const towards = worldOffsetToScreen(target.x - state.x, target.y - state.y);
    const distance = Math.hypot(towards.x, towards.y);
    if (distance < settleDistance) {state.settled = true;}
    if (distance === 0) {return;}
    const pace = Math.min(distance, Math.min(distance * 1.5, state.settled ? cruise * rush : entering) * dt);
    const step = screenOffsetToWorld((towards.x / distance) * pace, (towards.y / distance) * pace);
    state.x += step.x;
    state.y += step.y;
}

// Counts down to the next launch and runs the bay that's opening.
function launchBays(state: Carrier, dt: number): void
{
    const left = baysLeft(state);
    if (left === 0) {return;}
    if (state.bays[state.next]?.hp === 0) {state.next = 1 - state.next;}
    state.launch -= dt;
    const opening = state.bays[state.next];
    if (!opening || state.launch > 0) {return;}
    if (opening.open < 0) {Object.assign(opening, { open: 0, launched: false });}
    opening.open += dt;
    if (!opening.launched && opening.open >= launchAt)
    {
        opening.launched = true;
        const from = worldToScreen(state.x, state.y, airAltitude);
        const pattern = patterns[state.launches % patterns.length] ?? "swoop";
        state.launches++;
        sendGroup("drone", waveSize, 0, "line", false, { pattern, after: "attack", share: waveShare, from: { x: from.x + (bayOffsets[state.next] ?? 0), y: from.y - deckTop } });
    }
    if (opening.open < openFor) {return;}
    opening.open = -1;
    state.launch = launchEvery[left === 2 ? 0 : 1];
    if (left === 2) {state.next = 1 - state.next;}
}

// Whether a bay is glowing up or open, which holds the guns.
function bayBusy(state: Carrier): boolean
{
    return baysLeft(state) > 0 && state.launch < tell;
}

// The guns: a fan from one side's pair, or with the core open every other volley a ring from the middle.
function fire(state: Carrier, ship: Ship, dt: number, shoot: Shoot | null): void
{
    const phase = 2 - baysLeft(state);
    if (state.reload > gunTell || !bayBusy(state)) {state.reload -= dt;}
    if (state.reload > 0) {return;}
    state.reload = (fireEvery[phase] ?? 1.3) / enemyToughness();
    state.volleys++;
    if (!shoot) {return;}
    if (phase === 2 && state.volleys % 2 === 0)
    {
        for (let i = 0; i < ringOrbs; i++) {shoot(state.x, state.y, airAltitude, ship.x, ship.y, (i / ringOrbs) * Math.PI * 2, ringPace);}
        return;
    }
    const side = state.volleys % 2 === 0 ? [0, 1] : [2, 3];
    for (const gun of side)
    {
        const at = partAt(state, gunOffsets[gun] ?? 0, gunDrop);
        for (let i = 0; i < fanOrbs; i++) {shoot(at.x, at.y, airAltitude, ship.x, ship.y, (i - (fanOrbs - 1) / 2) * fanSpread, fanPace);}
    }
}

function update(ship: Ship, dt: number, shoot: Shoot | null): void
{
    const state = carrier;
    if (!state || state.core.hp <= 0) {return;}
    Object.assign(state, { px: state.x, py: state.y });
    state.age += dt;
    move(state, dt);
    state.core.flash = Math.max(0, state.core.flash - 1);
    state.bays.forEach((each, i) =>
    {
        each.flash = Math.max(0, each.flash - 1);
        if (each.hp > each.full / 2) {return;}
        each.puff -= dt;
        if (each.puff > 0) {return;}
        each.puff = each.hp > 0 ? damagedSmokeEvery : smokeEvery;
        const at = partAt(state, bayOffsets[i] ?? 0, -deckTop);
        smoke(at.x, at.y, airAltitude + 6);
    });
    if (baysLeft(state) === 0) {state.shutters = Math.min(1, state.shutters + shutterRate * dt);}
    if (!state.settled) {return;}
    launchBays(state, dt);
    fire(state, ship, dt, shoot);
}

// The parts a bolt or rocket can hurt now: the bays still standing, and the core (shut or open).
function parts(state: Carrier): { x: number; y: number; bay: number }[]
{
    const found: { x: number; y: number; bay: number }[] = [];
    state.bays.forEach((each, i) =>
    {
        if (each.hp > 0) {found.push({ ...partAt(state, bayOffsets[i] ?? 0, -deckTop), bay: i });}
    });
    found.push({ ...partAt(state, 0, -coreTop), bay: -1 });
    return found;
}

// Takes hit points off a bay (or the core, with `bay` -1) and reports it; the shut core only sparks.
function damage(state: Carrier, bay: number, amount: number): Hit
{
    const part = state.bays[bay];
    const at = part ? partAt(state, bayOffsets[bay] ?? 0, -deckTop) : partAt(state, 0, -coreTop);
    const hit = { kind: "carrier", x: at.x, y: at.y, z: airAltitude, killed: false, points: 0, colours } as const;
    if (part)
    {
        part.hp = Math.max(0, part.hp - amount);
        part.flash = flashSteps;
        if (part.hp > 0) {return hit;}
        part.open = -1;
        return { ...hit, killed: true, points: bayPoints, power: 2.5 };
    }
    if (!coreOpen(state)) {return hit;}
    state.core.hp = Math.max(0, state.core.hp - amount);
    state.core.flash = flashSteps;
    if (state.core.hp > 0) {return hit;}
    return { ...hit, killed: true, points: corePoints, power: 3, boss: true };
}

function strike(x0: number, y0: number, x1: number, y1: number): Strike | null
{
    const state = carrier;
    if (!state || state.core.hp <= 0) {return null;}
    let best: { along: number; bay: number } | null = null;
    for (const part of parts(state))
    {
        const { along, distance } = closest(x0, y0, x1, y1, part.x, part.y);
        if (distance <= partRadius && (!best || along < best.along)) {best = { along, bay: part.bay };}
    }
    if (!best) {return null;}
    const { bay: struck } = best;
    return { along: best.along, apply: () => damage(state, struck, 1) };
}

// The ship ramming the hull hurts it; the carrier shrugs it off.
function ram(x: number, y: number, reach: number): Hit | null
{
    const state = carrier;
    if (!state || state.core.hp <= 0) {return null;}
    const touching = hullSpots.some(spot =>
    {
        const at = partAt(state, spot, 0);
        return Math.hypot(at.x - x, at.y - y) <= hullRadius + reach;
    });
    return touching ? { kind: "carrier", x, y, z: airAltitude, killed: false, points: 0, colours } : null;
}

function targets(): Target[]
{
    const state = carrier;
    if (!state || state.core.hp <= 0) {return [];}
    return parts(state)
        .filter(part => part.bay >= 0 || coreOpen(state))
        .map(part => ({ kind: "carrier", x: part.x, y: part.y, radius: partRadius, hurt: amount => damage(state, part.bay, amount) }));
}

const matrix = new Matrix4();
const local = new Matrix4();
const position = new Vector3();
// Its length lies along the screen's x: the yaw a heading of 0 (screen right) has.
const yaw = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), Math.PI / 4);
const one = new Vector3(1, 1, 1);
const gone = new Matrix4().makeScale(0, 0, 0);
// Each blob under the hull needs a key of its own.
const shadowKeys: Record<number, object> = Object.fromEntries(shadowSpots.map(spot => [spot, {}]));

// The glow for a bay: dim while shut, up through the ramp to white over the tell, hot while open,
// dark once destroyed, and white for a moment when hit.
function bayColour(state: Carrier, i: number): Color
{
    const each = state.bays[i];
    if (!each || each.hp <= 0) {return bayDead;}
    if (each.flash > 0) {return bayRamp[3] ?? bayDead;}
    if (each.open >= 0) {return bayRamp[2] ?? bayDead;}
    if (i !== state.next || !state.settled || state.launch > tell) {return bayRamp[0] ?? bayDead;}
    return bayRamp[Math.min(3, 1 + Math.floor((1 - state.launch / tell) * 3))] ?? bayDead;
}

// The core's glow: dim while shut; open, it pulses crimson and pink, white when hit or about to fire a ring.
function coreColour(state: Carrier): Color
{
    if (!coreOpen(state)) {return coreRamp[0] ?? bayDead;}
    const ringNext = (state.volleys + 1) % 2 === 0 && state.reload < gunTell;
    if (state.core.flash > 0 || ringNext) {return coreRamp[3] ?? bayDead;}
    return coreRamp[1 + (Math.floor(state.age * 6) % 2)] ?? bayDead;
}

// How far a bay's doors have slid open, 0 to 1.
function doorsOpen(each: Bay): number
{
    if (each.open < 0) {return 0;}
    return Math.min(1, each.open / doorSlide, (openFor - each.open) / doorSlide);
}

// A part's matrix: the carrier's own, moved this many pixels along its length.
const along = (dx: number): Matrix4 => local.makeTranslation(dx * u, 0, 0).premultiply(matrix);

// Poses the bays' glow and doors, the doors gone once a bay is destroyed.
function drawBays(state: Carrier): void
{
    state.bays.forEach((each, i) =>
    {
        const bx = bayOffsets[i] ?? 0;
        bayGlow.setMatrixAt(i, along(bx));
        bayGlow.setColorAt(i, bayColour(state, i));
        const slide = 5.5 + 9 * doorsOpen(each);
        for (const side of [-1, 1])
        {
            const door = i * 2 + (side + 1) / 2;
            doors.meshes[0]?.setMatrixAt(door, each.hp > 0 ? along(bx + side * slide) : gone);
            doors.flashes.setX(door, each.flash > 0 ? 1 : 0);
        }
    });
}

// Poses the core's shutters and its glow, pulsing once it's open; and the muzzles' glow before a volley.
function drawCore(state: Carrier): void
{
    const slide = 5 + 10 * state.shutters;
    for (const side of [-1, 1]) {shutters.meshes[0]?.setMatrixAt((side + 1) / 2, state.shutters < 1 ? along(side * slide) : gone);}
    coreGlow.setColorAt(0, coreColour(state));
    const charge = state.settled && state.reload < gunTell ? 1 + Math.min(2, Math.floor((1 - state.reload / gunTell) * 3)) : 0;
    gunGlow.setColorAt(0, gunRamp[charge] ?? bayDead);
}

// Poses the carrier `blend` through the last step, with a row of blob shadows under its hull.
function draw(blend: number, shadows: AirShadow[]): void
{
    const state = carrier?.core.hp ? carrier : null;
    // Hidden outside its fight, its meshes don't even reach the GPU.
    for (const mesh of carrierMeshes) {mesh.visible = state !== null;}
    if (!state) {return;}
    const [x, y] = [state.px + (state.x - state.px) * blend, state.py + (state.y - state.py) * blend];
    snapToView(toScene(x, y, airAltitude, position));
    matrix.compose(position, yaw, one);
    for (const spot of shadowSpots)
    {
        const offset = screenOffsetToWorld(spot, 0);
        shadows.push({ x: x + offset.x, y: y + offset.y, radius: shadowRadius, key: shadowKeys[spot] ?? state });
    }
    for (const mesh of [...body.meshes, coreGlow, gunGlow]) {mesh.setMatrixAt(0, matrix);}
    drawBays(state);
    drawCore(state);
    for (const mesh of carrierMeshes)
    {
        mesh.count = mesh.instanceMatrix.count;
        mesh.instanceMatrix.needsUpdate = true;
        if (mesh.instanceColor) {mesh.instanceColor.needsUpdate = true;}
    }
    doors.flashes.needsUpdate = true;
}

/** Stage 2's boss: a carrier whose two launch bays, then its core, must be shot out. */
export const carrierBoss: Boss = {
    name: "CARRIER",
    enter: direction =>
    {
        const reach = viewHeight / 2 + 70;
        const at = screenToWorld(viewWidth / 2 + Math.cos(direction) * reach, viewHeight / 2 + Math.sin(direction) * reach + airAltitude);
        const full = Math.round(coreHp * enemyToughness());
        carrier = {
            x: at.x, y: at.y, px: at.x, py: at.y, age: 0, drift: 0, settled: false,
            bays: [bay(), bay()], next: 1, launch: firstLaunch, launches: 0,
            core: { hp: full, full, flash: 0 }, shutters: 0, reload: fireEvery[0], volleys: 0,
        };
    },
    left: () => carrier ? carrier.core.hp > 0 ? 1 : 0 : 1,
    health: () =>
    {
        if (!carrier) {return 1;}
        const { bays, core } = carrier;
        return (bays[0].hp + bays[1].hp + core.hp) / (bays[0].full + bays[1].full + core.full);
    },
    update: (ship, dt, shoot) => { update(ship, dt, shoot); },
    strike,
    ram,
    targets,
    draw,
    save: () => structuredClone(carrier),
    restore: saved => { carrier = structuredClone(saved as Carrier | null) ?? null; },
    clear: () => { carrier = null; },
};
