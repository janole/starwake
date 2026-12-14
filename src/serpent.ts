import type { BufferGeometry, InstancedMesh } from "three";
import { Color, Matrix4, OctahedronGeometry, Quaternion, Vector3 } from "three";

import type { AirShadow } from "./air-shadows.ts";
import type { Boss } from "./bosses.ts";
import type { Hit, Shoot, Strike, Target } from "./enemy-parts.ts";
import { closest, enemyToughness, outside, partMeshes } from "./enemy-parts.ts";
import { isPortrait, pixelHeight as h, pixelWidth as u, playBottom, playTop, screenToWorld, snapToView, toScene, viewWidth, worldToScreen } from "./iso.ts";
import type { Pick } from "./painted.ts";
import { aimRims, block, drum, glowing, hull, paint, paintedToon, rimmed } from "./painted.ts";
import type { Role } from "./palette.ts";
import { color } from "./palette.ts";
import type { Ship } from "./ship.ts";
import { airAltitude } from "./world.ts";

// Stage 3's boss, the iron serpent: a plum armoured head and a chain of scales ending in a harpoon
// tip, swinging round an S-shaped circuit through the top half of the view. Only its last piece
// takes hits: an amber cell between two silver jaws marks it, and when it is shot off the next
// scale's jaws spring open on the same cell. Bolts that cross the cell's circle reach it through
// the armour; other armour sparks them off. Three scales carry turrets that track the ship and fire
// an aimed orb when they face it, their violet lens charging first; a turret on the tail is
// retracted. The chain speeds up as it shortens. With only the head left, its cheek blades open
// on its own cell, and it sweeps to the top of the view, brakes as crimson runs up its cheeks, locks
// on the ship and dives straight through that point, then climbs back for the next.

/** One piece of the chain: its hit points, hit flashes, and its pose this step and the last. */
interface Piece {
    hp: number;
    full: number;
    /** Steps left of a full hit flash, and of the faint one when armour sparks a bolt off. */
    flash: number;
    spark: number;
    x: number;
    y: number;
    px: number;
    py: number;
    heading: number;
    pheading: number;
    bank: number;
}

/** A turret: where it aims (screen heading, y doubled), its reload, its charge (-1 none) and when it last fired. */
interface Gun {
    aim: number;
    reload: number;
    charge: number;
    fired: number;
}

/** The head on its own: what it is doing, seconds in, which side of the ship it sweeps to next, the point it dives through. */
interface Lunge {
    mode: "sweep" | "tell" | "hold" | "dive" | "climb";
    t: number;
    side: number;
    sx: number;
    sy: number;
    heading: number;
    speed: number;
    lockX: number;
    lockY: number;
    /** Where its dive started. */
    fromX: number;
    fromY: number;
}

/** The serpent as a saved scene holds it. */
interface Serpent {
    age: number;
    /** How far the head is along its circuit, in game pixels (negative still coming in), and its pace. */
    along: number;
    speed: number;
    /** Pieces still on, the head first. */
    length: number;
    /** When the tail's jaws last sprang open on the cell. */
    exposed: number;
    pieces: Piece[];
    guns: Gun[];
    lastShot: number;
    lunge: Lunge | null;
    /** How far its cheek blades have opened, 0 to 1. */
    blades: number;
    /** How far its circuit is moved down the view, in game pixels. */
    drop: number;
}

let serpent: Serpent | null = null;

// The circuit in screen game pixels: right along an S across the upper band, round an outward
// half-ellipse at the right, left along an S across the lower band, round the left end and up.
// Distances along it are measured with y doubled (the ground plane), so spacing holds on a slope.
const upperY = 78;
const lowerY = 146;
const swing = 24;
const samplesPerPart = 96;
function circuitPoints(leftX: number, across: number, bends: number, radius: number): [number, number][]
{
    const points: [number, number][] = [];
    const wave = (row: number, t: number): [number, number] => [leftX + across * t, row - swing * Math.cos(bends * Math.PI * t)];
    const end = (cx: number, cy: number, from: number, t: number): [number, number] =>
    {
        const a = from + Math.PI * t;
        return [cx + radius * Math.cos(a), cy + 34 * Math.sin(a)];
    };
    const rightY = (upperY + swing + lowerY + swing) / 2;
    const leftY = (upperY - swing + lowerY - swing) / 2;
    for (let i = 0; i < samplesPerPart; i++) {points.push(wave(upperY, i / samplesPerPart));}
    for (let i = 0; i < samplesPerPart; i++) {points.push(end(leftX + across, rightY, -Math.PI / 2, i / samplesPerPart));}
    for (let i = 0; i < samplesPerPart; i++) {points.push(wave(lowerY, 1 - i / samplesPerPart));}
    for (let i = 0; i < samplesPerPart; i++) {points.push(end(leftX, leftY, Math.PI / 2, i / samplesPerPart));}
    points.push(points[0] ?? [leftX, upperY - swing]);
    return points;
}
function measure(circuit: [number, number][])
{
    const lengths = circuit.reduce<number[]>((sums, [x, y], i) =>
    {
        const [px, py] = circuit[i - 1] ?? [x, y];
        sums.push((sums[i - 1] ?? 0) + Math.hypot(x - px, 2 * (y - py)));
        return sums;
    }, []);
    return { circuit, lengths, lap: lengths[lengths.length - 1] ?? 1 };
}
const wide = measure(circuitPoints(96, 288, 3, 60));
const narrow = measure(circuitPoints(64, 142, 1, 36));
const startY = upperY - swing;

/** The screen point `d` game pixels along the circuit; before 0, on the straight line it comes in on from the left. */
function pathPoint(d: number): [number, number]
{
    const { circuit, lengths, lap } = isPortrait() ? narrow : wide;
    if (d < 0) {return [(isPortrait() ? 64 : 96) + d, startY];}
    const at = d % lap;
    let lo = 0;
    let hi = lengths.length - 1;
    while (hi - lo > 1)
    {
        const mid = (lo + hi) >> 1;
        if ((lengths[mid] ?? 0) <= at) {lo = mid;}
        else {hi = mid;}
    }
    const [a0, a1] = [lengths[lo] ?? 0, lengths[hi] ?? 1];
    const t = (at - a0) / Math.max(1e-6, a1 - a0);
    const [x0, y0] = circuit[lo] ?? [0, 0];
    const [x1, y1] = circuit[hi] ?? [0, 0];
    return [x0 + (x1 - x0) * t, y0 + (y1 - y0) * t];
}

// A screen heading with y doubled, 0 to the right, as the whale's yaw.
const headingOf = (dx: number, dy: number): number => Math.atan2(2 * dy, dx);
const wrap = (a: number): number => Math.atan2(Math.sin(a), Math.cos(a));
function pathHeading(d: number): number
{
    const [x0, y0] = pathPoint(d - 4.5);
    const [x1, y1] = pathPoint(d + 4.5);
    return headingOf(x1 - x0, y1 - y0);
}

// The chain: a head, ten scales and the harpoon tip, the scales tapering towards the tail, spaced
// along the path behind the head; turrets on three scales.
const pieceCount = 12;
const tipIndex = pieceCount - 1;
const behind = (k: number): number => k === 0 ? 0 : 24 + 18 * (k - 1);
const chainLength = behind(tipIndex);
const taper = [1.1, 1.05, 1, 1, 1, 1, 1, 0.95, 0.9, 0.85] as const;
const gunPieces = [2, 5, 8] as const;
// Pace in game pixels a second (stage 3's toughness of 1.4 gives 108 coming in, then 76, 92 and 108
// as it loses scales), eased over `easeSeconds`.
const enterPace = 77;
const cruisePaces = [54, 66, 77] as const;
const easeSeconds = 0.6;
// Banking into bends, smoothed.
const bankMost = (18 * Math.PI) / 180;
const headBankMost = (24 * Math.PI) / 180;
const bankGain = 1.6;
const bankSeconds = 0.18;
// A ripple lifts the scales one after another, head to tail.
const rippleEvery = 2.2;
const rippleLag = 0.09;
// Turrets: their turn, the arc and range they fire in, the lens charge and the aimed orb.
const gunTurn = (110 * Math.PI) / 180;
const gunArc = (15 * Math.PI) / 180;
const gunLoses = (25 * Math.PI) / 180;
const gunRange = 64;
const gunCharge = 0.45;
const gunPace = 78;
const gunReload = [3.36, 2.52] as const;
const gunStagger = 0.65;
const shotGap = 0.35;
const lensFlash = 0.08;
const recoilSeconds = 0.15;
// The head alone: sweep to a launch point near the top, beside the ship by `launchSide`, brake and
// tell, lock on, hold, dive at `divePace`, climb back. Paces are screen game pixels a second, stage
// 3's (155 and 240) over its toughness.
const launchSide = 90;
const launchY = 70;
const sweepSeconds = 1.2;
const tellSeconds = 0.7;
const holdSeconds = 0.2;
const pullBack = 12;
const sweepPace = 111;
const divePace = 171;
const steer = 4;
const climbTurn = 3.5;
const climbedY = 100;
const bladeSeconds = 0.4;
const bladeOpen = (28 * Math.PI) / 180;
// Hit points (times the toughness) and points.
const pieceHp = 10;
const headHp = 80;
const piecePoints = 250;
const headPoints = 5000;
/** Its numbers for a field guide: each piece's and the head's hit points (before toughness) and points. */
export const serpentStats = { pieceHp, headHp, piecePoints, headPoints } as const;
const flashSteps = 2;
const sparkFlash = 0.18;
const headFlash = 0.6;
const scaleFlash = 0.75;
const colours: readonly Role[] = ["droneHull", "serpentEdge", "droneHullDark"];
// Hit circles in tiles: the cell, the armour against bolts and the ship ramming it.
const cellRadius = 0.65;
const headCellRadius = 0.8;
const armourRadius = 0.43;
const headRadius = 0.65;
const shadowRadius = 0.6;
const headShadowRadius = 0.85;

const toughness = (): number => enemyToughness();
const onScreenAt = (sx: number, sy: number): { x: number; y: number } => screenToWorld(sx, sy + airAltitude);
const shipOnScreen = (ship: Ship): { x: number; y: number } =>
{
    const at = worldToScreen(ship.x, ship.y, airAltitude);
    return { x: at.x, y: at.y };
};
const screenOf = (each: Piece): { x: number; y: number } => worldToScreen(each.x, each.y, airAltitude);

// --- Shapes, in the serpent's own game pixels: x forward, y up, z across ----------------------------

// Faces by normal: raised plum on top, armour on the flanks, dark underneath, silver facing forward.
const armourFaces = (edge: boolean) => (_centroid: Vector3, normal: Vector3): Role =>
{
    if (edge && normal.x > 0.6) {return "serpentEdge";}
    if (normal.y > 0.7) {return "serpentPlate";}
    if (normal.y < -0.35) {return "droneHullDark";}
    return "droneHull";
};
// An eight-sided ring of points at x, half `tall` high and half `wide` across.
const ring = (x: number, tall: number, wide: number, y = 0): [number, number, number][] =>
    Array.from({ length: 8 }, (_, i) =>
    {
        const a = ((i + 0.5) / 8) * Math.PI * 2;
        return [x, y + Math.cos(a) * tall, Math.sin(a) * wide] as [number, number, number];
    });

// A scale: a tapered eight-sided shell over a dark coupling that runs under the next one, a silver
// bevel over its leading shoulders, a pink chevron pointing back and swept side skirts.
const shell = hull([...ring(9.75, 6, 9.5), ...ring(6, 6.75, 10.5), ...ring(-9.75, 4.75, 7.35)]);
const coupling = drum(4.5, 15, [-9, -0.75, 0], 8);
function bevel(): BufferGeometry
{
    const arc = (x: number, scale: number): [number, number, number][] => ring(x, 6.75 * scale, 10.5 * scale).filter(([, y]) => y > 0);
    return hull([...arc(6, 1.08), ...arc(9, 1.02), ...arc(6, 0.86), ...arc(9, 0.86)]);
}
const chevron = [1, -1].map(side => hull([[3, 6.4, 0], [3, 7.4, 0], [1.5, 6.4, side * 0.75], [-3, 5.8, side * 5.25], [-3, 6.7, side * 5.25], [-1.5, 5.8, side * 6]]));
const skirts = [1, -1].map(side => hull([[6, -1.5, side * 10.2], [6, -4.5, side * 9.75], [-9.75, -3, side * 12.75], [-9.75, -4.5, side * 12], [0, -1.5, side * 9.6]]));
const skirtFaces: Pick = (centroid, normal) => Math.abs(normal.z) > 0.5 ? "serpentPlate" : armourFaces(false)(centroid, normal);
const scaleShape = paint([
    ["droneHullDark", [coupling]],
    [armourFaces(false), [shell]],
    [skirtFaces, skirts],
    ["serpentEdge", [bevel()]],
    ["droneTrim", chevron],
]);

// The head: a low faceted wedge with a blunt snout, a black visor round its cheeks under a silver
// brow, a jaw below a dark seam with two short teeth; the cheek blades are their own part.
const skull = hull([...ring(18, 3.75, 6, -1.5), ...ring(6, 7.5, 12), ...ring(-12, 6, 10.5)]);
const visor = hull([[16.5, 0.75, 6.4], [16.5, 0.75, -6.4], [16.5, 3, 6], [16.5, 3, -6], [6, 0, 12.4], [6, 0, -12.4], [6, 4.5, 11.8], [6, 4.5, -11.8], [0, 0, 12.2], [0, 0, -12.2], [0, 4.5, 11.6], [0, 4.5, -11.6]]);
const brow = hull([[17.25, 3, 5.25], [17.25, 3, -5.25], [17.25, 4.5, 4.5], [17.25, 4.5, -4.5], [6, 4.5, 12], [6, 4.5, -12], [6, 6, 10.5], [6, 6, -10.5], [1.5, 4.5, 11.7], [1.5, 4.5, -11.7], [1.5, 6, 10.2], [1.5, 6, -10.2]]);
const jaw = hull([[16.5, -6.75, 4.5], [16.5, -6.75, -4.5], [15, -9.75, 3.75], [15, -9.75, -3.75], [-6, -7.5, 8.25], [-6, -7.5, -8.25], [-6, -10.5, 6.75], [-6, -10.5, -6.75]]);
const seam = block(21, 1.5, 15, [4.5, -6.75, 0]);
const lip = hull([[16.5, -8.25, 5], [16.5, -8.25, -5], [16.5, -6.75, 5], [16.5, -6.75, -5], [-6, -8.25, 8.75], [-6, -8.25, -8.75], [-6, -6.75, 8.75], [-6, -6.75, -8.75]]);
const teeth = [1, -1].map(side => hull([[14.25, -9.75, side * 1.5], [11.25, -9.75, side * 1.5], [14.25, -9.75, side * 4.5], [11.25, -9.75, side * 4.5], [12.75, -14.25, side * 3]]));
const headShape = paint([
    [armourFaces(true), [skull]],
    ["droneHullDark", [visor, seam]],
    ["serpentEdge", [brow, ...teeth]],
    [armourFaces(false), [jaw]],
    ["serpentPlate", [lip]],
]);
// A cheek blade, hinged at its root, sweeping back and out; the other side is it turned over.
const bladeHinge = [-3, 1.5, 11.25] as const;
const blade = hull([[0, 1.5, 0], [0, -1.5, 0], [3, 1.5, -0.75], [3, -1.5, -0.75], [-18, 0.75, 5.25], [-18, -0.75, 5.25], [-9, 1.5, 3.75], [-9, -1.5, 3.75], [-7.5, 0.75, 8.25], [-7.5, -0.75, 8.25]]);
// The tell's strips along a blade's top, tip first, and the turn that lays them along it.
const stripX = [-15, -10, -5] as const;
const stripLean = Math.atan2(5.25, 18);
const stripEvery = 0.15;
const stripHold = 0.25;
const lockFlash = 0.1;
// The eye: a slit across the snout's visor and one along each cheek, laid along the visor's slope.
const eyeAt = [16.9, 1.875, 0] as const;
const slitAt = [10.5, 2.25, 10.3] as const;
const slitLean = Math.atan2(6, 10.5);
const bladeFaces: Pick = (_centroid, normal) => normal.y > 0.5 ? "serpentPlate" : normal.y < -0.5 ? "droneHullDark" : "serpentEdge";

// The harpoon tip: a narrow tapering body and two prongs reaching back round the cell.
const tipBody = hull([...ring(9, 5.25, 7.5), ...ring(-3, 4.5, 6), [-10.5, 1.5, 0], [-10.5, -1.5, 0]]);
const prongs = [1, -1].map(side => hull([[-1.5, 1.5, side * 3.75], [-1.5, 4.5, side * 3.75], [-1.5, 1.5, side * 6], [-16.5, 3.75, side * 4.5], [-15, 3, side * 3]]));
const tipShape = paint([[armourFaces(false), [tipBody, ...prongs]], ["droneHullDark", [coupling]]]);

// A jaw by the cell, on the tail's upper rear; the other is it turned over.
const cellAt = [-9, 6, 0] as const;
const headCell = [4.5, 7.5] as const;
// Where the tail's cell sits on its piece, before the piece's taper.
const cellLocal = (k: number): [number, number] => k === 0 ? [headCell[0], headCell[1]] : [cellAt[0], cellAt[1] + 0.75];
const jawPlate = hull([[3, 1.5, 0], [3, -1.5, 0], [-4.5, 2.25, 0.75], [-4.5, -2.25, 0.75], [3, 1.5, 1.5], [3, -1.5, 1.5], [-4.5, 2.25, 2.25], [-4.5, -2.25, 2.25]]);
const jawSpread = [4.5, 6] as const;

// A turret: an octagonal graphite drum under a pale collar, twin barrels forward, the lens raised
// in front of them; it turns on its own and sinks into the scale when retracted.
const gunTop = 7.5;
const gunShape = paint([
    ["carrierGraphite", [drum(5.25, 3, [0, gunTop, 0], 8, false)]],
    ["serpentEdge", [drum(5.6, 0.75, [0, gunTop + 1.875, 0], 8, false)]],
    ["carrierGraphiteDeep", [block(6.75, 1.5, 1.5, [5.25, gunTop + 1.5, 1.5]), block(6.75, 1.5, 1.5, [5.25, gunTop + 1.5, -1.5])]],
]);
const lensAt = [6, gunTop + 3.75, 0] as const;
const recoil = 1.5;
const retracted = 3;

const scales = partMeshes(pieceCount - 2, [[scaleShape, paintedToon()]]);
const head = partMeshes(1, [[headShape, paintedToon()]]);
const blades = partMeshes(2, [[paint([[bladeFaces, [blade]]]), paintedToon()]]);
const tip = partMeshes(1, [[tipShape, paintedToon()]]);
const jaws = partMeshes(2, [[paint([["serpentEdge", [jawPlate]]]), paintedToon()]]);
const guns = partMeshes(gunPieces.length, [[gunShape, paintedToon()]]);
const rims = {
    scales: rimmed(scales.meshes[0], [shell, ...skirts]),
    head: rimmed(head.meshes[0], [skull, jaw]),
    blades: rimmed(blades.meshes[0], [blade]),
    tip: rimmed(tip.meshes[0], [tipBody, ...prongs]),
};
// Every glow is one faceted blob, scaled into the eye slit, lenses, lamps, seams and the cell.
const glowCap = 24;
const glow = glowing(new OctahedronGeometry(1, 1), glowCap);
const amber = new Color(color("serpentCell"));
const amberHot = new Color(color("engineHot"));
const eyeRest = new Color(color("droneEye"));
const white = new Color(color("shotEnemyCore"));
const violet = (["carrierCoreDim", "carrierCore", "carrierCoreBright", "carrierCoreHot"] as const).map(role => new Color(color(role)));
const crimson = (["carrierBayDim", "carrierBayWarm", "carrierBayHot", "carrierBayWhite"] as const).map(role => new Color(color(role)));
const dark = new Color(color("carrierBayDead"));

/** The meshes that draw the serpent; add them to the scene once. */
export const serpentMeshes: InstancedMesh[] = [
    ...scales.meshes, ...head.meshes, ...blades.meshes, ...tip.meshes, ...jaws.meshes, ...guns.meshes,
    rims.scales, rims.head, rims.blades, rims.tip, glow,
];
for (const mesh of serpentMeshes) {mesh.visible = false;}

// --- The fight ---------------------------------------------------------------------------------

const scalesLeft = (state: Serpent): number => state.length - 1;
const headAlone = (state: Serpent): boolean => state.length <= 1;
const tailOf = (state: Serpent): number => state.length - 1;
const entered = (state: Serpent): boolean => state.along >= chainLength;

function cruise(state: Serpent): number
{
    if (!entered(state) && state.along < 0) {return enterPace * toughness();}
    const left = scalesLeft(state);
    return cruisePaces[left <= 3 ? 2 : left <= 6 ? 1 : 0] * toughness();
}

// Poses each piece on the circuit behind the head, banking into the bends.
function slither(state: Serpent, dt: number): void
{
    const target = cruise(state);
    state.speed += (target - state.speed) * Math.min(1, dt / easeSeconds);
    state.along += state.speed * dt;
    for (let k = 0; k < state.length; k++)
    {
        const each = state.pieces[k];
        if (!each) {continue;}
        const d = state.along - behind(k);
        const [sx, sy] = pathPoint(d);
        const at = onScreenAt(sx, playTop + sy + state.drop);
        Object.assign(each, { x: at.x, y: at.y, heading: pathHeading(d) });
        const turning = wrap(pathHeading(d + 9) - pathHeading(d - 9));
        const most = k === 0 ? headBankMost : bankMost;
        const want = Math.max(-most, Math.min(most, turning * bankGain));
        each.bank += (want - each.bank) * Math.min(1, dt / bankSeconds);
    }
}

// The turrets track the ship and fire when they face it, from range, one at a time: their reloads
// start once the whole chain is in, and a charged gun waits for its slot.
function fire(state: Serpent, ship: Ship, dt: number, shoot: Shoot | null): void
{
    const target = shipOnScreen(ship);
    const reload = gunReload[scalesLeft(state) < 6 ? 1 : 0] / toughness();
    gunPieces.forEach((k, g) =>
    {
        const gun = state.guns[g];
        const each = state.pieces[k];
        if (!gun || !each) {return;}
        const at = screenOf(each);
        const want = headingOf(target.x - at.x, target.y - at.y);
        const off = wrap(want - gun.aim);
        gun.aim = wrap(gun.aim + Math.sign(off) * Math.min(Math.abs(off), gunTurn * dt));
        const facing = Math.abs(wrap(want - gun.aim));
        const far = Math.hypot(target.x - at.x, target.y - at.y) >= gunRange;
        if (!entered(state)) {return;}
        gun.reload -= dt;
        if (k >= tailOf(state) || (gun.charge >= 0 && facing > gunLoses))
        {
            gun.charge = -1;
            return;
        }
        if (gun.charge < 0)
        {
            if (gun.reload <= 0 && facing <= gunArc && far) {gun.charge = 0;}
            return;
        }
        gun.charge = Math.min(gunCharge, gun.charge + dt);
        if (gun.charge < gunCharge || state.age - state.lastShot < shotGap) {return;}
        if (!far)
        {
            gun.charge = -1;
            return;
        }
        const muzzle = gunPoint(state, k, gun);
        shoot?.(muzzle.x, muzzle.y, airAltitude, ship.x, ship.y, 0, gunPace);
        Object.assign(gun, { charge: -1, reload, fired: state.age });
        state.lastShot = state.age;
    });
}

// Where a turret's lens is, in tiles.
function gunPoint(state: Serpent, k: number, gun: Gun): { x: number; y: number }
{
    const each = state.pieces[k];
    if (!each) {return { x: 0, y: 0 };}
    const at = screenOf(each);
    const reach = lensAt[0] * (taper[k - 1] ?? 1);
    return onScreenAt(at.x + reach * Math.cos(gun.aim), at.y + (reach * Math.sin(gun.aim)) / 2 - lensAt[1]);
}

// The head alone keeps inside this inset of the view before it tells, and turns back at its edges.
const insetX = 36;
const insetY = 40;
const edge = 8;
const diveOvershoot = 24;
const inside = (move: Lunge): boolean => move.sx >= insetX && move.sx <= viewWidth - insetX && move.sy >= playTop + insetY && move.sy <= playBottom - insetY;
const launchX = (x: number): number => Math.max(72, Math.min(viewWidth - 72, x));

// Turns the head towards a screen point at up to `rate` radians a second.
function turnTo(move: Lunge, x: number, y: number, rate: number, dt: number): void
{
    const off = wrap(headingOf(x - move.sx, y - move.sy) - move.heading);
    move.heading = wrap(move.heading + Math.sign(off) * Math.min(Math.abs(off), rate * dt));
}

// One step of the head's attack: sweep to a launch point beside the ship, tell, lock, hold, dive
// through the locked point and a little past it, climb back into the view.
function attack(move: Lunge, target: { x: number; y: number }, dt: number): void
{
    const pace = toughness();
    if (move.mode === "sweep") {sweep(move, target, pace, dt);}
    else if (move.mode === "tell")
    {
        turnTo(move, target.x, target.y, steer * 1.5, dt);
        move.speed = -pullBack / tellSeconds;
        if (move.t >= tellSeconds) {Object.assign(move, { mode: "hold", t: 0, lockX: target.x, lockY: target.y, fromX: move.sx, fromY: move.sy, heading: headingOf(target.x - move.sx, target.y - move.sy) });}
    }
    else if (move.mode === "hold")
    {
        move.speed = 0;
        if (move.t >= holdSeconds) {Object.assign(move, { mode: "dive", t: 0 });}
    }
    else if (move.mode === "dive") {dive(move, pace);}
    else
    {
        turnTo(move, launchX(move.sx), playTop + launchY, climbTurn, dt);
        move.speed = sweepPace * pace;
        if (move.sy < playTop + climbedY && inside(move)) {Object.assign(move, { mode: "sweep", t: 0, side: -move.side });}
    }
}

// To the launch point beside the ship; the tell starts there, or when the sweep runs out inside the view.
function sweep(move: Lunge, target: { x: number; y: number }, pace: number, dt: number): void
{
    const [tx, ty] = [launchX(target.x + move.side * launchSide), playTop + launchY];
    turnTo(move, tx, ty, steer, dt);
    move.speed = sweepPace * pace;
    const there = move.t >= sweepSeconds || Math.hypot(tx - move.sx, ty - move.sy) < 12;
    if (there && inside(move)) {Object.assign(move, { mode: "tell", t: 0 });}
}

// Straight through the locked point and a little past it, or to an edge of the view.
function dive(move: Lunge, pace: number): void
{
    move.speed = divePace * pace;
    const run = Math.hypot(move.sx - move.fromX, move.sy - move.fromY);
    const past = run >= Math.hypot(move.lockX - move.fromX, move.lockY - move.fromY) + diveOvershoot;
    const out = move.sx < edge || move.sx > viewWidth - edge || move.sy < playTop + edge || move.sy > playBottom - edge;
    if (past || out) {Object.assign(move, { mode: "climb", t: 0 });}
}

// The head on its own, moving at its pace in screen game pixels along its heading.
function lunge(state: Serpent, ship: Ship, dt: number): void
{
    const move = state.lunge;
    const each = state.pieces[0];
    if (!move || !each) {return;}
    move.t += dt;
    attack(move, shipOnScreen(ship), dt);
    const [dx, dy] = [Math.cos(move.heading), Math.sin(move.heading) / 2];
    const across = Math.hypot(dx, dy);
    move.sx += (move.speed * dx * dt) / across;
    move.sy += (move.speed * dy * dt) / across;
    const at = onScreenAt(move.sx, move.sy);
    const turning = wrap(move.heading - each.heading);
    Object.assign(each, { x: at.x, y: at.y, heading: move.heading });
    const want = Math.max(-headBankMost, Math.min(headBankMost, (turning / Math.max(dt, 1e-6)) * 0.25));
    each.bank += (want - each.bank) * Math.min(1, dt / bankSeconds);
}

function update(ship: Ship, dt: number, shoot: Shoot | null): void
{
    const state = serpent;
    const head0 = state?.pieces[0];
    if (!state || !head0 || head0.hp <= 0) {return;}
    state.age += dt;
    for (const each of state.pieces)
    {
        Object.assign(each, { px: each.x, py: each.y, pheading: each.heading });
        each.flash = Math.max(0, each.flash - 1);
        each.spark = Math.max(0, each.spark - 1);
    }
    if (headAlone(state))
    {
        state.blades = Math.min(1, state.blades + dt / bladeSeconds);
        lunge(state, ship, dt);
        return;
    }
    slither(state, dt);
    fire(state, ship, dt, shoot);
}

// Each live piece with where it shows (tiles) and its index.
function parts(state: Serpent): { x: number; y: number; k: number }[]
{
    return state.pieces.slice(0, state.length).map((each, k) => ({ x: each.x, y: each.y, k }));
}

function hitAt(state: Serpent, k: number): Hit
{
    const each = state.pieces[k];
    return { kind: "serpent", x: each?.x ?? 0, y: each?.y ?? 0, z: airAltitude, killed: false, points: 0, colours };
}

// Where the tail's cell shows, in tiles, as drawn: on the last scale's upper rear (its taper, ripple
// and bank), or on the head's crown once it is alone.
function cellPoint(state: Serpent): { x: number; y: number }
{
    const k = tailOf(state);
    const each = state.pieces[k];
    if (!each) {return { x: 0, y: 0 };}
    const scaled = k > 0 && k < tipIndex;
    const [x, y0] = cellLocal(k);
    const up = scaled ? y0 * (taper[k - 1] ?? 1) + snapStep(lift(state, k)) : y0;
    const [y, z] = [up * Math.cos(each.bank), up * Math.sin(each.bank)];
    const [c, s] = [Math.cos(each.heading), Math.sin(each.heading)];
    const at = screenOf(each);
    return onScreenAt(at.x + x * c - z * s, at.y + (x * s + z * c) / 2 - y);
}

const cellOn = (state: Serpent): boolean =>
{
    const at = cellPoint(state);
    return outside(at.x, at.y, airAltitude) <= 0;
};
const cellReach = (state: Serpent): number => tailOf(state) === 0 ? headCellRadius : cellRadius;

// A hit on the tail's cell (the head's once alone): it loses hit points, and if they run out it
// comes off and the next scale's jaws open on the cell, or the serpent dies with its head.
function damage(state: Serpent, amount: number): Hit
{
    const k = tailOf(state);
    const each = state.pieces[k];
    const hit = { ...hitAt(state, k), ...cellPoint(state) };
    if (!each) {return hit;}
    each.hp = Math.max(0, each.hp - amount);
    each.flash = flashSteps;
    if (each.hp > 0) {return hit;}
    if (k === 0) {return { ...hit, killed: true, points: headPoints, power: 3, boss: true };}
    state.length = k;
    state.exposed = state.age;
    if (headAlone(state))
    {
        const at = screenOf(state.pieces[0] ?? each);
        state.lunge = { mode: "sweep", t: 0, side: 1, sx: at.x, sy: at.y, heading: state.pieces[0]?.heading ?? 0, speed: sweepPace, lockX: 0, lockY: 0, fromX: 0, fromY: 0 };
        for (const gun of state.guns) {gun.charge = -1;}
    }
    return { ...hit, killed: true, points: piecePoints, power: 1.1 };
}

// The first piece but the tail whose armour a bolt's path crosses.
function armourStruck(state: Serpent, x0: number, y0: number, x1: number, y1: number, tail: number): { along: number; k: number } | null
{
    let best: { along: number; k: number } | null = null;
    for (const each of parts(state))
    {
        if (each.k === tail) {continue;}
        const { along, distance } = closest(x0, y0, x1, y1, each.x, each.y);
        if (distance <= (each.k === 0 ? headRadius : armourRadius) && (!best || along < best.along)) {best = { along, k: each.k };}
    }
    return best;
}

// A bolt strikes the cell wherever its path crosses it; otherwise the first armour it meets sparks
// it off, unless the bolt is headed straight on for the cell, when it flies on through.
function strike(x0: number, y0: number, x1: number, y1: number): Strike | null
{
    const state = serpent;
    if (!state || (state.pieces[0]?.hp ?? 0) <= 0) {return null;}
    const tail = tailOf(state);
    const cell = cellOn(state) ? cellPoint(state) : null;
    if (cell)
    {
        const { along, distance } = closest(x0, y0, x1, y1, cell.x, cell.y);
        if (distance <= cellReach(state)) {return { along, apply: () => damage(state, 1) };}
    }
    const best = armourStruck(state, x0, y0, x1, y1, tail);
    if (!best) {return null;}
    const far = 1000;
    const ahead = cell ? closest(x0, y0, x0 + (x1 - x0) * far, y0 + (y1 - y0) * far, cell.x, cell.y) : null;
    if (ahead && ahead.distance <= cellReach(state) && ahead.along > 0) {return null;}
    const { k } = best;
    return {
        along: best.along, apply: () =>
        {
            const each = state.pieces[k];
            if (each) {each.spark = flashSteps;}
            return hitAt(state, k);
        },
    };
}

function ram(x: number, y: number, reach: number): Hit | null
{
    const state = serpent;
    if (!state || (state.pieces[0]?.hp ?? 0) <= 0) {return null;}
    const touching = parts(state).find(each => Math.hypot(each.x - x, each.y - y) <= (each.k === 0 ? headRadius : armourRadius) + reach);
    return touching ? { ...hitAt(state, touching.k), x, y } : null;
}

function targets(): Target[]
{
    const state = serpent;
    if (!state || (state.pieces[0]?.hp ?? 0) <= 0) {return [];}
    if (!cellOn(state)) {return [];}
    return [{ kind: "serpent", ...cellPoint(state), radius: cellReach(state), hurt: amount => damage(state, amount) }];
}

// --- Drawing -----------------------------------------------------------------------------------

const matrix = new Matrix4();
const part = new Matrix4();
const turn = new Matrix4();
const step = new Matrix4();
const position = new Vector3();
const yaw = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), Math.PI / 4);
const scale = new Vector3(u, h, u);
const shadowKeys = Array.from({ length: pieceCount }, () => ({}));
const texelStep = 0.75;
const snapStep = (value: number): number => Math.round(value / texelStep) * texelStep;

/** A copy of `base` moved by (x, y, z) in its own pixels, then by `then`. */
function offset(base: Matrix4, x: number, y: number, z: number, then?: Matrix4): Matrix4
{
    part.makeTranslation(x, y, z).premultiply(base);
    return then ? part.multiply(then) : part;
}

// How high a scale rides in the ripple running head to tail.
function lift(state: Serpent, k: number): number
{
    const t = (state.age % rippleEvery) - rippleLag * k;
    if (t < 0) {return 0;}
    if (t < 0.1) {return 0.75;}
    if (t < 0.22) {return 1.5;}
    return t < 0.32 ? 0.75 : 0;
}

// A piece's pose blended through the step, in the scene.
function pose(each: Piece, blend: number, size: number, rise: number): Matrix4
{
    const [x, y] = [each.px + (each.x - each.px) * blend, each.py + (each.y - each.py) * blend];
    const heading = each.pheading + wrap(each.heading - each.pheading) * blend;
    snapToView(toScene(x, y, airAltitude, position));
    matrix.compose(position, yaw, scale).multiply(turn.makeRotationY(-heading)).multiply(turn.makeRotationX(each.bank));
    matrix.multiply(turn.makeTranslation(0, snapStep(rise), 0)).multiply(turn.makeScale(1, size, size));
    return matrix;
}

let glows = 0;
// A glow blob at a point of a part, turned `lean` about its up axis and scaled to half-extents `size`.
function glowAt(at: Matrix4, point: readonly [number, number, number], size: readonly [number, number, number], tone: Color | undefined, lean = 0): void
{
    if (glows >= glowCap) {return;}
    glow.setMatrixAt(glows, offset(at, ...point, turn.makeRotationY(lean)).multiply(step.makeScale(...size)));
    glow.setColorAt(glows++, tone ?? dark);
}

// The cell: an amber shell, its core pulsing, white when hit.
function cellCore(state: Serpent): Color
{
    const tail = state.pieces[tailOf(state)];
    if (tail && tail.flash > 0) {return white;}
    return Math.floor(state.age * 4) % 2 === 0 ? amberHot : white;
}

// The tail's cell at (x, y) of its piece, between jaws that spring open as it is exposed.
function drawCell(state: Serpent, at: Matrix4, x: number, y: number): void
{
    const open = Math.min(1, (state.age - state.exposed) / 0.15);
    const spread = jawSpread[0] + (jawSpread[1] - jawSpread[0]) * open;
    [1, -1].forEach((side, i) =>
    {
        jaws.meshes[0]?.setMatrixAt(i, offset(at, x, y - 0.75, side * snapStep(spread - 0.75), side > 0 ? undefined : turn.makeRotationX(Math.PI)));
        jaws.flashes.setX(i, 0);
    });
    glowAt(at, [x, y, 0], [4.5, 3.75, 4.5], amber);
    glowAt(at, [x, y + 1.5, 0], [2.25, 2.25, 2.25], cellCore(state));
}

function lensColour(state: Serpent, gun: Gun): Color | undefined
{
    if (state.age - gun.fired < lensFlash) {return white;}
    if (gun.charge < 0) {return violet[0];}
    return violet[Math.min(3, 1 + Math.floor((gun.charge / gunCharge) * 3))];
}

const flashOf = (each: Piece, full: number): number => each.flash > 0 ? full : each.spark > 0 ? sparkFlash : 0;

function drawGuns(state: Serpent, blend: number): void
{
    let count = 0;
    gunPieces.forEach((k, g) =>
    {
        const each = state.pieces[k];
        const gun = state.guns[g];
        if (!each || !gun || k >= state.length) {return;}
        const tail = k === tailOf(state);
        const at = pose(each, blend, taper[k - 1] ?? 1, lift(state, k));
        const kick = state.age - gun.fired < recoilSeconds ? recoil : 0;
        const mount = offset(at, 0, tail ? -retracted : 0, 0, turn.makeRotationY(-(gun.aim - each.heading))).clone();
        guns.meshes[0]?.setMatrixAt(count, offset(mount, -kick, 0, 0));
        guns.flashes.setX(count++, flashOf(each, scaleFlash));
        if (tail) {return;}
        glowAt(mount, [lensAt[0] - kick, lensAt[1], 0], [3, 3, 3], lensColour(state, gun));
        const blink = gun.charge >= 0 && Math.floor((gun.charge / gunCharge) * 4) % 2 === 0;
        for (const side of [1, -1]) {glowAt(mount, [-3, gunTop + 1.5, side * 4.5], [0.75, 0.75, 0.75], blink ? crimson[2] : crimson[0]);}
    });
    finish(guns.meshes[0], count, guns.flashes);
}

function finish(mesh: InstancedMesh | undefined, count: number, flashes?: { needsUpdate: boolean }, rim?: InstancedMesh): void
{
    for (const each of [mesh, rim])
    {
        if (!each) {continue;}
        each.count = count;
        each.instanceMatrix.needsUpdate = true;
    }
    if (flashes) {flashes.needsUpdate = true;}
}

// Through the head's tell, crimson strips light along its blades a pair at a time from the tips,
// then hold; on the lock its eye slits flash white and swell.
function strip(move: Lunge | null, n: number): Color | undefined
{
    if (!move || (move.mode !== "tell" && move.mode !== "hold")) {return undefined;}
    if (move.mode === "hold") {return crimson[2];}
    const lit = move.t - stripEvery * n;
    if (lit < 0) {return undefined;}
    return lit < stripEvery && move.t < tellSeconds - stripHold ? crimson[3] : crimson[2];
}

function drawEyes(state: Serpent, at: Matrix4, each: Piece): void
{
    const move = state.lunge;
    const locked = move?.mode === "hold" && move.t < lockFlash;
    const tone = locked ? white : eyeRest;
    const swell = locked ? 1.4 : 1;
    glowAt(at, eyeAt, [0.75, 1.1 * swell, 5.25 * swell], each.flash > 0 ? eyeRest : tone);
    for (const side of [1, -1]) {glowAt(at, [slitAt[0], slitAt[1], side * slitAt[2]], [4.5 * swell, 1.125 * swell, 0.75], tone, side * slitLean);}
}

function drawHead(state: Serpent, at: Matrix4): void
{
    const each = state.pieces[0];
    if (!each) {return;}
    head.meshes[0]?.setMatrixAt(0, at);
    head.flashes.setX(0, flashOf(each, headFlash));
    drawEyes(state, at, each);
    const eased = state.blades * state.blades * (3 - 2 * state.blades);
    [1, -1].forEach((side, i) =>
    {
        const hinge = offset(at, bladeHinge[0], bladeHinge[1], side * bladeHinge[2], turn.makeRotationY(side * bladeOpen * eased)).clone();
        if (side < 0) {hinge.multiply(turn.makeRotationX(Math.PI));}
        blades.meshes[0]?.setMatrixAt(i, hinge);
        blades.flashes.setX(i, flashOf(each, headFlash));
        stripX.forEach((x, n) =>
        {
            const tone = strip(state.lunge, n);
            if (tone) {glowAt(hinge, [x, side * 2.25, (-x * 5.25) / 18], [2.25, 1.125, 1.125], tone, stripLean);}
        });
    });
}

// Poses piece `k` (its scale instance is k - 1), its cell if it is the tail, and its shadow.
function drawPiece(state: Serpent, k: number, blend: number, shadows: AirShadow[]): void
{
    const each = state.pieces[k];
    if (!each) {return;}
    const body = k > 0 && k < tipIndex;
    const at = pose(each, blend, body ? taper[k - 1] ?? 1 : 1, body ? lift(state, k) : 0);
    if (k === 0) {drawHead(state, at);}
    else
    {
        const part = body ? scales : tip;
        part.meshes[0]?.setMatrixAt(body ? k - 1 : 0, at);
        part.flashes.setX(body ? k - 1 : 0, flashOf(each, scaleFlash));
    }
    if (k === tailOf(state)) {drawCell(state, at.clone(), ...cellLocal(k));}
    const ground = { x: each.px + (each.x - each.px) * blend, y: each.py + (each.y - each.py) * blend };
    shadows.push({ ...ground, radius: k === 0 ? headShadowRadius : shadowRadius, key: shadowKeys[k] ?? state });
}

function draw(blend: number, shadows: AirShadow[]): void
{
    const state = serpent && (serpent.pieces[0]?.hp ?? 0) > 0 ? serpent : null;
    for (const mesh of serpentMeshes) {mesh.visible = state !== null;}
    if (!state) {return;}
    aimRims();
    glows = 0;
    const scaleCount = Math.max(0, Math.min(state.length, tipIndex) - 1);
    for (let k = 0; k < state.length; k++) {drawPiece(state, k, blend, shadows);}
    finish(head.meshes[0], 1, head.flashes, rims.head);
    finish(blades.meshes[0], 2, blades.flashes, rims.blades);
    finish(scales.meshes[0], scaleCount, scales.flashes, rims.scales);
    finish(tip.meshes[0], state.length > tipIndex ? 1 : 0, tip.flashes, rims.tip);
    finish(jaws.meshes[0], headAlone(state) ? 0 : 2, jaws.flashes);
    drawGuns(state, blend);
    glow.count = glows;
    glow.instanceMatrix.needsUpdate = true;
    if (glow.instanceColor) {glow.instanceColor.needsUpdate = true;}
}

function piece(full: number): Piece
{
    return { hp: full, full, flash: 0, spark: 0, x: 0, y: 0, px: 0, py: 0, heading: 0, pheading: 0, bank: 0 };
}

/** Centres the circuit on a row in the field guide picture, in game pixels. */
export function setSerpentRow(row: number): void
{
    if (!serpent) {return;}
    serpent.drop = row - (upperY + lowerY) / 2;
    slither(serpent, 0);
    for (const each of serpent.pieces) {Object.assign(each, { px: each.x, py: each.y, pheading: each.heading });}
}

/** Where the serpent's live pieces are, head first, for the field guide's checks. */
export function serpentAt(): { x: number; y: number }[]
{
    return serpent && (serpent.pieces[0]?.hp ?? 0) > 0 ? parts(serpent) : [];
}

/** Stage 3's boss: an armoured serpent shot apart from its tail, then its head as it dives. */
export const serpentBoss: Boss = {
    name: "IRON SERPENT",
    enter: () =>
    {
        const body = Math.round(pieceHp * toughness());
        const full = Math.round(headHp * toughness());
        const start = -((isPortrait() ? 64 : 96) + 36);
        serpent = {
            age: 0, along: start, speed: enterPace * toughness(), length: pieceCount, exposed: -1,
            pieces: Array.from({ length: pieceCount }, (_, k) => piece(k === 0 ? full : body)),
            guns: gunPieces.map((_, g) => ({ aim: Math.PI / 2, reload: 1 + g * gunStagger, charge: -1, fired: -1 })),
            lastShot: -1, lunge: null, blades: 0, drop: 0,
        };
        slither(serpent, 0);
        for (const each of serpent.pieces) {Object.assign(each, { px: each.x, py: each.y, pheading: each.heading });}
    },
    left: () => serpent ? (serpent.pieces[0]?.hp ?? 0) > 0 ? 1 : 0 : 1,
    health: () =>
    {
        if (!serpent) {return 1;}
        const pieces = serpent.pieces;
        const left = pieces.slice(0, serpent.length).reduce((sum, each) => sum + each.hp, 0);
        return left / pieces.reduce((sum, each) => sum + each.full, 0);
    },
    reframe: (dx, dy, oldWidth) =>
    {
        if (!serpent) {return;}
        const move = serpent.lunge;
        if (move)
        {
            // Translate the whole locked dive together, keeping its heading and remaining distance.
            move.sx += dx;
            move.sy += dy;
            move.fromX += dx;
            move.fromY += dy;
            move.lockX += dx;
            move.lockY += dy;
        }
        else
        {
            if (oldWidth !== viewWidth && entered(serpent))
            {
                const [from, to] = isPortrait() ? [wide, narrow] : [narrow, wide];
                serpent.along = chainLength + (serpent.along - chainLength) * to.lap / from.lap;
            }
            slither(serpent, 0);
            for (const each of serpent.pieces) {Object.assign(each, { px: each.x, py: each.y, pheading: each.heading });}
        }
    },
    update: (ship, dt, shoot) => { update(ship, dt, shoot); },
    strike,
    ram,
    targets,
    draw,
    save: () => structuredClone(serpent),
    restore: saved => { serpent = structuredClone(saved as Serpent | null) ?? null; },
    clear: () =>
    {
        serpent = null;
        for (const mesh of serpentMeshes) {mesh.visible = false;}
    },
};
