import type { BufferGeometry, MeshBasicMaterial } from "three";
import { BoxGeometry, Color, CylinderGeometry, Float32BufferAttribute, IcosahedronGeometry, LatheGeometry, Matrix4, Quaternion, TorusGeometry, Vector2, Vector3 } from "three";

import type { AirShadow } from "./air-shadows.ts";
import type { Boss } from "./bosses.ts";
import { sendGroup } from "./enemies.ts";
import type { Hit, Shoot, Strike, Target } from "./enemy-parts.ts";
import { closest, enemyToughness, merge, partMeshes } from "./enemy-parts.ts";
import { pixelHeight as h, pixelWidth as u, playTop, screenOffsetToWorld, screenToWorld, snapToView, toScene, viewHeight, viewWidth, worldOffsetToScreen, worldToScreen } from "./iso.ts";
import { aimRims, block, drum, glowing, hull, paint, paintedToon, plate, rimmed, solid } from "./painted.ts";
import type { Role } from "./palette.ts";
import { color } from "./palette.ts";
import type { Pattern } from "./paths.ts";
import type { Ship } from "./ship.ts";
import { trailGap, trailSmoke } from "./smoke.ts";
import { toon } from "./toon.ts";
import { airAltitude } from "./world.ts";

// Stage 2's boss, the "Ossuary": two faceted bone hulls, each a beetle-like body with a skull of a
// prow and a swept oxblood horn, joined by an open graphite ring round a caged violet core, built
// like the creatures from few big flat-shaded solids painted face by face. It settles in the top
// half of the view and drifts from side to side. Its two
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
    row?: number;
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
const bayOffsets = [-60, 60] as const;
const deckTop = 10;
// The ring and its core ride this many game pixels above the hulls, on struts rising to it.
const lift = 22;
const coreTop = 4 + lift;
const armTip = 26;
// Hit circles in tiles: the bays and the core, and the hulls (against the ship ramming them) as
// circles along them (`hullSpots`).
const partRadius = 0.55;
const hullRadius = 0.95;
// Hit points (times the toughness) and points for each bay and the core.
const bayHp = 40;
const coreHp = 60;
const bayPoints = 1500;
const corePoints = 5000;
/** The carrier's hit points and points per bay and for its core at stage 1, for the field guide. */
export const carrierStats = { bayHp, coreHp, bayPoints, corePoints } as const;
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
const shadowSpots = [bayOffsets[0], 0, bayOffsets[1]] as const;

// The carrier in its own game pixels (scaled into the scene by its matrix): x along its span
// (screen right), y up, z to its front (towards the viewer). On screen a pixel across is 4/3 of a
// texel, a pixel up 4/3 and a pixel along z 2/3, so sizes step by 0.75 across and up and by 1.5
// along z. Two hulls at x = ±hullX run front to back, each then turned outward (`splay`); their
// decks are at y = `deck`, the ring and core sit between them.
// Far enough out that the turned hulls' sterns pass under the raised ring, clear of its saddles.
const hullX = bayOffsets[1];
const deck = 8.25;
// The bay pit on each hull's deck; the doors slide apart over its raised frame, and the hangar arm
// lies in it, hinged at its rear.
const bayZ = -1.5;
const rimTop = deck + 1.5;
const doorY = rimTop + 0.75;
const doorShut = 6;
const doorTravel = 6.75;
const armHinge = [0, deck + 0.75, -15] as const;
// It rises steeply enough to show from the camera's 30° down: much flatter and it points at the viewer.
const armRise = (50 * Math.PI) / 180;
// Turrets at each hull's outer prow and stern corners: the prow's barrel points forward, the
// stern's outward; recoil and muzzle flash after a fan.
const turrets = [{ x: 9, z: 30, out: false }, { x: 10.5, z: -27, out: true }] as const;
const turretTop = deck + 1.875;
const barrel = 6;
const recoil = 2.25;
const kick = 0.25;
const muzzleFlash = 0.12;
// Lamps along each hull's inner shoulder, chasing; the ring's pips light in turn before a ring volley.
const lamps = [-16.5, -4.5, 7.5, 16.5] as const;
const lampAt = [15.75, 6.75] as const;
const lampChase = 8;
// A low engine housing on each stern, a little to the inner side, with two glowing cooling slots.
const engineX = 3;
const engineZ = -43.5;
const engineTop = 7.75;
const pips = 6;
const pipTell = 0.5;
// The ring's plates and pips turn round its still tube, faster as the cage opens; the hulls bob in
// counter-phase, a texel at a time; the core pulses open.
const ringTurn = 0.15;
const ringRush = 0.6;
const ringRadius = 26.25;
const bobSeconds = 3;
const texelStep = 0.75;
const coreY = 4.5;
const pulse = 0.08;
// The cage's petals swing out over the last of the shutter time, fully open when the core can be hit.
const petalSwing = (70 * Math.PI) / 180;
const petalSeconds = 0.6;
const petalBase = [9.5, -4] as const;
// A destroyed bay's hull rolls outward and sags, its doors jammed askew.
const deadRoll = (6 * Math.PI) / 180;
const deadSag = 1.5;
// Tell: the frame blinks from 3 to 8 Hz over its last 1.2 s.
const blinkFrom = 3;
const blinkTo = 8;
const blinkSeconds = 1.2;

/** A screen offset in game pixels from the carrier's centre for a point in its own pixels. */
const onScreen = (x: number, y: number, z: number): { x: number; y: number } => ({ x, y: z / 2 - y });

// Each hull is turned a quarter of a right angle outward, so it lies along one of the view's
// isometric axes (as buildings and the gunships do) instead of pointing straight at the viewer: its
// prow towards the lower left or right, its side face showing. Bays sit on the turning point, so they stay put on screen.
const splay = Math.PI / 4;
/** A screen offset from the carrier's centre for a point in one hull's own pixels. */
function onHull(side: number, x: number, y: number, z: number): { x: number; y: number }
{
    const [c, s] = [Math.cos(side * splay), Math.sin(side * splay)];
    return onScreen(side * hullX + c * x + s * z, y, c * z - s * x);
}
// Hit circles against the ship ramming it: along each hull and over the ring.
const hullSpots = [{ x: 0, y: -lift }, ...[-1, 1].flatMap(side => [-40, 0, 40].map(z => onHull(side, 0, 0, z)))];

// Where a gun's muzzle is, as a screen offset: guns 0 and 1 on the left hull's prow and stern, 2 and 3 the right's.
function gunMuzzle(gun: number): { x: number; y: number }
{
    const side = gun < 2 ? -1 : 1;
    const turret = turrets[gun % 2] ?? turrets[0];
    return onHull(side, side * (turret.x + (turret.out ? barrel + 3 : 0)), turretTop, turret.z + (turret.out ? 0 : barrel + 3));
}

// How far the cage's petals have swung open, 0 to 1, over the last `petalSeconds` of the shutters.
function cageOpen(state: Carrier): number
{
    const span = petalSeconds * shutterRate;
    return Math.max(0, Math.min(1, (state.shutters - (1 - span)) / span));
}

const snapStep = (value: number): number => Math.round(value / texelStep) * texelStep;
const smoothstep = (t: number): number => t * t * (3 - 2 * t);
const box = (x: number, y: number, z: number, at: readonly [number, number, number]): BufferGeometry => new BoxGeometry(x, y, z).translate(...at);
const upright = (radius: number, tall: number, at: readonly [number, number, number], sides = 8): BufferGeometry => new CylinderGeometry(radius, radius, tall, sides).translate(...at);
type Point = [number, number, number];

// Cross-sections at z, given as their +x half (x, y) and mirrored across the hull's middle.
const mirrored = (rows: readonly (readonly [number, readonly (readonly [number, number])[]])[]): Point[] =>
    rows.flatMap(([z, half]) => half.flatMap(([x, y]): Point[] => x === 0 ? [[0, y, z]] : [[x, y, z], [-x, y, z]]));

// Faces by how they face, as the creatures and the serpent read: a lit crown, bone slopes, shaded
// flanks and a graphite underside; the prow's highest facets ivory.
const boneFaces = (crown: Role) => (_centroid: Vector3, normal: Vector3): Role =>
{
    if (normal.y > 0.88) {return crown;}
    if (normal.y > 0.8) {return "carrierBone";}
    if (normal.y < -0.2) {return "carrierGraphite";}
    return "carrierBoneShade";
};
// The prow in three values: its crown lit, the slopes either side bone, its cheeks shaded.
const prowFaces = (_centroid: Vector3, normal: Vector3): Role =>
{
    if (normal.y > 0.97) {return "carrierIvory";}
    if (normal.y > 0.85) {return "carrierBoneLight";}
    if (normal.y > 0.65) {return "carrierBone";}
    if (normal.y < -0.2) {return "carrierGraphite";}
    return "carrierBoneShade";
};
const darkFaces = (_centroid: Vector3, normal: Vector3): Role =>
{
    if (normal.y > 0.6) {return "carrierGraphiteLight";}
    if (normal.y < -0.3) {return "carrierGraphiteDeep";}
    return "carrierGraphite";
};

// One hull's masses, `out` the side its outer edge faces: a faceted body with broad sloping
// shoulders and a level deck for the bay, a crowned skull of a prow with a dark jaw under it, a
// tapered keel and a swept horn at the outer stern, oxblood on its outer face.
function shell(out: number): Record<"body" | "prow" | "keel" | "jaw" | "horn", BufferGeometry>
{
    return {
        body: hull(mirrored([
            [-49.5, [[9, 6], [12, 3.75], [9, -0.75], [6, -3]]],
            [-34.5, [[13.5, deck], [17.25, 4.5], [15, 0], [9, -3.75]]],
            [18, [[14.25, deck], [17.25, 4.5], [15, -0.75], [9, -3.75]]],
            [27, [[12, 7.5], [15, 3], [12, -1.5], [7.5, -3]]],
        ])),
        prow: hull(mirrored([
            [21, [[0, 9.75], [12, 8.25], [15.75, 3], [12, -1.5]]],
            [33, [[0, 11.25], [6, 9], [13.5, 3], [9, -3]]],
            [48, [[0, 6.75], [4.5, 5.25], [7.5, 0]]],
            [54, [[0, 3.75], [4.5, 1.5], [3, -2.25]]],
        ])),
        keel: hull(mirrored([[-45, [[4.5, -2.25], [4.5, -6]]], [-15, [[9, -2.25], [9, -6]]], [15, [[9, -2.25], [9, -6]]], [48, [[4.5, -2.25], [4.5, -6]]]])),
        jaw: hull(mirrored([[42, [[6, -1.5], [5.25, -3.75]]], [55.5, [[3, -1.5], [2.25, -3.75]]]])),
        horn: hull(([[14.25, deck, -12], [17.25, 4.5, -15], [12, 6, -48], [17.25, 4.5, -45], [24, 19.5, -52.5], [22.5, 16.5, -46.5]] as const).map(([x, y, z]): Point => [out * x, y, z])),
    };
}

// The horn oxblood on both sides, lighter on top; the body's inner flank, the side the turned hull
// shows the viewer, an oxblood band under its bone shoulder.
const hornFaces = (centroid: Vector3, normal: Vector3): Role =>
{
    if (Math.abs(normal.x) > 0.3) {return normal.y > 0.3 ? "carrierOxbloodLight" : "carrierOxblood";}
    return boneFaces("carrierBoneLight")(centroid, normal);
};
// The struts in the oxblood accent, so they stand off the bone hulls and the graphite ring.
const strutFaces = (_centroid: Vector3, normal: Vector3): Role =>
{
    if (normal.y > 0.55) {return "carrierOxbloodLight";}
    if (normal.y < -0.3) {return "carrierGraphiteDeep";}
    return "carrierOxblood";
};
const bodyFaces = (out: number) => (centroid: Vector3, normal: Vector3): Role =>
    normal.x * out < -0.7 && normal.y > -0.5 && normal.y < 0.45 ? "carrierOxblood" : boneFaces("carrierBoneLight")(centroid, normal);
// The prow's face: a dark eye socket on each slope under the crown, a little proud of it.
function sockets(): BufferGeometry[]
{
    const surface = (x: number, z: number): number =>
    {
        const t = (z - 33) / 15;
        const crown = 11.25 + t * (6.75 - 11.25);
        const [edgeX, edgeY] = [6 + t * (4.5 - 6), 9 + t * (5.25 - 9)];
        return crown + ((edgeY - crown) * x) / edgeX;
    };
    return [-1, 1].map(side => hull(([[3, 38.25], [5.25, 38.25], [3, 42.75], [5.25, 42.75]] as const)
        .flatMap(([x, z]): Point[] => [[side * x, surface(x, z) - 0.3, z], [side * x, surface(x, z) + 0.6, z]])));
}

// One hull: the masses above painted face by face, the bay's dark bed inside four bevelled rails,
// the arm's hinge, the turrets (a dark eight-sided base under a clipped, sloping cap) and a bevelled
// engine housing on the stern.
function buildHull(out: number): BufferGeometry
{
    const { body, prow, keel, jaw, horn } = shell(out);
    const rails = [
        plate(28.5, 1.5, 4.5, [0, deck + 0.75, bayZ - 17.25], 1.5, 0, 0.75),
        plate(28.5, 1.5, 4.5, [0, deck + 0.75, bayZ + 17.25], 1.5, 0, 0.75),
        plate(2.25, 1.5, 30, [-13.125, deck + 0.75, bayZ], 0, 0, 0.75),
        plate(2.25, 1.5, 30, [13.125, deck + 0.75, bayZ], 0, 0, 0.75),
    ];
    const capAt = (turret: (typeof turrets)[number]): BufferGeometry => hull(Array.from({ length: 8 }, (_, i): Point[] =>
    {
        const a = ((i + 0.5) / 8) * Math.PI * 2;
        return [[out * turret.x + Math.cos(a) * 3.75, turretTop - 0.75, turret.z + Math.sin(a) * 3.75], [out * turret.x + Math.cos(a) * 2.25, turretTop + 0.75, turret.z + Math.sin(a) * 2.25]];
    }).flat());
    return paint([
        [bodyFaces(out), [body]],
        [prowFaces, [prow]],
        [hornFaces, [horn]],
        [darkFaces, [keel, ...rails, plate(12, 1.5, 9, [-out * engineX, engineTop - 0.75, engineZ], 1.5, 0, 0.75), ...turrets.map(capAt)]],
        ["carrierGraphiteDeep", [
            jaw,
            ...sockets(),
            block(24, 0.15, 33, [0, deck + 0.075, bayZ]),
            drum(1.5, 6, [armHinge[0], armHinge[1], armHinge[2]], 6),
            ...turrets.map(turret => drum(4.5, 2.25, [out * turret.x, deck, turret.z], 8, false)),
        ]],
    ]);
}

// A door leaf: a shallow folded shell, a wing case with a ridge along it and its outer corners
// clipped, and one bone lip on the edge that meets the other leaf (+x; the right leaf turns round).
const leafShell = plate(12, 1.5, 30, [0, 0, 0], 1.5, 2.25, 1.5);
const leaf = paint([[darkFaces, [leafShell]], ["carrierBone", [block(1.5, 1.8, 30, [5.25, 0.15, 0])]]]);
// The ring's still parts: a flat-shaded graphite tube and the bone struts to the hulls, widening
// towards them.
const tubeShape = solid(new TorusGeometry(ringRadius, 4.5, 6, 12).rotateX(Math.PI / 2).translate(0, 2.25 + lift, 0), centroid =>
{
    const across = Math.hypot(centroid.x, centroid.z) || 1;
    return new Vector3((centroid.x / across) * ringRadius, 2.25 + lift, (centroid.z / across) * ringRadius);
});
// Each strut rises about 30° on screen, from a broad root cut along the
// turned hull's inner flank and buried in its shoulder to a narrow neck tucked into the front of the
// raised tube, under the passing saddles, with a raised crown along it.
const neckTurn = (25 * Math.PI) / 180;
const [neckX, neckZ] = [Math.cos(neckTurn) * ringRadius, Math.sin(neckTurn) * ringRadius];
// The root, in the right hull's own pixels (inner flank, behind its bay), turned into the carrier's.
const rootOn = (x: number, y: number, z: number): Point => [hullX + Math.SQRT1_2 * (x + z), y, Math.SQRT1_2 * (z - x)];
const strutPoints: Point[] = [
    ...[-3.75, 3.75].flatMap((t): Point[] => [[neckX - t * 0.57, lift - 0.75, neckZ + t * 0.82], [neckX - t * 0.57, lift + 1.5, neckZ + t * 0.82]]),
    [neckX, lift + 3, neckZ],
    ...[-6, 6].flatMap((t): Point[] => [rootOn(-9, -0.75, -15 + t), rootOn(-9, 4.5, -15 + t)]),
    rootOn(-6, 7.5, -18), rootOn(-6, 7.5, -12),
];
const strutShapes = [-1, 1].map(side => hull(strutPoints.map(([x, y, z]): Point => [side * x, y, z])));
// Its turning parts: three big crowned bone saddles over the tube, with dark bezels for the pips.
const around = (shape: BufferGeometry, i: number, offset = 0): BufferGeometry => shape.translate(ringRadius, 0, 0).rotateY(((i + offset) / pips) * Math.PI * 2);
const saddleShapes = Array.from({ length: 3 }, (_, i) => around(plate(12, 3.75, 16.5, [0, 4.875, 0], 2.25, 1.5, 1.5), i * 2));
const hulls = [-1, 1].map(out => partMeshes(1, [[buildHull(out), paintedToon()]]));
const doors = partMeshes(4, [[leaf, paintedToon()]]);
const arms = partMeshes(2, [[paint([
    [boneFaces("carrierBoneLight"), [hull(mirrored([[0, [[2.25, -0.75], [2.25, 0.75]]], [18, [[1.5, -0.75], [1.5, 0.75]]]]))]],
    ["carrierGraphiteDeep", [block(4.5, 1.5, 3, [0, 0, 19.5])]],
]), paintedToon()]]);
const barrels = partMeshes(4, [[box(2.25, 1.5, barrel, [0, 0, barrel / 2 + 3]), toon({ color: "carrierGraphite" })]]);
const ring = partMeshes(1, [[paint([
    [boneFaces("carrierBoneLight"), saddleShapes],
    ["carrierGraphiteDeep", Array.from({ length: pips }, (_, i) => around(block(4.5, 0.6, 4.5, [0, 6.3, 0]), i, 0.5))],
]), paintedToon()]]);
const hub = partMeshes(1, [[paint([[darkFaces, [tubeShape]], [strutFaces, strutShapes]]), paintedToon()]]);
// Three bone petals, each a 120° shell of the cage in four flat facets, centred on +x and hinged at
// its base rim: bone outside, shaded inside, and a third of the graphite cap baked into its top.
const petalShape = [[petalBase[0], petalBase[1]], [10.5, 3], [9, 8.25], [4.5, 12], [1.5, 12.75]].map(([r, y]) => new Vector2(r, y));
// Each shell is two-sided in its geometry, not its material: the air mask draws front faces only,
// and an opened petal's inside must stay in it (and in focus).
function twoSided(geometry: BufferGeometry): BufferGeometry
{
    const outside = geometry.toNonIndexed();
    outside.computeVertexNormals();
    const inside = outside.clone();
    const position = inside.getAttribute("position");
    const normal = inside.getAttribute("normal");
    for (let i = 0; i < position.count; i += 3)
    {
        for (const attribute of [position, normal])
        {
            const [x, y, z] = [attribute.getX(i + 1), attribute.getY(i + 1), attribute.getZ(i + 1)];
            attribute.setXYZ(i + 1, attribute.getX(i + 2), attribute.getY(i + 2), attribute.getZ(i + 2));
            attribute.setXYZ(i + 2, x, y, z);
        }
        for (let k = i; k < i + 3; k++) {normal.setXYZ(k, -normal.getX(k), -normal.getY(k), -normal.getZ(k));}
    }
    return merge([outside, inside]);
}
const petalFaces = (centroid: Vector3, normal: Vector3): Role =>
{
    if (centroid.y > 11) {return "carrierGraphite";}
    if (normal.x * centroid.x + normal.z * centroid.z < 0) {return "carrierBoneShade";}
    if (centroid.y > 6) {return "carrierBoneLight";}
    return centroid.y > 3 ? "carrierBone" : "carrierBoneShade";
};
const petalGeometry = twoSided(new LatheGeometry(petalShape, 4, Math.PI / 2 - Math.PI / 3 + 0.2, (Math.PI * 2) / 3 - 0.4));
petalGeometry.deleteAttribute("uv");
const petals = partMeshes(3, [[paint([[petalFaces, [petalGeometry]]]), paintedToon()]]);
const rims = [
    rimmed(hulls[0]?.meshes[0], Object.values(shell(-1))),
    rimmed(hulls[1]?.meshes[0], Object.values(shell(1))),
    rimmed(doors.meshes[0], [leafShell]),
    rimmed(ring.meshes[0], saddleShapes),
    rimmed(hub.meshes[0], [tubeShape, ...strutShapes]),
];

// The glowing parts draw unlit, coloured per instance.
const bayGlow = glowing(plate(9, 0.2, 21, [0, deck + 0.2, bayZ], 1.5), 2);
const frameGlow = glowing(merge([box(27, 0.2, 3, [0, rimTop + 0.1, bayZ - 16.5]), box(27, 0.2, 3, [0, rimTop + 0.1, bayZ + 16.5]), box(1.5, 0.2, 30, [-12.75, rimTop + 0.1, bayZ]), box(1.5, 0.2, 30, [12.75, rimTop + 0.1, bayZ])]), 2);
const lampGlow = glowing(box(1.5, 0.75, 1.5, [0, 0, 0]), 2 * lamps.length);
const engineGlow = glowing(box(7.5, 0.3, 4.5, [0, 0, 0]), 2);
const muzzleGlow = glowing(upright(1.8, 1.2, [0, 0, 0], 8).rotateX(Math.PI / 2).translate(0, 0, barrel + 3), 4);
const pipGlow = glowing(box(3, 0.6, 3, [ringRadius, 6.7, 0]), pips);
// The core: a violet cup open at the top, round a brighter faceted heart that shows over its rim.
// The core: one faceted violet gem, unlit, each facet a shade by how it faces the viewer, so its
// edges are straight lines rather than a stepped circle; its state's colour tints it.
function gem(): BufferGeometry
{
    const shape = new IcosahedronGeometry(7, 0);
    shape.computeVertexNormals();
    const normal = shape.getAttribute("normal");
    const towards = new Vector3(0, 0.7, 0.7).normalize();
    const shades: number[] = [];
    for (let i = 0; i < normal.count; i += 3)
    {
        const facing = new Vector3().fromBufferAttribute(normal, i).dot(towards);
        const shade = 0.5 + 0.5 * Math.max(0, facing);
        for (let k = 0; k < 3; k++) {shades.push(shade, shade, shade);}
    }
    shape.setAttribute("color", new Float32BufferAttribute(shades, 3));
    return shape;
}
const coreGem = glowing(gem(), 1);
(coreGem.material as MeshBasicMaterial).vertexColors = true;
const bayRamp = (["carrierBayDim", "carrierBayWarm", "carrierBayHot", "carrierBayWhite"] as const).map(role => new Color(color(role)));
const dead = new Color(color("carrierBayDead"));
const engineLit = new Color(color("carrierEngine"));
const violet = (["carrierCoreDim", "carrierCore", "carrierCoreBright", "carrierCoreHot"] as const).map(role => new Color(color(role)));

/** The meshes that draw the carrier; add them to the scene once. */
export const carrierMeshes = [
    ...hulls.flatMap(each => each.meshes), ...doors.meshes, ...arms.meshes, ...barrels.meshes, ...ring.meshes, ...hub.meshes, ...petals.meshes,
    ...rims, bayGlow, frameGlow, lampGlow, engineGlow, muzzleGlow, pipGlow, coreGem,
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
    const sx = viewWidth / 2 + Math.min(swingX, viewWidth / 2 - hullX - 46) * Math.sin(driftRate * state.drift);
    const sy = playTop + (state.row ?? homeY) + swingY * Math.sin(2 * driftRate * state.drift + 1);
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
        const core = partAt(state, 0, -lift);
        for (let i = 0; i < ringOrbs; i++) {shoot(core.x, core.y, airAltitude, ship.x, ship.y, (i / ringOrbs) * Math.PI * 2, ringPace);}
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
        each.puff = trailGap(each.hp > 0 ? damagedSmokeEvery : smokeEvery);
        if (each.hp > 0)
        {
            const at = partAt(state, bayOffsets[i] ?? 0, -deckTop);
            trailSmoke(at.x, at.y, airAltitude + 6);
            return;
        }
        // A wrecked bay billows: two big puffs from either side of its pit.
        for (const across of [-4, 4])
        {
            const at = partAt(state, (bayOffsets[i] ?? 0) + across, -deckTop);
            trailSmoke(at.x, at.y, airAltitude + 6, 1.15);
        }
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
    const touching = hullSpots.some(spot =>
    {
        const at = partAt(state, spot.x, spot.y);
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
    return bayRamp[Math.floor(cycles * 2) % 2 === 0 ? 2 : 1] ?? dead;
}

// The core's glow: dim while caged; open, bright violet, white when hit and before a ring volley.
function coreColour(state: Carrier): Color
{
    if (!coreOpen(state)) {return violet[0] ?? dead;}
    if (state.core.flash > 0) {return violet[3] ?? dead;}
    return violet[ringNext(state, gunTell) ? 3 : 2] ?? dead;
}

const ringNext = (state: Carrier, within: number): boolean => coreOpen(state) && (state.volleys + 1) % 2 === 0 && state.reload < within;

// How far a bay's doors have slid open, 0 to 1.
function doorsOpen(each: Bay): number
{
    if (each.open < 0) {return 0;}
    return Math.min(1, each.open / doorSlide, (openFor - each.open) / doorSlide);
}

// How far a bay's arm has risen, 0 to 1: eased up to full by the launch, so the drones leave its
// tip at full reach, and down with the doors.
function armUp(each: Bay): number
{
    if (each.open < 0) {return 0;}
    return smoothstep(Math.min(1, each.open / launchAt, (openFor - each.open) / doorSlide));
}

// One hull: bobbing against the other, dipping when its bay is hit, rolled outward and sagging
// once its bay is destroyed; its doors, arm, turrets, lamps and engines ride on it.
function drawHull(state: Carrier, i: number): void
{
    const each = state.bays[i];
    const side = i === 0 ? -1 : 1;
    const alive = (each?.hp ?? 0) > 0;
    const bob = Math.sin((state.age / bobSeconds) * Math.PI * 2 + i * Math.PI);
    const drop = alive ? (each?.flash ? texelStep : 0) : deadSag;
    hullMatrix.copy(offset(matrix, side * hullX, snapStep(bob - drop), 0, turn.makeRotationY(side * splay).multiply(step.makeRotationZ(alive ? 0 : -side * deadRoll))));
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
        const slide = snapStep(doorShut + doorTravel * (alive ? open : side < 0 ? 0.45 : 0.15));
        const skew = (side > 0 ? Math.PI : 0) + (alive ? 0 : side < 0 ? -0.22 : -0.11);
        doors.meshes[0]?.setMatrixAt(door, offset(hullMatrix, side * slide, doorY + (alive ? 0 : 0.6), bayZ, turn.makeRotationY(skew)));
        doors.flashes.setX(door, each?.flash ? 1 : 0);
    }
    arms.meshes[0]?.setMatrixAt(i, offset(hullMatrix, armHinge[0], armHinge[1], armHinge[2], turn.makeRotationX(-armRise * (alive && each ? armUp(each) : 0.3))));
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
        lampGlow.setMatrixAt(i * lamps.length + l, offset(hullMatrix, -side * lampAt[0], lampAt[1], z));
        lampGlow.setColorAt(i * lamps.length + l, alive ? bayRamp[chased === l ? 2 : 0] ?? dead : dead);
    });
    engineGlow.setMatrixAt(i, offset(hullMatrix, -side * engineX, engineTop + 0.15, engineZ));
    engineGlow.setColorAt(i, alive ? engineLit : dead);
}

// A muzzle ring: charging up through the violet ramp before its side's fan, flashing white just after.
function muzzleColour(state: Carrier, i: number): Color
{
    if (state.side === i && state.age - state.fired < muzzleFlash) {return violet[3] ?? dead;}
    const nextSide = state.volleys % 2 === 0 ? 0 : 1;
    const charging = state.settled && nextSide === i && state.reload < gunTell && !ringNext(state, Number.POSITIVE_INFINITY);
    if (!charging) {return violet[0] ?? dead;}
    return violet[state.reload < gunTell / 2 ? 3 : 1] ?? dead;
}

// The ring turning with its pips, the struts and cap, the cage's petals and the core within.
function drawRing(state: Carrier): void
{
    ring.meshes[0]?.setMatrixAt(0, offset(matrix, 0, lift, 0, turn.makeRotationY(state.spin)));
    hub.meshes[0]?.setMatrixAt(0, matrix);
    // Before a ring volley the pips light one after another.
    const lit = ringNext(state, pipTell) ? Math.ceil((1 - state.reload / pipTell) * pips) : 0;
    for (let p = 0; p < pips; p++)
    {
        pipGlow.setMatrixAt(p, offset(matrix, 0, lift, 0, turn.makeRotationY(state.spin + ((p + 0.5) / pips) * Math.PI * 2)));
        pipGlow.setColorAt(p, violet[p < lit ? 3 : 1] ?? dead);
    }
    const swing = petalSwing * smoothstep(cageOpen(state));
    const struck = state.core.flash > 0 && !coreOpen(state) ? Math.floor(state.age * 7) % 3 : -1;
    for (let p = 0; p < 3; p++)
    {
        // Turned to its place round the cage, then swung out about its base rim.
        const hinge = offset(matrix, 0, lift, 0, turn.makeRotationY((p / 3) * Math.PI * 2)).multiply(step.makeTranslation(petalBase[0], petalBase[1], 0));
        hinge.multiply(step.makeRotationZ(-swing)).multiply(step.makeTranslation(-petalBase[0], -petalBase[1], 0));
        petals.meshes[0]?.setMatrixAt(p, hinge);
        petals.flashes.setX(p, p === struck ? 1 : 0);
    }
    const size = coreOpen(state) ? 1 + pulse * Math.sin(state.age * Math.PI * 4) : 1;
    // It turns slowly against the ring, so its facets catch the light in turn.
    coreGem.setMatrixAt(0, offset(matrix, 0, coreY + lift, 0, turn.makeRotationY(-state.spin / 2)).multiply(step.makeScale(size, size, size)));
    coreGem.setColorAt(0, coreColour(state));
}

// Poses the carrier `blend` through the last step, with a row of blob shadows under it.
function draw(blend: number, shadows: AirShadow[]): void
{
    const state = carrier?.core.hp ? carrier : null;
    // Hidden outside its fight, its meshes don't even reach the GPU.
    for (const mesh of carrierMeshes) {mesh.visible = state !== null;}
    if (!state) {return;}
    const [x, y] = [state.px + (state.x - state.px) * blend, state.py + (state.y - state.py) * blend];
    aimRims();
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

/** Sets the carrier's drift height in the guide, in game pixels below the top of the play area. */
export function setCarrierRow(row: number | undefined): void
{
    if (carrier) {carrier.row = row;}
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
    reframe: () =>
    {
        if (!carrier?.settled) {return;}
        const at = home(carrier);
        Object.assign(carrier, { x: at.x, y: at.y, px: at.x, py: at.y });
    },
    update: (ship, dt, shoot) => { update(ship, dt, shoot); },
    strike,
    ram,
    targets,
    draw,
    save: () => structuredClone(carrier),
    restore: saved => { carrier = structuredClone(saved as Carrier | null) ?? null; },
    clear: () =>
    {
        carrier = null;
        for (const mesh of carrierMeshes) {mesh.visible = false;}
    },
};
