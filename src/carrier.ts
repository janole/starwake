import type { MeshToonMaterial, Side } from "three";
import { BackSide, BoxGeometry, BufferGeometry, Color, CylinderGeometry, DoubleSide, Float32BufferAttribute, FrontSide, InstancedMesh, LatheGeometry, Matrix4, MeshBasicMaterial, Quaternion, SphereGeometry, TorusGeometry, Vector2, Vector3 } from "three";

import type { AirShadow } from "./air-shadows.ts";
import type { Boss } from "./bosses.ts";
import { sendGroup } from "./enemies.ts";
import type { Hit, Shoot, Strike, Target } from "./enemy-parts.ts";
import { closest, enemyToughness, merge, partMeshes } from "./enemy-parts.ts";
import { smoke } from "./explosions.ts";
import { frameHeight, frameWidth, margin, pixelHeight as h, pixelWidth as u, screenOffsetToWorld, screenToWorld, snapToView, toScene, viewHeight, viewWidth, worldOffsetToScreen, worldToScreen } from "./iso.ts";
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
const bayOffsets = [-51.75, 51.75] as const;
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
// (screen right), y up, z to its front (towards the viewer). On screen a pixel across is 4/3 of a
// texel, a pixel up 4/3 and a pixel along z 2/3, so sizes step by 0.75 across and up and by 1.5
// along z: every edge and detail then covers whole texels on a level hull. Two hulls at x = ±hullX
// run front to back; their decks are at y = `deck`, the ring and core sit between them.
const hullX = 51.75;
const deck = 8.25;
const halfWidth = 15.75;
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
// Lamps along each hull's inner edge, chasing; the ring's pips light in turn before a ring volley.
const lamps = [-16.5, -4.5, 7.5, 16.5] as const;
const lampChase = 8;
// A low engine block on each stern, a little to the inner side, with three glowing cooling slots.
const engineX = 3;
const engineZ = -45;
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

const snapStep = (value: number): number => Math.round(value / texelStep) * texelStep;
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

// The prow: 30 long from z = 24, narrowing from the hull's width to 12 and dropping 4.5, so its
// sides run at a clean 1:2 on screen. Its top height and half-width along it:
const prowStart = 24;
const prowLong = 30;
const prowDrop = 4.5;
const prowTop = (z: number): number => deck - (prowDrop * (z - prowStart)) / prowLong;
const prowHalf = (z: number): number => halfWidth - ((halfWidth - 6) * (z - prowStart)) / prowLong;

// An armour plate lying on the prow's slope, `x0` to `x1` across (signed) from `z0` to `z1`,
// standing `rise` proud of it, its outer edge following the taper.
function cheek(side: number, z0: number, z1: number): BufferGeometry
{
    const geometry = new BoxGeometry(1, 1, 1);
    const position = geometry.getAttribute("position");
    const rise = 0.75;
    const thick = 1.5;
    for (let i = 0; i < position.count; i++)
    {
        const z = position.getZ(i) > 0 ? z1 : z0;
        const inner = 3;
        const outer = prowHalf(z) - 0.75;
        // Mirrored by running across the other way, so the left plate keeps its winding.
        const across = side * position.getX(i) + 0.5;
        position.setXYZ(i, side * (inner + (outer - inner) * across), prowTop(z) + rise - (position.getY(i) > 0 ? 0 : thick), z);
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
            const flat = shape.index ? shape.toNonIndexed() : shape.clone();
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

// A dark contour one texel wide round the big shapes, as the ship has: their back faces again,
// pushed out in screen space along normals smoothed over shared corners (so box edges close up).
const rimTexel = { value: new Vector2() };
const rimMaterial = new MeshBasicMaterial({ color: color("airOutline"), side: BackSide });
rimMaterial.onBeforeCompile = shader =>
{
    shader.uniforms.rimTexel = rimTexel;
    shader.vertexShader = "uniform vec2 rimTexel;\nattribute vec3 rimNormal;\n" + shader.vertexShader.replace(
        "#include <project_vertex>",
        `#include <project_vertex>
        vec3 rimLocal = rimNormal;
        #ifdef USE_INSTANCING
        rimLocal = transpose(inverse(mat3(instanceMatrix))) * rimLocal;
        #endif
        vec2 rimAway = (normalMatrix * rimLocal).xy;
        gl_Position.xy += normalize(rimAway + vec2(1e-6)) * rimTexel * gl_Position.w;`,
    );
};

// The contour for an instanced part: `shapes` merged, normals summed per corner; it shares the
// part's instance matrices, so posing the part poses it.
function rimmed(part: InstancedMesh | undefined, shapes: readonly BufferGeometry[]): InstancedMesh
{
    const flat = merge(shapes.map(shape => shape.index ? shape.toNonIndexed() : shape.clone()));
    const position = flat.getAttribute("position");
    const normal = flat.getAttribute("normal");
    const key = (i: number): string => [position.getX(i), position.getY(i), position.getZ(i)].map(value => value.toFixed(2)).join();
    const sums = new Map<string, Vector3>();
    for (let i = 0; i < position.count; i++)
    {
        const sum = sums.get(key(i)) ?? new Vector3();
        sums.set(key(i), sum.add(new Vector3().fromBufferAttribute(normal, i)));
    }
    const away = Array.from({ length: position.count }, (_, i) => (sums.get(key(i)) ?? new Vector3()).clone().normalize().toArray()).flat();
    const geometry = new BufferGeometry();
    geometry.setAttribute("position", position);
    geometry.setAttribute("normal", normal);
    geometry.setAttribute("rimNormal", new Float32BufferAttribute(away, 3));
    const count = part?.instanceMatrix.count ?? 1;
    const mesh = new InstancedMesh(geometry, rimMaterial, count);
    if (part) {mesh.instanceMatrix = part.instanceMatrix;}
    mesh.count = 0;
    mesh.frustumCulled = false;
    return mesh;
}

// One hull's outline: its shell, keel and fin, `out` the side its outer edge faces.
function shell(out: number): Record<"mid" | "prow" | "stern" | "keel" | "fin", BufferGeometry>
{
    return {
        mid: box(31.5, 10.5, 64.5, [0, 3, -8.25]),
        prow: taper(31.5, 12, 10.5, prowDrop, prowLong).translate(0, 3, prowStart + prowLong / 2),
        stern: taper(31.5, 24, 10.5, 0, 9).rotateY(Math.PI).translate(0, 3, -45),
        keel: box(18, 3, 90, [0, -3.75, -1.5]),
        fin: taper(4.5, 4.5, 9, 9, 22.5).translate(0, 4.5, 0).rotateZ((-out * 25 * Math.PI) / 180).translate(out * 16.5, deck, -38.25),
    };
}

// One hull: the bone shell over a graphite keel, the prow built as a skull of plates (a raised
// spine, two cheek plates a side over a shaded core, a dark underplate), vertebra ribs across the
// deck, segmented oxblood markings and a raked fin on the outer edge, the bay's raised frame with
// contact shade round it, the arm's hinge, the turrets (dark base, lighter cap) and the engine block.
function hull(out: number): BufferGeometry
{
    const { mid, prow, stern, keel, fin } = shell(out);
    const slope = Math.atan2(prowDrop, prowLong);
    const frame = [box(28.5, 1.5, 4.5, [0, deck + 0.75, bayZ - 17.25]), box(28.5, 1.5, 4.5, [0, deck + 0.75, bayZ + 17.25]), box(2.25, 1.5, 30, [-13.125, deck + 0.75, bayZ]), box(2.25, 1.5, 30, [13.125, deck + 0.75, bayZ])];
    const markings = [-18, -7.5, 3, 13.5];
    return painted([
        ["carrierBone", [mid, stern, fin, ...[-1, 1].flatMap(side => [cheek(side, 25.5, 37.5), cheek(side, 39, 51)])]],
        ["carrierBoneShade", [prow]],
        ["carrierBoneLight", [
            box(4.5, 1.5, 30.6, [0, 0, 0]).rotateX(slope).translate(0, prowTop(39) + 0.375, 39),
            ...[-37.5, 21].map(z => box(33, 12, 3, [0, 3, z])),
        ]],
        ["carrierGraphite", [keel, ...frame, new CylinderGeometry(1.5, 1.5, 6, 8).rotateZ(Math.PI / 2).translate(...armHinge), box(15, 2.25, 4.5, [-out * engineX, deck + 1.125, engineZ])]],
        ["carrierGraphiteDeep", [
            taper(33, 13.5, 1.5, 0, 31.5).translate(0, -1.5, prowStart + prowLong / 2),
            box(31.5, 0.15, 42, [0, deck + 0.075, bayZ]),
            box(16.5, 0.15, 6, [-out * engineX, deck + 0.075, engineZ]),
            box(1.5, 4.5, 7.5, [-out * 16.5, 3, 0]),
            ...[6, 9, 12].map(x => box(1.5, 0.15, 4.5, [-out * x, deck + 0.075, -27])),
            ...turrets.map(turret => upright(4.5, 2.25, [out * turret.x, deck, turret.z])),
        ]],
        ["carrierGraphiteLight", turrets.map(turret => upright(3.75, 1.5, [out * turret.x, turretTop, turret.z]))],
        ["carrierOxblood", markings.flatMap(z => [box(3, 0.3, 9, [out * 14.25, deck + 0.15, z]), box(0.75, 3, 9, [out * 16.125, 6.75, z])])],
    ]);
}

// A door leaf: a lighter graphite slab with a recessed panel crossed by ribs, hinge blocks at its
// outer corners, and a bone lip in three sections on the edge that meets the other leaf (+x; the
// right leaf turns round).
const leaf = painted([
    ["carrierGraphiteLight", [box(12, 1.5, 30, [0, 0, 0]), ...[-6, 0, 6].map(z => box(7.5, 0.3, 1.5, [-0.75, 0.9, z]))]],
    ["carrierGraphite", [box(7.5, 0.2, 21, [-0.75, 0.8, 0])]],
    ["carrierGraphiteDeep", [-12, 12].map(z => box(3, 2.25, 3, [-4.5, 0.4, z]))],
    ["carrierBone", [-10.5, 0, 10.5].map(z => box(1.5, 1.8, 9, [5.25, 0.15, z]))],
]);
// The ring's still parts: the graphite tube, the bone struts to the hulls and the cap over the cage.
const hubShapes = {
    tube: new TorusGeometry(ringRadius, 3.75, 8, 64).rotateX(Math.PI / 2).translate(0, 2.25, 0),
    struts: [box(7.5, 3, 6, [-33, 2.25, 0]), box(7.5, 3, 6, [33, 2.25, 0])],
    cap: upright(3.75, 1.5, [0, 13.5, 0]),
};
// Its turning parts: six stepped bone plates on the tube, with dark bezels for the pips between them.
const around = (shape: BufferGeometry, i: number, offset = 0): BufferGeometry => shape.translate(ringRadius, 0, 0).rotateY(((i + offset) / pips) * Math.PI * 2);
const plateShapes = Array.from({ length: pips }, (_, i) => around(box(7.5, 3, 9, [0, 5.25, 0]), i));
const body = (out: number): ReturnType<typeof partMeshes> => partMeshes(1, [[hull(out), paintedToon()]]);
const hulls = [body(-1), body(1)] as const;
const doors = partMeshes(4, [[leaf, paintedToon()]]);
const arms = partMeshes(2, [[painted([["carrierBone", [box(3, 1.5, 18, [0, 0, 9])]], ["carrierGraphite", [box(4.5, 1.5, 3, [0, 0, 19.5])]]]), paintedToon()]]);
const barrels = partMeshes(4, [[box(2.25, 1.5, barrel, [0, 0, barrel / 2 + 3]), toon({ color: "carrierGraphite" })]]);
const ring = partMeshes(1, [[painted([
    ["carrierBone", plateShapes],
    ["carrierBoneLight", Array.from({ length: pips }, (_, i) => around(box(4.5, 0.75, 6, [0, 7.125, 0]), i))],
    ["carrierGraphiteDeep", Array.from({ length: pips }, (_, i) => around(box(4.5, 0.6, 4.5, [0, 6, 0]), i, 0.5))],
]), paintedToon()]]);
const hub = partMeshes(1, [[painted([
    ["carrierGraphite", [hubShapes.tube, hubShapes.cap]],
    ["carrierBone", hubShapes.struts],
    ["carrierBoneLight", [upright(2.25, 0.75, [0, 14.625, 0])]],
]), paintedToon()]]);
// Three bone petals, each a 120° shell of the cage, centred on +x and hinged at its base rim.
const petalShape = [[petalBase[0], petalBase[1]], [10.5, 1], [10, 6], [8, 10], [4.5, 12], [1, 12.5]].map(([r, y]) => new Vector2(r, y));
// Each shell is two-sided in its geometry, not its material: the air mask draws front faces only,
// and an opened petal's inside must stay in it (and in focus).
function twoSided(geometry: BufferGeometry): BufferGeometry
{
    const outside = geometry.toNonIndexed();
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
const petals = partMeshes(3, [[twoSided(new LatheGeometry(petalShape, 6, Math.PI / 2 - Math.PI / 3 + 0.2, (Math.PI * 2) / 3 - 0.4)), toon({ color: "carrierBone" })]]);
const rims = [
    rimmed(hulls[0].meshes[0], Object.values(shell(-1))),
    rimmed(hulls[1].meshes[0], Object.values(shell(1))),
    rimmed(doors.meshes[0], [box(12, 1.5, 30, [0, 0, 0])]),
    rimmed(ring.meshes[0], plateShapes),
    rimmed(hub.meshes[0], [hubShapes.tube, ...hubShapes.struts, hubShapes.cap]),
];

// The glowing parts draw unlit, coloured per instance.
function glowing(geometry: BufferGeometry, count: number, side: Side = FrontSide): InstancedMesh
{
    const mesh = new InstancedMesh(geometry, new MeshBasicMaterial({ side }), count);
    mesh.count = 0;
    mesh.frustumCulled = false;
    for (let i = 0; i < count; i++) {mesh.setColorAt(i, new Color());}
    return mesh;
}
const bayGlow = glowing(box(9, 0.2, 21, [0, deck + 0.2, bayZ]), 2);
const frameGlow = glowing(merge([box(27, 0.2, 3, [0, rimTop + 0.1, bayZ - 16.5]), box(27, 0.2, 3, [0, rimTop + 0.1, bayZ + 16.5]), box(1.5, 0.2, 30, [-12.75, rimTop + 0.1, bayZ]), box(1.5, 0.2, 30, [12.75, rimTop + 0.1, bayZ])]), 2);
const lampGlow = glowing(box(1.5, 0.75, 1.5, [0, deck + 0.375, 0]), 2 * lamps.length);
const engineGlow = glowing(merge([-4.5, 0, 4.5].map(x => box(3, 0.3, 3, [x, 0, 0]))), 2);
const muzzleGlow = glowing(upright(1.8, 1.2, [0, 0, 0], 8).rotateX(Math.PI / 2).translate(0, 0, barrel + 3), 4);
const pipGlow = glowing(box(3, 0.6, 3, [ringRadius, 6.4, 0]), pips);
// The core: a violet cup open at the top, round a brighter heart that shows over its rim.
const coreShell = glowing(new LatheGeometry([[0.1, -5], [6, -4.25], [8.5, -1.5], [9, 2.25], [8.25, 5.25]].map(([r, y]) => new Vector2(r, y)), 16), 1, DoubleSide);
const coreHeart = glowing(new SphereGeometry(6.75, 12, 8), 1);
const bayRamp = (["carrierBayDim", "carrierBayWarm", "carrierBayHot", "carrierBayWhite"] as const).map(role => new Color(color(role)));
const dead = new Color(color("carrierBayDead"));
const engineLit = new Color(color("carrierEngine"));
const violet = (["carrierCoreDim", "carrierCore", "carrierCoreBright", "carrierCoreHot"] as const).map(role => new Color(color(role)));

/** The meshes that draw the carrier; add them to the scene once. */
export const carrierMeshes = [
    ...hulls.flatMap(each => each.meshes), ...doors.meshes, ...arms.meshes, ...barrels.meshes, ...ring.meshes, ...hub.meshes, ...petals.meshes,
    ...rims, bayGlow, frameGlow, lampGlow, engineGlow, muzzleGlow, pipGlow, coreShell, coreHeart,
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

// The core's glow, its cup and its heart: dim while caged; open, a violet cup round a brighter
// heart, both white when hit and the heart white before a ring volley.
function coreColours(state: Carrier): [Color, Color]
{
    if (!coreOpen(state)) {return [violet[0] ?? dead, violet[0] ?? dead];}
    if (state.core.flash > 0) {return [violet[3] ?? dead, violet[3] ?? dead];}
    return [violet[1] ?? dead, violet[ringNext(state, gunTell) ? 3 : 2] ?? dead];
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
    const drop = alive ? (each?.flash ? texelStep : 0) : deadSag;
    hullMatrix.copy(offset(matrix, side * hullX, snapStep(bob - drop), 0, turn.makeRotationZ(alive ? 0 : -side * deadRoll)));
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
    engineGlow.setMatrixAt(i, offset(hullMatrix, -side * engineX, deck + 2.4, engineZ));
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
    ring.meshes[0]?.setMatrixAt(0, offset(matrix, 0, 0, 0, turn.makeRotationY(state.spin)));
    hub.meshes[0]?.setMatrixAt(0, matrix);
    // Before a ring volley the pips light one after another.
    const lit = ringNext(state, pipTell) ? Math.ceil((1 - state.reload / pipTell) * pips) : 0;
    for (let p = 0; p < pips; p++)
    {
        pipGlow.setMatrixAt(p, offset(matrix, 0, 0, 0, turn.makeRotationY(state.spin + ((p + 0.5) / pips) * Math.PI * 2)));
        pipGlow.setColorAt(p, violet[p < lit ? 3 : 1] ?? dead);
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
    const [cup, heart] = coreColours(state);
    for (const [mesh, tint] of [[coreShell, cup], [coreHeart, heart]] as const)
    {
        mesh.setMatrixAt(0, offset(matrix, 0, coreY, 0, turn.makeScale(size, size, size)));
        mesh.setColorAt(0, tint);
    }
}

// Poses the carrier `blend` through the last step, with a row of blob shadows under it.
function draw(blend: number, shadows: AirShadow[]): void
{
    const state = carrier?.core.hp ? carrier : null;
    // Hidden outside its fight, its meshes don't even reach the GPU.
    for (const mesh of carrierMeshes) {mesh.visible = state !== null;}
    if (!state) {return;}
    const [x, y] = [state.px + (state.x - state.px) * blend, state.py + (state.y - state.py) * blend];
    rimTexel.value.set(2 / (frameWidth + 2 * margin), 2 / (frameHeight + 2 * margin));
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
