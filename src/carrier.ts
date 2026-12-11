import type { BufferGeometry, MeshToonMaterial } from "three";
import { BoxGeometry, Color, CylinderGeometry, DoubleSide, Float32BufferAttribute, InstancedMesh, LatheGeometry, Matrix4, MeshBasicMaterial, Quaternion, SphereGeometry, TorusGeometry, Vector2, Vector3 } from "three";

import type { AirShadow } from "./air-shadows.ts";
import type { Boss } from "./bosses.ts";
import { sendGroup } from "./enemies.ts";
import type { Hit, Shoot, Strike, Target } from "./enemy-parts.ts";
import { closest, enemyToughness, merge, partMeshes } from "./enemy-parts.ts";
import { smoke } from "./explosions.ts";
import { pixelHeight as h, pixelWidth as u, screenOffsetToWorld, screenToWorld, snapToView, toScene, viewHeight, viewWidth, worldOffsetToScreen, worldToScreen } from "./iso.ts";
import type { Role } from "./palette.ts";
import { color } from "./palette.ts";
import type { Pattern } from "./paths.ts";
import type { Ship } from "./ship.ts";
import { toon } from "./toon.ts";
import { airAltitude } from "./world.ts";

// Stage 2's boss, the "Ossuary": two long bone-white hulls joined by an open graphite ring round a
// caged violet core, settling in the top half of the view and drifting from side to side. Its two
// launch bays, one on each hull's deck, take turns: one's frame blinks crimson (the tell), its doors
// slide apart, a hangar arm tilts up and a wave of drones peels off its tip on a flight pattern. Each bay is a weak point with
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
    /** How far open the core's cage is, 0 to 1; it takes hits only once fully open. */
    shutters: number;
    reload: number;
    volleys: number;
    /** The ring's turn in radians, and when (by `age`) which side's guns last fired a fan. */
    spin: number;
    fired: number;
    side: number;
}

let carrier: Carrier | null = null;

// Its parts as offsets from its centre on screen, in game pixels (y down) at its height: the bays
// on the hulls' decks, the core in the ring between them, the drones leaving from the hangar arms'
// tips (as the drawing below places them).
const bayOffsets = [-52, 52] as const;
const deckTop = 10;
const coreTop = 4;
const armTip = 26;
// Hit circles in tiles: the bays and the core, and the hull (against the ship ramming it) as
// circles along its length, this many pixels apart.
const partRadius = 0.55;
const hullRadius = 0.95;
const hullSpots = [[-52, -20], [-52, 0], [-52, 20], [0, 0], [52, -20], [52, 0], [52, 20]] as const;
// Hit points (times the toughness) and points for each bay and the core.
const bayHp = 40;
const coreHp = 60;
const bayPoints = 1500;
const corePoints = 5000;
const flashSteps = 2;
const colours: readonly Role[] = ["carrierBone", "carrierGraphite", "carrierOxblood"];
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
const shadowSpots = [-52, 0, 52] as const;

// The carrier in its own game pixels (scaled into the scene by its matrix): x along its span
// (screen right), y up, z to its front (towards the viewer). Two hulls at x = ±hullX run front to
// back; their decks are at y = 8, the ring and core sit between them.
const hullX = 52;
const deck = 8;
// The bay pit on each hull's deck; the doors slide apart over it, and the hangar arm lies in it,
// hinged at its rear.
const bayZ = -2;
const doorY = 11;
const doorShut = 6;
const doorTravel = 7;
const armHinge = [0, 8.8, -17] as const;
// It rises steeply enough to show from the camera's 30° down: much flatter and it points at the viewer.
const armRise = (50 * Math.PI) / 180;
// Turrets at each hull's outer prow and stern corners: the prow's barrel points forward, the
// stern's outward; recoil and muzzle flash after a fan.
const turrets = [{ x: 10, z: 30, out: false }, { x: 11, z: -22, out: true }] as const;
const turretTop = 10;
const barrel = 6;
const recoil = 2;
const kick = 0.25;
const muzzleFlash = 0.12;
// Lamps along each hull's inner edge, chasing; the ring's pips light in turn before a ring volley.
const lamps = [-30, -10, 10, 24] as const;
const lampChase = 8;
// A low engine block near each stern, a little to the inner side, with a glowing slot along its top.
const engineX = 3;
const engineZ = -45;
const pips = 6;
const pipTell = 0.5;
// The ring turns, faster as the cage opens; the hulls bob in counter-phase; the core pulses open.
const ringTurn = 0.15;
const ringRush = 0.6;
const bobSeconds = 3;
const coreY = 4;
const pulse = 0.08;
// The cage's petals swing out over the last of the shutter time, fully open when the core can be hit.
const petalSwing = (70 * Math.PI) / 180;
const petalSeconds = 0.6;
const petalBase = [9.5, -4] as const;
// A destroyed bay's hull rolls outward and sags, its doors jammed askew.
const deadRoll = (6 * Math.PI) / 180;
const deadSag = 2;
// Tell: the frame blinks from 3 to 8 Hz over its last 1.2 s.
const blinkFrom = 3;
const blinkTo = 8;
const blinkSeconds = 1.2;

/** A screen offset in game pixels from the carrier's centre for a point in its own pixels. */
const onScreen = (x: number, y: number, z: number): { x: number; y: number } => ({ x, y: z / 2 - y });

// Where a gun's muzzle is, as a screen offset: guns 0 and 1 on the left hull's prow and stern, 2 and 3 the right's.
function gunMuzzle(gun: number): { x: number; y: number }
{
    const side = gun < 2 ? -1 : 1;
    const turret = turrets[gun % 2] ?? turrets[0];
    const x = side * (hullX + turret.x + (turret.out ? barrel + 3 : 0));
    return onScreen(x, turretTop, turret.z + (turret.out ? 0 : barrel + 3));
}

// How far the cage's petals have swung open, 0 to 1, over the last `petalSeconds` of the shutters.
function cageOpen(state: Carrier): number
{
    const span = petalSeconds * shutterRate;
    return Math.max(0, Math.min(1, (state.shutters - (1 - span)) / span));
}

const box = (x: number, y: number, z: number, at: readonly [number, number, number]): BufferGeometry => new BoxGeometry(x, y, z).translate(...at);
const upright = (radius: number, tall: number, at: readonly [number, number, number], sides = 8): BufferGeometry => new CylinderGeometry(radius, radius, tall, sides).translate(...at);

// A box whose front end narrows to `front` wide and whose top drops by `drop` there: a prow or stern.
function taper(width: number, front: number, tall: number, drop: number, long: number): BufferGeometry
{
    const geometry = new BoxGeometry(width, tall, long);
    const position = geometry.getAttribute("position");
    for (let i = 0; i < position.count; i++)
    {
        if (position.getZ(i) <= 0) {continue;}
        position.setX(i, (position.getX(i) * front) / width);
        if (position.getY(i) > 0) {position.setY(i, position.getY(i) - drop);}
    }
    geometry.computeVertexNormals();
    return geometry;
}

// Shapes in palette colours, baked into one geometry so a part draws in one call.
function painted(parts: readonly (readonly [Role, readonly BufferGeometry[]])[]): BufferGeometry
{
    return merge(parts.flatMap(([role, shapes]) =>
    {
        const tint = new Color(color(role));
        return shapes.map(shape =>
        {
            const flat = shape.index ? shape.toNonIndexed() : shape;
            const count = flat.getAttribute("position").count;
            flat.setAttribute("color", new Float32BufferAttribute(Array.from({ length: count }, () => [tint.r, tint.g, tint.b]).flat(), 3));
            return flat;
        });
    }));
}

// A toon material that takes its colours from the geometry.
function paintedToon(): MeshToonMaterial
{
    const material = toon({ color: "carrierBone" });
    material.color.setScalar(1);
    material.vertexColors = true;
    return material;
}

// The prow's top height `z` pixels along the hull: it drops 5 over its 30.
const prowTop = (z: number): number => deck - (5 * (z - 24)) / 30;

// One hull, `out` the side its outer edge faces: a long bone shell with a tapered prow and stern on
// a narrower graphite keel, vertebra seams and rib bands across it, an oxblood stripe and a raked fin
// on its outer edge, the bay's graphite frame, the turrets and the engine blocks.
function hull(out: number): BufferGeometry
{
    const frame = [box(28, 2, 1.5, [0, 9, bayZ - 15.75]), box(28, 2, 1.5, [0, 9, bayZ + 15.75]), box(1.5, 2, 30, [-13.25, 9, bayZ]), box(1.5, 2, 30, [13.25, 9, bayZ])];
    const fin = taper(4, 4, 9, 9, 24).translate(0, 4.5, 0).rotateZ((-out * 25 * Math.PI) / 180).translate(out * 16, deck, -38);
    return painted([
        ["carrierBone", [
            box(32, 10, 64, [0, 3, -8]),
            taper(32, 10, 10, 5, 30).translate(0, 3, 39),
            taper(32, 24, 10, 0, 10).rotateY(Math.PI).translate(0, 3, -45),
            ...[-36, -26, 22].map(z => box(34, 10.6, 2, [0, 3, z])),
            fin,
        ]],
        ["carrierGraphite", [
            box(18, 3, 92, [0, -3.5, -2]),
            ...frame,
            ...[[18, 32], [-24, 32], [-34, 32], [-44, 29]].map(([z, width]) => box(width ?? 32, 0.3, 1, [0, deck + 0.15, z ?? 0])),
            // The prow: a spine groove down its slope and two seams across it, clipped to its taper.
            box(1, 0.3, 26, [0, 0, 0]).rotateX(Math.atan2(5, 30)).translate(0, prowTop(39) + 0.15, 39),
            ...[36, 46].map(z => box(32 - (22 * (z - 24)) / 30, 0.3, 1, [0, prowTop(z) + 0.15, z])),
            ...turrets.map(turret => upright(4, 3, [out * turret.x, 9.5, turret.z])),
            box(16, 2, 5, [-out * engineX, deck + 1, engineZ]),
        ]],
        ["carrierOxblood", [box(3, 0.4, 64, [out * 14.5, deck + 0.2, -8]), box(0.4, 3, 64, [out * 16.2, 6.5, -8])]],
    ]);
}

// A door leaf, its bone lip on the edge that meets the other leaf (+x; the right leaf turns round).
const leaf = painted([["carrierGraphite", [box(12, 1, 30, [0, 0, 0])]], ["carrierBone", [box(1.5, 1.2, 30, [5.25, 0.1, 0])]]]);
const body = (out: number): ReturnType<typeof partMeshes> => partMeshes(1, [[hull(out), paintedToon()]]);
const hulls = [body(-1), body(1)] as const;
const doors = partMeshes(4, [[leaf, paintedToon()]]);
const arms = partMeshes(2, [[box(3, 1.4, 20, [0, 0, 10]), toon({ color: "carrierBone" })]]);
const barrels = partMeshes(4, [[box(2, 1.5, barrel, [0, 0, barrel / 2 + 3]), toon({ color: "carrierGraphite" })]]);
// The ring: a graphite torus with flat bone plates on top; the struts and the cap over the core stay put.
const ringRadius = 26.5;
const ring = partMeshes(1, [[painted([
    ["carrierGraphite", [new TorusGeometry(ringRadius, 3.5, 8, 32).rotateX(Math.PI / 2).translate(0, 2, 0)]],
    ["carrierBone", Array.from({ length: pips }, (_, i) => box(8, 4, 10, [ringRadius, 4.5, 0]).rotateY((i / pips) * Math.PI * 2))],
]), paintedToon()]]);
const hub = partMeshes(1, [[painted([
    ["carrierBone", [box(8, 2, 3, [-33, 2, 0]), box(8, 2, 3, [33, 2, 0])]],
    ["carrierGraphite", [upright(4, 2, [0, 13.5, 0], 10)]],
]), paintedToon()]]);
// Three bone petals, each a 120° shell of the cage, centred on +x and hinged at its base rim.
const petalShape = [[petalBase[0], petalBase[1]], [10.5, 1], [10, 6], [8, 10], [4.5, 12], [1, 12.5]].map(([r, y]) => new Vector2(r, y));
const petalMaterial = toon({ color: "carrierBone" });
petalMaterial.side = DoubleSide;
const petals = partMeshes(3, [[new LatheGeometry(petalShape, 6, Math.PI / 2 - Math.PI / 3 + 0.2, (Math.PI * 2) / 3 - 0.4), petalMaterial]]);

// The glowing parts draw unlit, coloured per instance.
function glowing(geometry: BufferGeometry, count: number): InstancedMesh
{
    const mesh = new InstancedMesh(geometry, new MeshBasicMaterial(), count);
    mesh.count = 0;
    mesh.frustumCulled = false;
    for (let i = 0; i < count; i++) {mesh.setColorAt(i, new Color());}
    return mesh;
}
const bayGlow = glowing(box(22, 0.2, 28, [0, deck + 0.1, bayZ]), 2);
const frameGlow = glowing(merge([box(28, 0.4, 1, [0, 10.2, bayZ - 15.75]), box(28, 0.4, 1, [0, 10.2, bayZ + 15.75]), box(1, 0.4, 30, [-13.25, 10.2, bayZ]), box(1, 0.4, 30, [13.25, 10.2, bayZ])]), 2);
const lampGlow = glowing(box(2, 1, 2, [0, deck + 0.5, 0]), 2 * lamps.length);
const engineGlow = glowing(box(14, 0.4, 3, [0, 0, 0]), 2);
const muzzleGlow = glowing(upright(1.8, 1.2, [0, 0, 0], 8).rotateX(Math.PI / 2).translate(0, 0, barrel + 3), 4);
const pipGlow = glowing(box(2.5, 1.2, 2.5, [ringRadius, 5.8, 0]), pips);
const coreGlow = glowing(new SphereGeometry(9, 12, 8), 1);
const bayRamp = (["carrierBayDim", "carrierBayWarm", "carrierBayHot", "carrierBayWhite"] as const).map(role => new Color(color(role)));
const dead = new Color(color("carrierBayDead"));
const engineLit = new Color(color("carrierEngine"));
const violet = (["carrierCoreDim", "carrierCore", "carrierCoreHot"] as const).map(role => new Color(color(role)));

/** The meshes that draw the carrier; add them to the scene once. */
export const carrierMeshes = [
    ...hulls.flatMap(each => each.meshes), ...doors.meshes, ...arms.meshes, ...barrels.meshes, ...ring.meshes, ...hub.meshes, ...petals.meshes,
    bayGlow, frameGlow, lampGlow, engineGlow, muzzleGlow, pipGlow, coreGlow,
];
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
        sendGroup("drone", waveSize, 0, "line", false, { pattern, after: "attack", share: waveShare, from: { x: from.x + (bayOffsets[state.next] ?? 0), y: from.y - armTip } });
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
    state.side = state.volleys % 2 === 0 ? 0 : 1;
    state.fired = state.age;
    for (const gun of [state.side * 2, state.side * 2 + 1])
    {
        const muzzle = gunMuzzle(gun);
        const at = partAt(state, muzzle.x, muzzle.y);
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
    state.spin += dt * Math.PI * 2 * (ringTurn + (ringRush - ringTurn) * cageOpen(state));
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
    if (!coreOpen(state))
    {
        // The shut cage sparks the bolt off one of its petals.
        state.core.flash = flashSteps;
        return hit;
    }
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
    const touching = hullSpots.some(([sx, sy]) =>
    {
        const at = partAt(state, sx, sy);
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
const hullMatrix = new Matrix4();
const part = new Matrix4();
const turn = new Matrix4();
const step = new Matrix4();
const position = new Vector3();
// Its span lies along the screen's x: the yaw a heading of 0 (screen right) has.
const yaw = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), Math.PI / 4);
const scale = new Vector3(u, h, u);
// Each blob under it needs a key of its own.
const shadowKeys: Record<number, object> = Object.fromEntries(shadowSpots.map(spot => [spot, {}]));

// `base` moved by (x, y, z) in its own pixels, then turned by `then` if given.
function offset(base: Matrix4, x: number, y: number, z: number, then?: Matrix4): Matrix4
{
    part.makeTranslation(x, y, z).premultiply(base);
    return then ? part.multiply(then) : part;
}

// The glow for a bay's pit: dim while shut, up through the ramp over the tell, hot while open,
// dark once destroyed, and white for a moment when hit.
function bayColour(state: Carrier, i: number): Color
{
    const each = state.bays[i];
    if (!each || each.hp <= 0) {return dead;}
    if (each.flash > 0) {return bayRamp[3] ?? dead;}
    if (each.open >= 0) {return bayRamp[2] ?? dead;}
    if (!telling(state, i)) {return bayRamp[0] ?? dead;}
    return bayRamp[Math.min(3, 1 + Math.floor((1 - state.launch / tell) * 3))] ?? dead;
}

const telling = (state: Carrier, i: number): boolean => i === state.next && state.settled && state.launch <= tell && baysLeft(state) > 0;

// The frame's tell strips: blinking ever faster over the tell, lit while open, dim otherwise.
function frameColour(state: Carrier, i: number): Color
{
    const each = state.bays[i];
    if (!each || each.hp <= 0) {return dead;}
    if (each.open >= 0 || each.flash > 0) {return bayRamp[3] ?? dead;}
    if (!telling(state, i)) {return bayRamp[0] ?? dead;}
    const t = Math.max(0, Math.min(blinkSeconds, tell - state.launch));
    const cycles = blinkFrom * t + ((blinkTo - blinkFrom) * t * t) / (2 * blinkSeconds);
    return bayRamp[Math.floor(cycles * 2) % 2 === 0 ? 2 : 0] ?? dead;
}

// The core's glow: dim while caged; open, it pulses violet, white when hit or about to fire a ring.
function coreColour(state: Carrier): Color
{
    if (!coreOpen(state)) {return violet[0] ?? dead;}
    if (state.core.flash > 0 || ringNext(state, gunTell)) {return violet[2] ?? dead;}
    return violet[1] ?? dead;
}

const ringNext = (state: Carrier, within: number): boolean => coreOpen(state) && (state.volleys + 1) % 2 === 0 && state.reload < within;

// How far a bay's doors have slid open, 0 to 1.
function doorsOpen(each: Bay): number
{
    if (each.open < 0) {return 0;}
    return Math.min(1, each.open / doorSlide, (openFor - each.open) / doorSlide);
}

// One hull: bobbing against the other, dipping when its bay is hit, rolled outward and sagging
// once its bay is destroyed; its doors, arm, turrets, lamps and engines ride on it.
function drawHull(state: Carrier, i: number): void
{
    const each = state.bays[i];
    const side = i === 0 ? -1 : 1;
    const alive = (each?.hp ?? 0) > 0;
    const bob = Math.sin((state.age / bobSeconds) * Math.PI * 2 + i * Math.PI);
    const drop = alive ? (each?.flash ? 1 : 0) : deadSag;
    hullMatrix.copy(offset(matrix, side * hullX, bob - drop, 0, turn.makeRotationZ(alive ? 0 : -side * deadRoll)));
    hulls[i]?.meshes[0]?.setMatrixAt(0, hullMatrix);
    bayGlow.setMatrixAt(i, hullMatrix);
    bayGlow.setColorAt(i, bayColour(state, i));
    frameGlow.setMatrixAt(i, hullMatrix);
    frameGlow.setColorAt(i, frameColour(state, i));
    drawDoors(state, i, alive);
    drawFittings(state, i, alive);
}

// A bay's door leaves and hangar arm: sliding apart and rising while it's open, jammed once destroyed.
function drawDoors(state: Carrier, i: number, alive: boolean): void
{
    const each = state.bays[i];
    const open = each ? doorsOpen(each) : 0;
    for (const side of [-1, 1])
    {
        const door = i * 2 + (side + 1) / 2;
        // Jammed askew once destroyed: one leaf half open and skewed, the other cracked and twisted.
        const slide = doorShut + doorTravel * (alive ? open : side < 0 ? 0.45 : 0.15);
        const skew = (side > 0 ? Math.PI : 0) + (alive ? 0 : side < 0 ? -0.22 : -0.11);
        doors.meshes[0]?.setMatrixAt(door, offset(hullMatrix, side * slide, doorY + (alive ? 0 : 0.6), bayZ, turn.makeRotationY(skew)));
        doors.flashes.setX(door, each?.flash ? 1 : 0);
    }
    arms.meshes[0]?.setMatrixAt(i, offset(hullMatrix, armHinge[0], armHinge[1], armHinge[2], turn.makeRotationX(-armRise * (alive ? open : 0.3))));
}

// A hull's turrets (recoiling after a fan), its chasing deck lamps and its engines, dark once its bay is gone.
function drawFittings(state: Carrier, i: number, alive: boolean): void
{
    const side = i === 0 ? -1 : 1;
    const since = state.age - state.fired;
    const firing = state.side === i && since < kick ? 1 - since / kick : 0;
    turrets.forEach((turret, t) =>
    {
        const gun = i * 2 + t;
        const aim = turret.out ? side * Math.PI / 2 : 0;
        const pose = offset(hullMatrix, side * turret.x, turretTop, turret.z, turn.makeRotationY(aim)).multiply(step.makeTranslation(0, 0, -recoil * firing));
        barrels.meshes[0]?.setMatrixAt(gun, pose);
        muzzleGlow.setMatrixAt(gun, pose);
        muzzleGlow.setColorAt(gun, muzzleColour(state, i));
    });
    const chased = Math.floor(state.age * lampChase) % lamps.length;
    lamps.forEach((z, l) =>
    {
        lampGlow.setMatrixAt(i * lamps.length + l, offset(hullMatrix, -side * 15, 0, z));
        lampGlow.setColorAt(i * lamps.length + l, alive ? bayRamp[chased === l ? 2 : 0] ?? dead : dead);
    });
    engineGlow.setMatrixAt(i, offset(hullMatrix, -side * engineX, deck + 2.1, engineZ));
    engineGlow.setColorAt(i, alive ? engineLit : dead);
}

// A muzzle ring: charging up through the violet ramp before its side's fan, flashing white just after.
function muzzleColour(state: Carrier, i: number): Color
{
    if (state.side === i && state.age - state.fired < muzzleFlash) {return violet[2] ?? dead;}
    const nextSide = state.volleys % 2 === 0 ? 0 : 1;
    const charging = state.settled && nextSide === i && state.reload < gunTell && !ringNext(state, Number.POSITIVE_INFINITY);
    if (!charging) {return violet[0] ?? dead;}
    return violet[state.reload < gunTell / 2 ? 2 : 1] ?? dead;
}

// The ring turning with its pips, the struts and cap, the cage's petals and the core within.
function drawRing(state: Carrier): void
{
    ring.meshes[0]?.setMatrixAt(0, offset(matrix, 0, 0, 0, turn.makeRotationY(state.spin)));
    hub.meshes[0]?.setMatrixAt(0, matrix);
    // Before a ring volley the pips light one after another.
    const lit = ringNext(state, pipTell) ? Math.ceil((1 - state.reload / pipTell) * pips) : 0;
    for (let p = 0; p < pips; p++)
    {
        pipGlow.setMatrixAt(p, offset(matrix, 0, 0, 0, turn.makeRotationY(state.spin + ((p + 0.5) / pips) * Math.PI * 2)));
        pipGlow.setColorAt(p, violet[p < lit ? 2 : 1] ?? dead);
    }
    const swing = petalSwing * cageOpen(state);
    const struck = state.core.flash > 0 && !coreOpen(state) ? Math.floor(state.age * 7) % 3 : -1;
    for (let p = 0; p < 3; p++)
    {
        // Turned to its place round the cage, then swung out about its base rim.
        const hinge = offset(matrix, 0, 0, 0, turn.makeRotationY((p / 3) * Math.PI * 2)).multiply(step.makeTranslation(petalBase[0], petalBase[1], 0));
        hinge.multiply(step.makeRotationZ(-swing)).multiply(step.makeTranslation(-petalBase[0], -petalBase[1], 0));
        petals.meshes[0]?.setMatrixAt(p, hinge);
        petals.flashes.setX(p, p === struck ? 1 : 0);
    }
    const size = coreOpen(state) ? 1 + pulse * Math.sin(state.age * Math.PI * 4) : 1;
    coreGlow.setMatrixAt(0, offset(matrix, 0, coreY, 0, turn.makeScale(size, size, size)));
    coreGlow.setColorAt(0, coreColour(state));
}

// Poses the carrier `blend` through the last step, with a row of blob shadows under it.
function draw(blend: number, shadows: AirShadow[]): void
{
    const state = carrier?.core.hp ? carrier : null;
    // Hidden outside its fight, its meshes don't even reach the GPU.
    for (const mesh of carrierMeshes) {mesh.visible = state !== null;}
    if (!state) {return;}
    const [x, y] = [state.px + (state.x - state.px) * blend, state.py + (state.y - state.py) * blend];
    snapToView(toScene(x, y, airAltitude, position));
    matrix.compose(position, yaw, scale);
    for (const spot of shadowSpots)
    {
        const at = screenOffsetToWorld(spot, 0);
        shadows.push({ x: x + at.x, y: y + at.y, radius: shadowRadius, key: shadowKeys[spot] ?? state });
    }
    drawHull(state, 0);
    drawHull(state, 1);
    drawRing(state);
    for (const mesh of carrierMeshes)
    {
        mesh.count = mesh.instanceMatrix.count;
        mesh.instanceMatrix.needsUpdate = true;
        if (mesh.instanceColor) {mesh.instanceColor.needsUpdate = true;}
    }
    doors.flashes.needsUpdate = true;
    petals.flashes.needsUpdate = true;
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
            core: { hp: full, full, flash: 0 }, shutters: 0, reload: fireEvery[0], volleys: 0, spin: 0, fired: -1, side: 0,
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
