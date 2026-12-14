import type { InstancedMesh } from "three";
import { BoxGeometry, Color, Matrix4, OctahedronGeometry, Quaternion, TorusGeometry, Vector3 } from "three";

import type { AirShadow } from "./air-shadows.ts";
import type { Boss } from "./bosses.ts";
import type { Hit, Shoot, Strike, Target } from "./enemy-parts.ts";
import { enemyToughness, partMeshes } from "./enemy-parts.ts";
import { pixelHeight as h, pixelWidth as u, playBottom, playTop, screenOffsetToWorld, screenToWorld, snapToView, toScene, viewWidth, worldOffsetToScreen, worldToScreen } from "./iso.ts";
import type { Pick } from "./painted.ts";
import { aimRims, block, drum, glowing, hull, paint, paintedToon, rimmed } from "./painted.ts";
import type { Role } from "./palette.ts";
import { color } from "./palette.ts";
import type { Ship } from "./ship.ts";
import { trailGap, trailSmoke } from "./smoke.ts";
import { airAltitude } from "./world.ts";

// Stage 4's boss, the cinder keep: a siege crawler on the ground, a steel citadel on four tread
// assemblies, that the scroll brings into view and that then drives up the screen with it, keeping
// station in the upper middle of the view. Like the rooftop turrets, its parts are hit by bolts
// whose screen path passes over their tops. Three deck turrets track the ship and fire aimed orbs
// after their pad rings charge; a mortar lobs a slow shell at where the ship was, marked by
// closing brackets, that bursts there into a ring of orbs. The reactor in the middle sits under
// sliding doors held by three amber locks, one per turret: bolts spark off it until the last
// turret falls, when the doors slide apart on a violet crystal that fires fans of orbs between
// the mortar's rings. Destroying the reactor leaves a burning wreck where it stood.

/** A deck turret: its hit points, aim (screen heading, y doubled), reload, charge (-1 none), the point it locked on, when it last fired, hit flashes and its wreck's next smoke. */
interface Gun {
    hp: number;
    full: number;
    aim: number;
    reload: number;
    charge: number;
    lockX: number;
    lockY: number;
    fired: number;
    flash: number;
    spark: number;
    puff: number;
}

/** A mortar shell in flight: from the mortar's lip to the marked point, in screen game pixels, and how far along (0 to 1). */
interface Shell {
    fromX: number;
    fromY: number;
    toX: number;
    toY: number;
    t: number;
}

/** The crawler as a saved scene holds it. */
interface Crawler {
    age: number;
    /** Its ground centre in tiles, this step and the last. */
    x: number;
    y: number;
    px: number;
    py: number;
    /** How far its treads have run, in its own game pixels, this step and the last. */
    tread: number;
    ptread: number;
    /** Whether it has reached its station in the view; its guns wait for that. */
    arrived: boolean;
    guns: Gun[];
    /** When the shutters opened and, in the field guide, began closing again (-1 not). */
    reactor: { hp: number; full: number; opened: number; closing: number; flash: number; spark: number };
    mortar: { reload: number; fired: number };
    shells: Shell[];
    lastBurst: number;
    fan: { reload: number; fired: number };
    /** When the reactor went (-1 still standing), and the wreck's next smoke. */
    dead: number;
    puff: number;
    /** The field guide's: how far its station drops (screen game pixels), and whether it holds all fire. */
    drop: number;
    tame: boolean;
}

let crawler: Crawler | null = null;

// --- Numbers -------------------------------------------------------------------------------------

// Its station in the view (ground centre, screen game pixels), drifting side to side, and where it
// comes in from: just over the top edge, its rear peeking in. It drives at up to `drivePace` screen
// game pixels a second over the ground, closing on its station at `driveGain` a second.
const stationY = 108;
const drift = 24;
const driftSeconds = 12;
const startY = -30;
const drivePace = 24;
const driveGain = 1.5;
const arriveWithin = 12;
// Deck turrets: where they stand (across, along, in its own game pixels), their turn, the arc they
// fire in, the pad ring's tell, the aimed orb's pace, reload (over the toughness) and the first
// shots' stagger; none fires with the ship this near on screen.
const gunAt = [[-39, -25.5], [39, -25.5], [0, 45]] as const;
const gunTurn = (120 * Math.PI) / 180;
const gunArc = (15 * Math.PI) / 180;
const gunTell = 0.6;
const gunPace = 80;
const gunReload = 4.8;
const gunFirst = 1.5;
const gunStagger = 1;
const gunNear = 55;
const recoil = 3;
const recoilSeconds = 0.18;
// The mortar: every `mortarEvery` seconds (sooner once the reactor is open), its bore glowing over
// the last `mortarTell`; the shell flies `shellSeconds` on an arc `shellArc` high to the ship's
// screen point at launch (kept `markInset` inside the view) and bursts into `ringOrbs` orbs.
const mortarAt = -45;
const mortarEvery = [5, 4.5] as const;
const mortarFirst = 2.5;
const mortarTell = 0.7;
const mortarSink = 4.5;
const mortarRecover = 0.4;
const shellSeconds = 1.6;
const shellArc = 4 * airAltitude;
const markInset = 36;
const ringOrbs = 12;
const ringPace = 48;
// The open reactor: an aimed fan every `fanEvery` seconds after the exhausts chase for `fanTell`,
// never within `fanClear` of a mortar burst; wider below half its hit points.
const fanEvery = 2.8;
const fanTell = 0.65;
const fanClear = 0.8;
const fanOrbs = [7, 9] as const;
const fanSpread = [(100 * Math.PI) / 180, (130 * Math.PI) / 180] as const;
const fanPace = 68;
const doorSeconds = 0.55;
// The crystal's centre rises from inside the well to this height (its tip 12 higher).
const crystalLow = 21;
const crystalHigh = 33;
const doorSlide = 18;
// Hit points (times the toughness), points, and the screen radii over the parts' tops that bolts hit.
const gunHp = 50;
const reactorHp = 120;
const gunPoints = 1500;
const reactorPoints = 8000;
/** Its numbers at base toughness, for the field guide. */
export const crawlerStats = { gunHp, reactorHp, gunPoints, reactorPoints } as const;
const gunRadius = 13.5;
const reactorRadius = 16.5;
// The defeat chain runs from the mortar over the turrets and the reactor to the rear rollers.
const chainAt = [[0, -45], [-39, -25.5], [39, -25.5], [0, 0], [-42, 45], [42, 45]] as const;
const flashSteps = 2;
const gunFlash = 0.75;
const sparkFlash = 0.2;
const colours: readonly Role[] = ["crawlerArmour", "outpostHazard", "wreckDark"];
// Heights in game pixels: the deck, a turret pad and its top, the reactor doors' top, the mortar's lip.
const deckTop = 22.5;
const cheekTop = 27;
const padTop = 28.5;
const gunTop = 33;
const doorTop = 31.5;
const mortarLip = 36;
// The wreck: it settles over `sinkSeconds`, and smokes from its sockets, reactor and exhausts.
const sinkSeconds = 0.4;
const sink = 3;
const tilt = (2 * Math.PI) / 180;
const wreckSmoke = 0.3;
const socketSmoke = 0.45;
const shadowRadius = 2.8;
const shadowKey = {};

const toughness = (): number => enemyToughness();
const wrap = (a: number): number => Math.atan2(Math.sin(a), Math.cos(a));
// A screen heading with y doubled (the ground plane), 0 to the right.
const headingOf = (dx: number, dy: number): number => Math.atan2(2 * dy, dx);
const smooth = (t: number): number => t * t * (3 - 2 * t);

// The ground point (tiles) a point of the crawler stands on, given across and along in its own game
// pixels (along towards the viewer, so it shows at half on screen).
function groundOf(state: Crawler, across: number, along: number): { x: number; y: number }
{
    const offset = screenOffsetToWorld(across, along / 2);
    return { x: state.x + offset.x, y: state.y + offset.y };
}
// The air-layer point (tiles) that shows on screen over a ground point at height `z`: where its
// orbs start, and where rockets seek it.
function airOver(at: { x: number; y: number }, z: number): { x: number; y: number }
{
    const lift = screenOffsetToWorld(0, airAltitude - z);
    return { x: at.x + lift.x, y: at.y + lift.y };
}
const gunGround = (state: Crawler, g: number): { x: number; y: number } => groundOf(state, gunAt[g]?.[0] ?? 0, gunAt[g]?.[1] ?? 0);

// --- Shapes, in its own game pixels: x across (right), y up, z along (towards the viewer) ----------

// Faces by normal: broad plates on top, pale bevels on the slopes, shaded walls, dark underneath;
// the deck between the raised plates sits back in the shaded tone.
const faces = (top: Role): Pick => (_centroid, normal) =>
{
    if (normal.y > 0.8) {return top;}
    if (normal.y > 0.25) {return "crawlerEdge";}
    if (normal.y < -0.3) {return "carrierGraphiteDeep";}
    return "crawlerShade";
};
const armour = faces("crawlerArmour");
// An eight-sided ring at height y round a w × l rectangle (half sizes) centred on (x, z), corners cut by c.
const octagon = (w: number, l: number, c: number, y: number, x = 0, z = 0): [number, number, number][] => [
    [x - w + c, y, z - l], [x + w - c, y, z - l], [x + w, y, z - l + c], [x + w, y, z + l - c], [x + w - c, y, z + l], [x - w + c, y, z + l], [x - w, y, z + l - c], [x - w, y, z - l + c],
];
// The same round an upright axis at (x, z), radius r.
const round = (r: number, y: number, x = 0, z = 0): [number, number, number][] =>
    Array.from({ length: 8 }, (_, i) =>
    {
        const a = ((i + 0.5) / 8) * Math.PI * 2;
        return [x + Math.cos(a) * r, y, z + Math.sin(a) * r] as [number, number, number];
    });
// Faces in alternating roles by their angle round an axis: `along` x (a roller) or upright (a band).
const facets = (a: Role, b: Role, along: boolean, cy = 0, cz = 0): Pick => centroid =>
{
    const angle = along ? Math.atan2(centroid.y - cy, centroid.z - cz) : Math.atan2(centroid.z, centroid.x);
    return Math.floor(((angle + Math.PI) / (Math.PI * 2)) * 8) % 2 === 0 ? a : b;
};

// The hull: a black chamfered keel, the citadel on it with cut corners and bevelled upper edges, its
// deck shaded between two raised cheek plates beside the reactor (dark channels along their inner
// edges, hazard stripes on their aft ends), stepped shoulders under the front turrets and a plinth
// under the aft one, the reactor's collar, dark well and the rails its shutters run on, couplings
// between the tread assemblies, and on the rear wall three armour teeth between hooded exhaust banks.
const keel = hull([...octagon(42, 57, 6, 0), ...octagon(48, 63, 9, 9)]);
const citadel = hull([...octagon(52.5, 60, 15, 9), ...octagon(52.5, 60, 15, 18), ...octagon(45, 54, 12, deckTop)]);
const cheeks = [-1, 1].map(side => hull([...octagon(12, 24, 6, deckTop - 0.75, side * 33, 15), ...octagon(10.5, 22.5, 6, cheekTop, side * 33.75, 15)]));
const channels = [-1, 1].map(side => block(3, 0.75, 45, [side * 19.5, deckTop, 15]));
const stripePlates = [-1, 1].map(side => block(21, 0.75, 15, [side * 33.75, cheekTop + 0.1, 30]));
const stripes = [-1, 1].flatMap(side => [-7.5, -1.5, 4.5].map(dx =>
{
    const x = side * 33.75 + dx;
    const corners = (y: number): [number, number, number][] => [[x - 1.5, y, 37.5], [x + 1.5, y, 37.5], [x + 1.5, y, 22.5], [x + 4.5, y, 22.5]];
    return hull([...corners(cheekTop + 0.5), ...corners(cheekTop + 0.9)]);
}));
const shoulders = gunAt.map(([x, z]) => hull([...round(18, deckTop - 0.75, x, z), ...round(15, padTop - 1.5, x, z)]));
const pads = gunAt.map(([x, z]) => drum(13.5, 1.5, [x, padTop - 0.75, z], 8, false));
const collar = drum(19.5, 3, [0, deckTop + 1.5, 0], 8, false);
const well = drum(16.5, 0.75, [0, deckTop + 3.375, 0], 8, false);
const rails = [-1, 1].map(side => block(42, 1.5, 3, [0, cheekTop - 0.75, side * 15]));
const couplings = [-1, 1].map(side => block(21, 9, 12, [side * 58.5, 7.5, 0]));
const banks = [-30, 30].map(x => block(18, 9, 3, [x, 13.5, 59.25]));
const hoods = [-30, 30].map(x => hull([[x - 10.5, 18, 58.5], [x + 10.5, 18, 58.5], [x - 10.5, 19.5, 58.5], [x + 10.5, 19.5, 58.5], [x - 9, 18, 63], [x + 9, 18, 63], [x - 9, 19.5, 62.25], [x + 9, 19.5, 62.25]]));
const teeth = [-12, 0, 12].map(x => hull([[x - 4.5, 9, 59.25], [x + 4.5, 9, 59.25], [x - 4.5, 18, 59.25], [x + 4.5, 18, 59.25], [x - 3.75, 9, 62.25], [x + 3.75, 9, 62.25], [x - 3.75, 16.5, 62.25], [x + 3.75, 16.5, 62.25]]));
const hullShape = paint([
    [faces("crawlerShade"), [keel, citadel]],
    [armour, [...cheeks, ...shoulders, collar, ...hoods, ...teeth]],
    ["turretPad", pads],
    ["carrierBayDead", [well]],
    ["carrierGraphiteDeep", [...channels, ...rails, ...couplings, ...banks]],
    ["outpostHazardDark", stripePlates],
    ["outpostHazard", stripes],
]);

// A tread assembly: an eight-sided side profile round black belts whose rear upper run drops away
// to bare a big faceted return roller, road wheels on both flanks; the cleated shoes on its top run
// are their own part.
const trackLength = 34.5;
const trackWide = 13.5;
const rollerAt = [9.75, 28.5] as const;
const profile = (x: number): [number, number, number][] => [
    [x, 0, -25.5], [x, 0, 25.5], [x, 3, 28.5], [x, 18, 21], [x, 18, -28.5], [x, 12, -trackLength], [x, 6, -trackLength],
];
const belt = hull([...profile(-trackWide), ...profile(trackWide)]);
const wheels = [-1, 1].flatMap(side => [-18, -6, 6, 18].map(z => drum(4.5, 1.5, [side * (trackWide + 0.75), 6, z], 8)));
const hubs = [-1, 1].flatMap(side => [-18, -6, 6, 18].map(z => drum(1.5, 1.5, [side * (trackWide + 1.5), 6, z], 8)));
const roller = drum(8.25, trackWide * 2 + 1.5, [0, rollerAt[0], rollerAt[1]], 8);
const trackShape = paint([
    ["carrierGraphiteDeep", [belt]],
    ["crawlerShade", wheels],
    [facets("crawlerShade", "crawlerArmour", true, rollerAt[0], rollerAt[1]), [roller]],
    ["crawlerEdge", hubs],
]);
const trackAt = [[-58.5, -39], [58.5, -39], [-58.5, 39], [58.5, 39]] as const;
// Tread shoes: chamfered plates with a raised cleat, `shoeEvery` apart, running forward along each
// top run and over the roller's crown.
const shoeEvery = 9;
const shoesPerTrack = 6;
const shoeRun = [-28.5, 25.5] as const;
const shoeShape = paint([
    ["crawlerShade", [hull([...octagon(12, 3, 1.5, 18), ...octagon(11.25, 2.25, 1.5, 19.5)])]],
    ["crawlerArmour", [block(18, 1.5, 1.5, [0, 20.25, 0])]],
]);

// A turret, aiming along x: a squat bevelled eight-sided cap with a pale brow over its front half,
// a dark vision slit behind it, a mantlet between the barrels and a counterweight behind; its twin
// barrels, sleeved at the muzzle, recoil as their own part.
const cap = hull([...round(10.5, padTop), ...round(10.5, gunTop - 1.5), ...round(8.25, gunTop)]);
const brow = hull([[3, gunTop, -6], [3, gunTop, 6], [7.5, gunTop - 1.5, -7.5], [7.5, gunTop - 1.5, 7.5], [3, gunTop + 1.5, -5.25], [3, gunTop + 1.5, 5.25], [6.75, gunTop, -6.75], [6.75, gunTop, 6.75]]);
const slit = block(1.5, 1.5, 9, [1.5, gunTop + 0.4, 0]);
const mantlet = hull([[8.25, padTop + 0.75, -4.5], [8.25, padTop + 0.75, 4.5], [8.25, gunTop - 0.75, -4.5], [8.25, gunTop - 0.75, 4.5], [12.75, padTop + 1.5, -3], [12.75, padTop + 1.5, 3], [12.75, gunTop - 1.5, -3], [12.75, gunTop - 1.5, 3]]);
const counterweight = block(6, 3, 12, [-10.5, padTop + 2.25, 0]);
const capShape = paint([[armour, [cap, mantlet]], ["crawlerEdge", [brow]], ["carrierGraphiteDeep", [slit]], ["crawlerShade", [counterweight]]]);
const barrelShape = paint([
    ["turretBarrel", [-1, 1].map(side => block(18, 3, 3, [15, 30.75, side * 3]))],
    ["crawlerEdge", [-1, 1].map(side => block(3, 3.75, 3.75, [22.5, 30.75, side * 3]))],
]);
// A destroyed turret's socket: a black well, two torn armour wedges and a snapped barrel leaning out.
const socketShape = paint([
    ["carrierBayDead", [drum(9.5, 0.75, [0, padTop + 0.1, 0], 8, false)]],
    [armour, [
        hull([[-9, padTop, -6], [-9, padTop, 3], [-6, padTop, 6], [-7.5, padTop + 4.5, -1.5], [-9, padTop + 3, 0]]),
        hull([[6, padTop, -9], [9, padTop, -3], [3, padTop, -7.5], [6.75, padTop + 7.5, -6], [7.5, padTop + 4.5, -4.5]]),
    ]],
    ["turretBarrel", [hull([[1.5, padTop, 3], [3, padTop, 4.5], [1.5, padTop + 1.5, 3], [3, padTop + 1.5, 4.5], [10.5, padTop + 6, 9], [12, padTop + 6, 10.5], [10.5, padTop + 7.5, 9], [12, padTop + 7.5, 10.5]])]],
]);

// The mortar: an eight-sided chimney on a stepped collar, a hazard band in alternating facets, a
// pale lip round its black bore.
const mortarShape = paint([
    [armour, [drum(15, 3, [0, deckTop + 1.5, 0], 8, false), drum(12, 9, [0, deckTop + 7.5, 0], 8, false)]],
    [facets("outpostHazard", "outpostHazardDark", false), [drum(12.4, 1.5, [0, deckTop + 7.5, 0], 8, false)]],
    ["crawlerEdge", [drum(13.5, 1.5, [0, mortarLip - 0.75, 0], 8, false)]],
    ["carrierGraphiteDeep", [drum(6.75, 0.75, [0, mortarLip + 0.1, 0], 8, false)]],
]);

// A reactor shutter: a heavy graphite slab over the right half of the well, a pale bevel on its inner
// edge and two raised steel ribs across it, the lock halves glowing in the gaps; the other is it
// turned round.
const shutterWide = 18;
const doorShape = paint([
    ["carrierGraphite", [hull([...octagon(shutterWide / 2, 18, 3, doorTop - 4.5, shutterWide / 2), ...octagon(shutterWide / 2 - 0.75, 17.25, 3, doorTop, shutterWide / 2 + 0.75)])]],
    ["crawlerEdge", [hull([[0, doorTop - 4.5, -17.25], [0, doorTop - 4.5, 17.25], [0, doorTop, -16.5], [0, doorTop, 16.5], [2.25, doorTop + 0.75, -16.5], [2.25, doorTop + 0.75, 16.5], [3, doorTop - 4.5, -17.25], [3, doorTop - 4.5, 17.25]])]],
    [armour, [-4.5, 4.5].map(z => block(13.5, 1.5, 3, [shutterWide / 2 + 1.5, doorTop + 0.75, z]))],
]);

const hullPart = partMeshes(1, [[hullShape, paintedToon()]]);
const tracks = partMeshes(trackAt.length, [[trackShape, paintedToon()]]);
const shoes = partMeshes(trackAt.length * shoesPerTrack, [[shoeShape, paintedToon()]]);
const caps = partMeshes(gunAt.length, [[capShape, paintedToon()]]);
const barrels = partMeshes(gunAt.length, [[barrelShape, paintedToon()]]);
const sockets = partMeshes(gunAt.length, [[socketShape, paintedToon()]]);
const mortar = partMeshes(1, [[mortarShape, paintedToon()]]);
const doors = partMeshes(2, [[doorShape, paintedToon()]]);
const rims = {
    hull: rimmed(hullPart.meshes[0], [keel, citadel]),
    tracks: rimmed(tracks.meshes[0], [belt]),
    caps: rimmed(caps.meshes[0], [cap]),
};
// Glows: boxes for the slits, locks and brackets, gems for the crystal, the bore and the shells,
// and rings round the turret pads.
const boxCap = 40;
const gemCap = 12;
const glowBox = glowing(new BoxGeometry(2, 2, 2), boxCap);
const glowGem = glowing(new OctahedronGeometry(1, 0), gemCap);
const ringGlow = glowing(new TorusGeometry(12, 1.5, 4, 16).rotateX(Math.PI / 2), gunAt.length);
const tone = (role: Role): Color => new Color(color(role));
const furnace = tone("crawlerFurnace");
const hot = tone("engineHot");
const white = tone("shotEnemyCore");
const amber = tone("serpentCell");
const dark = tone("carrierBayDead");
const ringRamp = [tone("carrierCoreDim"), tone("turretRingCharge"), tone("shotEnemyPulse"), white];
const violet = tone("carrierCore");
const violetBright = tone("carrierCoreBright");
const plain = new Color(1, 1, 1);
const charred = tone("crawlerCharred");
// Every painted part takes a per-instance tint: plain, or charred on the wreck.
const painted = [hullPart, tracks, shoes, caps, barrels, sockets, mortar, doors];
for (const part of painted)
{
    const mesh = part.meshes[0];
    if (!mesh) {continue;}
    for (let i = 0; i < mesh.instanceMatrix.count; i++) {mesh.setColorAt(i, plain);}
}

/** The meshes that draw the crawler; add them to the scene once. */
export const crawlerMeshes: InstancedMesh[] = [
    ...painted.flatMap(part => part.meshes), rims.hull, rims.tracks, rims.caps, glowBox, glowGem, ringGlow,
];
for (const mesh of crawlerMeshes) {mesh.visible = false;}

// --- The fight -----------------------------------------------------------------------------------

const gunsLeft = (state: Crawler): number => state.guns.filter(gun => gun.hp > 0).length;
const open = (state: Crawler): boolean => state.reactor.opened >= 0;
const standing = (state: Crawler): boolean => state.dead < 0;
const shipOnScreen = (ship: Ship): { x: number; y: number } => worldToScreen(ship.x, ship.y, airAltitude);

// Drives towards its station in the view, never faster than its pace over the ground.
function drive(state: Crawler, dt: number): void
{
    const sway = drift * Math.sin((2 * Math.PI * state.age) / driftSeconds);
    const target = screenToWorld(viewWidth / 2 + sway, playTop + stationY + state.drop);
    const away = worldOffsetToScreen(target.x - state.x, target.y - state.y);
    const pace = Math.hypot(away.x, away.y) * driveGain;
    const scale = pace > drivePace ? drivePace / pace : 1;
    const move = screenOffsetToWorld(away.x * driveGain * scale * dt, away.y * driveGain * scale * dt);
    state.x += move.x;
    state.y += move.y;
    // The top runs move forward (up the screen) as fast as the crawler, in its own pixels along.
    state.tread -= 2 * away.y * driveGain * scale * dt;
    const at = worldToScreen(state.x, state.y);
    if (Math.abs(at.y - playTop - stationY - state.drop) < arriveWithin) {state.arrived = true;}
}

// The turrets track the ship and fire along their lock once their pad rings have charged; a
// destroyed one smokes from its socket.
function fireGuns(state: Crawler, ship: Ship, dt: number, shoot: Shoot | null): void
{
    const target = shipOnScreen(ship);
    state.guns.forEach((gun, g) =>
    {
        const ground = gunGround(state, g);
        if (gun.hp <= 0)
        {
            gun.puff -= dt;
            if (gun.puff > 0) {return;}
            gun.puff = trailGap(socketSmoke);
            trailSmoke(ground.x, ground.y, padTop);
            return;
        }
        const at = worldToScreen(ground.x, ground.y, gunTop);
        const want = headingOf(target.x - at.x, target.y - at.y);
        if (gun.charge < 0)
        {
            const off = wrap(want - gun.aim);
            gun.aim = wrap(gun.aim + Math.sign(off) * Math.min(Math.abs(off), gunTurn * dt));
        }
        if (!state.arrived || state.tame) {return;}
        gun.reload -= dt;
        const near = Math.hypot(target.x - at.x, target.y - at.y) < gunNear;
        if (gun.charge < 0)
        {
            if (gun.reload <= 0 && !near && Math.abs(wrap(want - gun.aim)) <= gunArc) {Object.assign(gun, { charge: 0, lockX: ship.x, lockY: ship.y });}
            return;
        }
        gun.charge += dt;
        if (gun.charge < gunTell) {return;}
        const from = airOver(ground, gunTop);
        if (!near) {shoot?.(from.x, from.y, airAltitude, gun.lockX, gun.lockY, 0, gunPace);}
        Object.assign(gun, { charge: -1, reload: gunReload / toughness(), fired: state.age });
    });
}

// When the next mortar shell bursts, in seconds from now (Infinity with none in flight).
const nextBurst = (state: Crawler): number => Math.min(Infinity, ...state.shells.map(shell => (1 - shell.t) * shellSeconds));

// The mortar lobs a shell at the ship's screen point; shells in flight burst into orb rings there.
function fireMortar(state: Crawler, ship: Ship, dt: number, shoot: Shoot | null): void
{
    for (const shell of state.shells) {shell.t += dt / shellSeconds;}
    for (const shell of state.shells.filter(each => each.t >= 1))
    {
        const at = screenToWorld(shell.toX, shell.toY + airAltitude);
        for (let i = 0; i < ringOrbs; i++) {shoot?.(at.x, at.y, airAltitude, ship.x, ship.y, (i / ringOrbs) * Math.PI * 2, ringPace);}
        state.lastBurst = state.age;
    }
    state.shells = state.shells.filter(each => each.t < 1);
    if (!state.arrived || state.tame) {return;}
    state.mortar.reload -= dt;
    if (state.mortar.reload > 0) {return;}
    const lip = groundOf(state, 0, mortarAt);
    const from = worldToScreen(lip.x, lip.y, mortarLip);
    const to = shipOnScreen(ship);
    state.shells.push({
        fromX: from.x, fromY: from.y, t: 0,
        toX: Math.max(markInset, Math.min(viewWidth - markInset, to.x)),
        toY: Math.max(playTop + markInset, Math.min(playBottom - markInset, to.y)),
    });
    state.mortar = { reload: mortarEvery[open(state) ? 1 : 0], fired: state.age };
}

// The open reactor's crystal fires an aimed fan after its exhausts chase, never close to a burst.
function fireFan(state: Crawler, ship: Ship, dt: number, shoot: Shoot | null): void
{
    const { fan } = state;
    const before = fan.reload;
    fan.reload -= dt;
    // As its tell begins, it waits for a clear stretch away from the mortar's bursts.
    if (before > fanTell && fan.reload <= fanTell)
    {
        const burst = nextBurst(state);
        const clash = state.age - state.lastBurst < fanClear || burst < fanTell + fanClear;
        if (clash) {fan.reload += fanClear;}
    }
    if (fan.reload > 0) {return;}
    const low = state.reactor.hp <= state.reactor.full / 2 ? 1 : 0;
    const [count, spread] = [fanOrbs[low], fanSpread[low]];
    const from = airOver(groundOf(state, 0, 0), crystalCentre(state));
    for (let i = 0; i < count; i++) {shoot?.(from.x, from.y, airAltitude, ship.x, ship.y, -spread / 2 + (spread * i) / (count - 1), fanPace);}
    Object.assign(fan, { reload: fanEvery, fired: state.age });
}

function update(ship: Ship, dt: number, shoot: Shoot | null): void
{
    const state = crawler;
    if (!state || !standing(state)) {return;}
    state.age += dt;
    Object.assign(state, { px: state.x, py: state.y, ptread: state.tread });
    state.reactor.flash = Math.max(0, state.reactor.flash - 1);
    state.reactor.spark = Math.max(0, state.reactor.spark - 1);
    for (const gun of state.guns)
    {
        gun.flash = Math.max(0, gun.flash - 1);
        gun.spark = Math.max(0, gun.spark - 1);
    }
    drive(state, dt);
    fireGuns(state, ship, dt, shoot);
    fireMortar(state, ship, dt, shoot);
    if (open(state) && !state.tame) {fireFan(state, ship, dt, shoot);}
    const { reactor } = state;
    if (reactor.closing >= 0 && state.age - reactor.closing >= doorSeconds) {Object.assign(reactor, { opened: -1, closing: -1 });}
}

// The wreck keeps smoking from its sockets, reactor and exhausts through the stage's rest.
const wreckVents = [[0, 0, doorTop], [-30, 57, 15], [30, 57, 15], ...gunAt.map(([x, z]) => [x, z, padTop])] as const;
function linger(dt: number): void
{
    const state = crawler;
    if (!state || standing(state)) {return;}
    state.age += dt;
    Object.assign(state, { px: state.x, py: state.y, ptread: state.tread });
    state.puff -= dt;
    if (state.puff > 0) {return;}
    state.puff = trailGap(wreckSmoke);
    const vent = wreckVents[Math.floor(state.age * 7) % wreckVents.length] ?? wreckVents[0];
    const at = groundOf(state, vent[0], vent[1]);
    trailSmoke(at.x, at.y, vent[2], 1.3);
}

// --- Hits ----------------------------------------------------------------------------------------

function hitAt(at: { x: number; y: number }, z: number): Hit
{
    return { kind: "crawler", x: at.x, y: at.y, z, killed: false, points: 0, colours };
}

function hurtGun(state: Crawler, g: number, amount: number): Hit
{
    const gun = state.guns[g];
    const hit = hitAt(gunGround(state, g), gunTop);
    if (!gun || gun.hp <= 0) {return hit;}
    gun.hp = Math.max(0, gun.hp - amount);
    gun.flash = flashSteps;
    if (gun.hp > 0) {return hit;}
    Object.assign(gun, { charge: -1, puff: 0 });
    if (gunsLeft(state) === 0) {state.reactor.opened = state.age;}
    return { ...hit, killed: true, points: gunPoints, power: 1.6 };
}

function hurtReactor(state: Crawler, amount: number): Hit
{
    const { reactor } = state;
    const hit = hitAt(groundOf(state, 0, 0), open(state) ? crystalCentre(state) : doorTop);
    if (!open(state))
    {
        reactor.spark = flashSteps;
        return hit;
    }
    reactor.hp = Math.max(0, reactor.hp - amount);
    reactor.flash = flashSteps;
    if (reactor.hp > 0) {return hit;}
    Object.assign(state, { dead: state.age, puff: 0, shells: [] });
    return { ...hit, killed: true, points: reactorPoints, power: 3, boss: true, blasts: chainAt.map(([x, z]) => groundOf(state, x, z)) };
}

// The parts a bolt can strike: the live turrets, and the reactor (sparking while it is shut).
function parts(state: Crawler): { at: { x: number; y: number }; top: number; radius: number; shut: boolean; hurt: (amount: number) => Hit }[]
{
    const list = state.guns.flatMap((gun, g) => gun.hp > 0 ? [{ at: gunGround(state, g), top: gunTop, radius: gunRadius, shut: false, hurt: (amount: number) => hurtGun(state, g, amount) }] : []);
    list.push({ at: groundOf(state, 0, 0), top: open(state) ? crystalCentre(state) : doorTop, radius: reactorRadius, shut: !open(state), hurt: amount => hurtReactor(state, amount) });
    return list;
}

// A bolt strikes the first part whose top its screen path passes over, as the rooftop turrets are hit.
function strike(x0: number, y0: number, x1: number, y1: number): Strike | null
{
    const state = crawler;
    if (!state || !standing(state)) {return null;}
    const from = worldToScreen(x0, y0, airAltitude);
    const to = worldToScreen(x1, y1, airAltitude);
    const [dx, dy] = [to.x - from.x, to.y - from.y];
    const length = Math.hypot(dx, dy);
    let best: { along: number; hurt: (amount: number) => Hit } | null = null;
    for (const part of parts(state))
    {
        const at = worldToScreen(part.at.x, part.at.y, part.top);
        const along = length > 0 ? Math.max(0, Math.min(length, ((at.x - from.x) * dx + (at.y - from.y) * dy) / length)) : 0;
        const [cx, cy] = length > 0 ? [from.x + (dx / length) * along, from.y + (dy / length) * along] : [from.x, from.y];
        if (Math.hypot(at.x - cx, at.y - cy) <= part.radius && (!best || along < best.along)) {best = { along, hurt: part.hurt };}
    }
    if (!best) {return null;}
    const { hurt } = best;
    return { along: length > 0 ? (best.along / length) * Math.hypot(x1 - x0, y1 - y0) : 0, apply: () => hurt(1) };
}

// The live turrets, and the reactor once open, as rocket targets over their tops.
function targets(): Target[]
{
    const state = crawler;
    if (!state || !standing(state)) {return [];}
    return parts(state).filter(part => !part.shut).map(part => ({
        kind: "crawler", ...airOver(part.at, part.top), radius: part.radius / 24, hurt: amount => part.hurt(amount),
    }));
}

// --- Drawing -------------------------------------------------------------------------------------

const matrix = new Matrix4();
const base = new Matrix4();
const deck = new Matrix4();
const part = new Matrix4();
const turn = new Matrix4();
const step = new Matrix4();
const position = new Vector3();
const yaw = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), Math.PI / 4);
const scale = new Vector3(u, h, u);
// Its own pixels snap to texels: 0.75 across and up, 1.5 along (half on screen).
const snapAcross = (value: number): number => Math.round(value / 0.75) * 0.75;
const snapAlong = (value: number): number => Math.round(value / 1.5) * 1.5;

/** A copy of `base` moved by (x, y, z) in its own pixels, then by `then`. */
function offset(base: Matrix4, x: number, y: number, z: number, then?: Matrix4): Matrix4
{
    part.makeTranslation(x, y, z).premultiply(base);
    return then ? part.multiply(then) : part;
}

let boxes = 0;
let gems = 0;
function box(at: Matrix4, point: readonly [number, number, number], size: readonly [number, number, number], shade: Color): void
{
    if (boxes >= boxCap) {return;}
    glowBox.setMatrixAt(boxes, offset(at, ...point, step.makeScale(...size)));
    glowBox.setColorAt(boxes++, shade);
}
function gem(at: Matrix4, point: readonly [number, number, number], size: readonly [number, number, number], shade: Color): void
{
    if (gems >= gemCap) {return;}
    glowGem.setMatrixAt(gems, offset(at, ...point, step.makeScale(...size)));
    glowGem.setColorAt(gems++, shade);
}

// The crystal's height: it rises out of the well as the doors slide apart.
function crystalRise(state: Crawler): number
{
    const { opened, closing } = state.reactor;
    if (!open(state)) {return 0;}
    return closing >= 0 ? 1 - smooth(Math.min(1, (state.age - closing) / doorSeconds)) : smooth(Math.min(1, (state.age - opened) / doorSeconds));
}
function crystalCentre(state: Crawler): number
{
    return crystalLow + (crystalHigh - crystalLow) * crystalRise(state);
}

// A point of the view in its own frame: x right and y up in screen game pixels, on the air layer.
function onScreen(sx: number, sy: number): Matrix4
{
    const at = screenToWorld(sx, sy + airAltitude);
    snapToView(toScene(at.x, at.y, airAltitude, position));
    return matrix.compose(position, yaw, scale);
}

// Shells in flight on their arcs, and the brackets closing on where each will burst.
function drawShells(state: Crawler): void
{
    for (const shell of state.shells)
    {
        const t = shell.t;
        const [x, y] = [shell.fromX + (shell.toX - shell.fromX) * t, shell.fromY + (shell.toY - shell.fromY) * t - shellArc * t * (1 - t)];
        const flight = onScreen(x, y).clone();
        gem(flight, [0, 0, 0], [3, 3, 3], furnace);
        gem(flight, [0, 0, 0], [1.5, 1.5, 1.5], hot);
        const mark = onScreen(shell.toX, shell.toY).clone();
        const r = snapAcross(18 - 9 * t);
        const lit = Math.floor(state.age * 8) % 2 === 0 ? hot : amber;
        for (const [sx, sy] of [[1, 1], [1, -1], [-1, 1], [-1, -1]] as const)
        {
            box(mark, [sx * (r - 2.25), sy * r * 0.6, 0], [2.25, 0.375, 0.375], lit);
            box(mark, [sx * r, sy * (r * 0.6 - 1.5), 0], [0.375, 1.5, 0.375], lit);
        }
    }
}

// Live turrets on their mounts, recoiling and charging their pad rings; destroyed ones as torn sockets.
function drawGuns(state: Crawler): void
{
    let [live, dead] = [0, 0];
    state.guns.forEach((gun, g) =>
    {
        const [x, z] = gunAt[g] ?? [0, 0];
        if (gun.hp <= 0)
        {
            sockets.meshes[0]?.setMatrixAt(dead, offset(deck, x, 0, z, turn.makeRotationY(g * 2.1)));
            sockets.meshes[0]?.setColorAt(dead, standing(state) ? plain : charred);
            sockets.flashes.setX(dead++, 0);
            return;
        }
        const mount = offset(deck, x, 0, z, turn.makeRotationY(-gun.aim)).clone();
        const flash = gun.flash > 0 ? gunFlash : gun.spark > 0 ? sparkFlash : 0;
        const since = state.age - gun.fired;
        const kick = since < recoilSeconds ? recoil * (1 - since / recoilSeconds) : 0;
        caps.meshes[0]?.setMatrixAt(live, mount);
        barrels.meshes[0]?.setMatrixAt(live, offset(mount, -snapAcross(kick), 0, 0));
        caps.flashes.setX(live, flash);
        barrels.flashes.setX(live, flash);
        const charge = gun.charge >= 0 ? 1 + Math.min(2, Math.floor((gun.charge / gunTell) * 3)) : 0;
        ringGlow.setMatrixAt(live, offset(deck, x, padTop + 0.1, z));
        ringGlow.setColorAt(live++, ringRamp[charge] ?? violet);
    });
    finish(caps.meshes[0], live, caps.flashes, rims.caps);
    finish(barrels.meshes[0], live, barrels.flashes);
    finish(sockets.meshes[0], dead, sockets.flashes);
    ringGlow.count = live;
}

// The reactor: shutters held by a lock per standing turret (half a lock on each), sliding apart
// on their rails as the crystal rises; the wreck's well burns.
const lockAt = [-10.5, 0, 10.5] as const;
function drawReactor(state: Crawler): void
{
    const slide = snapAcross(doorSlide * crystalRise(state));
    const spark = state.reactor.spark > 0 ? sparkFlash : 0;
    const left = open(state) ? 0 : gunsLeft(state);
    [1, -1].forEach((side, i) =>
    {
        const door = offset(deck, side * slide, 0, 0, side > 0 ? undefined : turn.makeRotationY(Math.PI)).clone();
        doors.meshes[0]?.setMatrixAt(i, door);
        doors.meshes[0]?.setColorAt(i, standing(state) ? plain : charred);
        doors.flashes.setX(i, spark);
        // Turned round, the left shutter's locks run the other way along.
        lockAt.forEach((z, k) => { box(door, [4.5, doorTop + 0.4, z], [4.5, 0.375, 1.5], (side > 0 ? k : 2 - k) < left ? amber : dark); });
    });
    if (!standing(state))
    {
        [[-4.5, 6, 3, 3], [3, 9, -1.5, 2.25], [0, 12, 4.5, 1.5]].forEach(([x, up, z, size], k) =>
        {
            const lit = (Math.floor(state.age * 9) + k) % 3;
            gem(deck, [x ?? 0, deckTop + 3 + (up ?? 0), z ?? 0], [size ?? 1, (size ?? 1) * 1.5, size ?? 1], lit === 0 ? hot : lit === 1 ? furnace : amber);
        });
        return;
    }
    if (!open(state)) {return;}
    const hit = state.reactor.flash > 0;
    const charging = state.fan.reload < fanTell;
    const centre = crystalCentre(state);
    gem(deck, [0, centre, 0], [10.5, 12, 10.5], hit ? white : charging ? violetBright : violet);
    gem(deck, [0, centre + 3, 7.5], [3, 4.5, 3], white);
}

// The exhaust slits: furnace orange, chasing inward to white through the fan's tell, flickering on the wreck.
function drawExhausts(state: Crawler): void
{
    const chase = open(state) && standing(state) && state.fan.reload < fanTell ? 1 - state.fan.reload / fanTell : -1;
    [-30, 30].forEach((x, b) =>
    {
        [11.25, 13.5, 15.75].forEach((y, k) =>
        {
            let shade = furnace;
            if (!standing(state)) {shade = (Math.floor(state.age * 7) + b + k) % 4 === 0 ? hot : (k + b) % 2 === 0 ? furnace : dark;}
            else if (chase >= 0) {shade = chase * 3 > 2 - k ? white : hot;}
            box(deck, [x, y, 60.9], [6.75, 0.6, 0.375], shade);
        });
    });
}

function finish(mesh: InstancedMesh | undefined, count: number, flashes?: { needsUpdate: boolean }, rim?: InstancedMesh): void
{
    for (const each of [mesh, rim])
    {
        if (!each) {continue;}
        each.count = count;
        each.instanceMatrix.needsUpdate = true;
        if (each.instanceColor) {each.instanceColor.needsUpdate = true;}
    }
    if (flashes) {flashes.needsUpdate = true;}
}

// The tread assemblies, planted on the ground, their shoes run along by the treads' travel.
function drawTracks(state: Crawler, blend: number, tint: Color): void
{
    const tread = state.ptread + (state.tread - state.ptread) * blend;
    const run = shoeRun[1] - shoeRun[0];
    trackAt.forEach(([tx, tz], t) =>
    {
        tracks.meshes[0]?.setMatrixAt(t, offset(base, tx, 0, tz));
        tracks.meshes[0]?.setColorAt(t, tint);
        for (let k = 0; k < shoesPerTrack; k++)
        {
            const along = ((((k * shoeEvery - tread) % run) + run) % run) + shoeRun[0];
            const i = t * shoesPerTrack + k;
            shoes.meshes[0]?.setMatrixAt(i, offset(base, tx, 0, tz + snapAlong(along)));
            shoes.meshes[0]?.setColorAt(i, tint);
        }
    });
    finish(tracks.meshes[0], trackAt.length, tracks.flashes, rims.tracks);
    finish(shoes.meshes[0], trackAt.length * shoesPerTrack, shoes.flashes);
}

// The mortar, sinking as it fires and rising back, its bore glowing up through the tell.
function drawMortar(state: Crawler, tint: Color): void
{
    const wrecked = !standing(state);
    const since = state.age - state.mortar.fired;
    const kick = !wrecked && since < mortarRecover ? snapAcross(mortarSink * (1 - since / mortarRecover)) : 0;
    mortar.meshes[0]?.setMatrixAt(0, offset(deck, 0, -kick, mortarAt));
    mortar.meshes[0]?.setColorAt(0, tint);
    finish(mortar.meshes[0], 1, mortar.flashes);
    const telling = !wrecked && state.arrived && state.mortar.reload < mortarTell;
    const bore = telling ? (state.mortar.reload < mortarTell / 2 ? white : hot) : wrecked ? dark : furnace;
    gem(deck, [0, mortarLip - kick + 0.2, mortarAt], [6, 0.375, 6], bore);
}

function draw(blend: number, shadows: AirShadow[]): void
{
    const state = crawler;
    for (const mesh of crawlerMeshes) {mesh.visible = state !== null;}
    if (!state) {return;}
    aimRims();
    boxes = 0;
    gems = 0;
    const [x, y] = [state.px + (state.x - state.px) * blend, state.py + (state.y - state.py) * blend];
    snapToView(toScene(x, y, 0, position));
    base.compose(position, yaw, scale);
    const wrecked = !standing(state);
    const tint = wrecked ? charred : plain;
    const settled = wrecked ? smooth(Math.min(1, (state.age - state.dead) / sinkSeconds)) : 0;
    const bob = wrecked ? 0 : snapAcross(0.75 * Math.sin(2 * Math.PI * 1.5 * state.age));
    deck.copy(base).multiply(turn.makeTranslation(0, bob - snapAcross(sink * settled), 0)).multiply(step.makeRotationZ(tilt * settled));
    hullPart.meshes[0]?.setMatrixAt(0, deck);
    hullPart.meshes[0]?.setColorAt(0, tint);
    finish(hullPart.meshes[0], 1, hullPart.flashes, rims.hull);
    drawTracks(state, blend, tint);
    drawMortar(state, tint);
    drawGuns(state);
    drawReactor(state);
    finish(doors.meshes[0], 2, doors.flashes);
    drawExhausts(state);
    if (!wrecked) {drawShells(state);}
    for (const [mesh, count] of [[glowBox, boxes], [glowGem, gems], [ringGlow, ringGlow.count]] as const)
    {
        mesh.count = count;
        mesh.instanceMatrix.needsUpdate = true;
        if (mesh.instanceColor) {mesh.instanceColor.needsUpdate = true;}
    }
    shadows.push({ x, y, radius: shadowRadius, key: shadowKey });
}

function gun(g: number): Gun
{
    const full = Math.round(gunHp * toughness());
    return { hp: full, full, aim: Math.PI / 2, reload: gunFirst + g * gunStagger, charge: -1, lockX: 0, lockY: 0, fired: -1, flash: 0, spark: 0, puff: 0 };
}

/** Stage 4's boss: a siege crawler on the ground, its turrets first, then its reactor. */
export const crawlerBoss: Boss = {
    name: "CINDER KEEP",
    enter: () =>
    {
        const at = screenToWorld(viewWidth / 2, startY);
        const full = Math.round(reactorHp * toughness());
        crawler = {
            age: 0, x: at.x, y: at.y, px: at.x, py: at.y, tread: 0, ptread: 0, arrived: false,
            guns: gunAt.map((_, g) => gun(g)),
            reactor: { hp: full, full, opened: -1, closing: -1, flash: 0, spark: 0 },
            mortar: { reload: mortarFirst, fired: -1 }, shells: [], lastBurst: -1,
            fan: { reload: fanEvery, fired: -1 }, dead: -1, puff: 0, drop: 0, tame: false,
        };
    },
    left: () => crawler && !standing(crawler) ? 0 : 1,
    health: () =>
    {
        if (!crawler) {return 1;}
        const all = [...crawler.guns, crawler.reactor];
        return all.reduce((sum, each) => sum + each.hp, 0) / all.reduce((sum, each) => sum + each.full, 0);
    },
    update: (ship, dt, shoot) => { update(ship, dt, shoot); },
    reframe: (dx, dy) =>
    {
        if (!crawler) {return;}
        for (const shell of crawler.shells)
        {
            shell.fromX += dx;
            shell.fromY += dy;
            shell.toX = Math.max(markInset, Math.min(viewWidth - markInset, shell.toX + dx));
            shell.toY = Math.max(playTop + markInset, Math.min(playBottom - markInset, shell.toY + dy));
        }
        if (!crawler.arrived) {return;}
        const screen = worldToScreen(crawler.x, crawler.y);
        const x = Math.max(80, Math.min(viewWidth - 80, screen.x));
        const y = Math.max(playTop + 72, Math.min(playBottom - 70, screen.y));
        const at = screenToWorld(x, y);
        Object.assign(crawler, { x: at.x, y: at.y, px: at.x, py: at.y });
    },
    linger,
    strike,
    targets,
    draw,
    save: () => structuredClone(crawler),
    restore: saved => { crawler = structuredClone(saved as Crawler | null) ?? null; },
    clear: () =>
    {
        crawler = null;
        // Its wreck may have been drawn last; nothing draws it again until it comes back.
        for (const mesh of crawlerMeshes) {mesh.visible = false;}
    },
};

/** Field guide only: puts the crawler straight onto its station, that far lower in the view, its guns tracking but holding fire, mortar and crystal quiet. */
export function stageCrawler(drop: number): void
{
    if (!crawler) {return;}
    const at = screenToWorld(viewWidth / 2, stationY + drop);
    Object.assign(crawler, { x: at.x, y: at.y, px: at.x, py: at.y, arrived: true, drop, tame: true });
}

/** Field guide only: slides the reactor's shutters open on the crystal, or shut over it, without touching the guns. */
export function setCrawlerShutters(opened: boolean): void
{
    const reactor = crawler?.reactor;
    if (!crawler || !reactor) {return;}
    if (opened && reactor.opened < 0) {reactor.opened = crawler.age;}
    else if (!opened && reactor.opened >= 0 && reactor.closing < 0) {reactor.closing = crawler.age;}
}

/** Where the standing crawler's hull and turrets are (ground tiles and height), for the field guide's checks. */
export function crawlerAt(): { x: number; y: number; z: number }[]
{
    const state = crawler;
    if (!state || !standing(state)) {return [];}
    return [{ ...groundOf(state, 0, 0), z: deckTop }, ...gunAt.map((_, g) => ({ ...gunGround(state, g), z: gunTop }))];
}
