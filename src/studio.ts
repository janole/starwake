import type { Boss } from "./bosses.ts";
import { bossPhase } from "./bosses.ts";
import { bugNear, bugsInView, updateBugs } from "./bugs.ts";
import { carrierBoss, setCarrierRow } from "./carrier.ts";
import { clock } from "./clock.ts";
import { crawlerAt, crawlerBoss, setCrawlerShutters, stageCrawler } from "./crawler.ts";
import { airTargets, enemyCount, spawnEnemy, updateEnemies } from "./enemies.ts";
import type { Hit, Target } from "./enemy-parts.ts";
import { explode, sparks, updateExplosions } from "./explosions.ts";
import type { Velocity } from "./flight.ts";
import type { GuideEntry, Subject } from "./guide.ts";
import type { WorldPoint } from "./iso.ts";
import { camera, isPortrait, landscapeViewWidth, playBottom, playCentre, playTop, screenOffsetToWorld, setCamera, viewHeight, viewWidth, worldToScreen } from "./iso.ts";
import type { Role } from "./palette.ts";
import { fireRockets, refillRockets, rocketCount, updateRockets } from "./rockets.ts";
import type { Route } from "./routes.ts";
import { loopsOf, squareTiles, truckPose } from "./routes.ts";
import { serpentAt, serpentBoss, setSerpentRow } from "./serpent.ts";
import type { Ship } from "./ship.ts";
import { groundLevel } from "./structures.ts";
import { turretNear, turretsInView, updateTurrets } from "./turrets.ts";
import type { CreatureGroup } from "./wander.ts";
import { creaturesOf, territoryTiles, wanderPose } from "./wander.ts";
import { setWhaleRow, whaleAt, whaleBoss } from "./whale.ts";
import { airAltitude } from "./world.ts";

// The field guide's studio: puts an entry's subject into its habitat through the subject's own
// module, and keeps it alive there with nothing armed. Air enemies chase an invisible stand-in (the
// hidden ship) without firing, the turret and the bug track it as it circles them, the carrier
// and the whale swim and open their bays and pods, the serpent winds its circuit, the crawler
// keeps its station with its guns tracking and its shutters cycling over the crystal, creatures and
// trucks walk and drive on the scene clock, and rocket pairs turn onto a drone that never comes to
// harm. Nothing scores, and nothing hits the ship. The camera holds on the subject the way a long
// lens would: no cuts, no shake, a slow pan settling on it.

const still: Velocity = { x: 0, y: 0 };
// The camera starts this many game pixels to the side and eases onto the subject at this rate (per second).
const panFrom = 36;
const panRate = 0.6;
// The stand-in circles a ground subject this far out on screen (game pixels), this fast (radians a second).
const circleX = 90;
const circleY = 46;
const circleRate = 0.45;
const crawlerCircle = 1.7;
// Heights in game pixels the camera centres on for subjects on the ground.
const heights = { grazer: 10, beetle: 3, drifter: 30, truck: 4, turret: 5, bug: 8 } as const;
// Rockets: a pair this often (seconds), from this far left of the drone they turn onto (game pixels).
const salvoEvery = 2.4;
const launchFrom = { x: -170, y: 34 };
const preyAt = { x: 90, y: -12 };
const rocketColours: readonly Role[] = ["rocketBody", "rocketNose"];
const rocketPower = 0.5;
const shuttersShut = 3.5;
const shutterCycle = 8;
const studioBosses: Partial<Record<Subject, Boss>> = {
    carrier: carrierBoss,
    serpent: serpentBoss,
    crawler: crawlerBoss,
    whale: whaleBoss,
};
// The ship banks gently from side to side, this far and this fast.
const bankSway = 0.5;
const swayRate = 0.8;

// What the studio found for the entry staged: the turret, the bug, the creature group or truck route.
let turret: { x: number; y: number; z: number } | null = null;
let bug: { x: number; y: number } | null = null;
let group: CreatureGroup | null = null;
let route: Route | null = null;
let prey = { x: 0, y: 0 };
let salvo = 0;
let staged = 0;

// A screen offset in game pixels from a ground point.
function offset(x: number, y: number, dx: number, dy: number): { x: number; y: number }
{
    const move = screenOffsetToWorld(dx, dy);
    return { x: x + move.x, y: y + move.y };
}

// The middle one of a creature group, so the camera holds on the herd rather than its leader.
function middle(found: CreatureGroup): number
{
    return Math.floor(found.count / 2);
}

/** The point the camera holds on for an entry at a time on the scene clock: the subject, at its height in game pixels. */
export function subjectFocus(entry: GuideEntry, time = clock.play): WorldPoint
{
    const { x, y } = entry.tile;
    switch (entry.subject)
    {
        case "turret":
            return turret ? { ...turret, z: turret.z + heights.turret } : { x, y, z: 0 };
        case "bug":
            return bug ? { ...bug, z: groundLevel(bug.x, bug.y) + heights.bug } : { x, y, z: 0 };
        case "grazer":
        case "beetle":
        case "drifter":
        {
            if (!group) {return { x, y, z: 0 };}
            const pose = wanderPose(group.path, middle(group), group.seed, time);
            return { x: pose.x, y: pose.y, z: heights[entry.subject] };
        }
        case "truck":
        {
            if (!route) {return { x, y, z: 0 };}
            const pose = truckPose(route, 0, time);
            return { x: pose.x, y: pose.y, z: heights.truck };
        }
        default:
            return { x, y, z: airAltitude };
    }
}

// The ground point the camera sits on to show a focus point at the centre of the view.
function cameraFor(focus: WorldPoint): { x: number; y: number }
{
    return offset(focus.x, focus.y, 0, viewHeight / 2 - playCentre - focus.z);
}

// Sends the air enemies an entry shows in from the left: a file of drones, a gunship or the boss pair.
function sendAir(entry: GuideEntry, at: { x: number; y: number }): void
{
    const scale = viewWidth / landscapeViewWidth;
    if (entry.subject === "drone")
    {
        for (let i = 0; i < 3; i++) {spawnEnemy("drone", { ...offset(at.x, at.y, -200 * scale - 34 * i, -30 + 22 * i), angle: 0 });}
    }
    else if (entry.subject === "gunship") {spawnEnemy("gunship", { ...offset(at.x, at.y, -190 * scale, -20), angle: 0 });}
    else
    {
        spawnEnemy("gunship", { ...offset(at.x, at.y, -170 * scale, -30), angle: 0, boss: true });
        spawnEnemy("gunship", { ...offset(at.x, at.y, 170 * scale, 30), angle: Math.PI, boss: true });
    }
}

/**
 * Stages an entry's subject in its habitat, on air cleared beforehand: finds it (the nearest turret,
 * bug, creature group or truck route to the entry's tile) or spawns it, places the hidden ship as the
 * stand-in, and puts the camera a little to the side of it, to pan in.
 */
export function stageSubject(entry: GuideEntry, ship: Ship): void
{
    const { x, y } = entry.tile;
    turret = entry.subject === "turret" ? turretNear(x, y, 24) : null;
    bug = entry.subject === "bug" ? bugNear(x, y, 30) : null;
    group = entry.subject === "grazer" || entry.subject === "beetle" || entry.subject === "drifter" ? creaturesOf(Math.floor(x / territoryTiles), Math.floor(y / territoryTiles)) : null;
    route = entry.subject === "truck" ? loopsOf(Math.floor(x / squareTiles), Math.floor(y / squareTiles)).find(loop => loop.route)?.route ?? null : null;
    staged = clock.play;
    salvo = 0.6;
    const focus = subjectFocus(entry);
    const view = cameraFor(focus);
    setCamera(offset(view.x, view.y, -panFrom, 0));
    Object.assign(ship, { x: focus.x, y: focus.y, altitude: airAltitude, angle: -Math.PI / 4, bank: 0, bankRate: 0 });
    const boss = studioBosses[entry.subject];
    if (entry.subject === "drone" || entry.subject === "gunship" || entry.subject === "gunshipPair") {sendAir(entry, focus);}
    else if (boss)
    {
        boss.enter(entry.subject === "carrier" ? -Math.PI / 2 : 0);
        frameBoss(entry.subject);
    }
    else if (entry.subject === "rocket")
    {
        placeLauncher(entry, ship);
        prey = offset(x, y, preyAt.x, preyAt.y);
        spawnEnemy("drone", { ...prey, angle: Math.PI });
    }
    placeStandIn(entry, ship);
}

// Preserve the landscape staging. In portrait, centre each boss with room below the crawler for its tracks.
function frameBoss(subject: Subject): void
{
    const centre = playCentre - playTop;
    switch (subject)
    {
        case "carrier": setCarrierRow(isPortrait() ? centre : undefined); break;
        case "serpent": setSerpentRow(isPortrait() ? centre : 132); break;
        case "crawler": stageCrawler(isPortrait() ? centre + 20 : 172); break;
        case "whale": setWhaleRow(isPortrait() ? centre : 104); break;
    }
}

function placeLauncher(entry: GuideEntry, ship: Ship): void
{
    const { x, y } = entry.tile;
    Object.assign(ship, offset(x, y, Math.max(launchFrom.x, 30 - viewWidth / 2), launchFrom.y), { angle: 0 });
}

/** Recompose the current shot on rotation without restarting its action or narration. */
export function reframeStudio(entry: GuideEntry, ship: Ship, oldWidth: number): void
{
    setCamera(cameraFor(subjectFocus(entry)));
    const { subject } = entry;
    if (subject === "rocket") {placeLauncher(entry, ship);}
    frameBoss(subject);
    if (subject !== "crawler") {studioBosses[subject]?.reframe?.(0, 0, oldWidth);}
}

// What the hidden ship circles for an entry, if anything: a turret, a bug or the crawler.
function circled(entry: GuideEntry): { x: number; y: number } | null
{
    if (entry.subject === "turret") {return turret;}
    if (entry.subject === "bug") {return bug;}
    return entry.subject === "crawler" ? crawlerAt()[0] ?? null : null;
}

// Circles the hidden ship round a turret, a bug or the crawler, for its guns to track (wider round the crawler).
function placeStandIn(entry: GuideEntry, ship: Ship): void
{
    const around = circled(entry);
    if (!around) {return;}
    const turn = (clock.play - staged) * circleRate;
    const wide = entry.subject === "crawler" ? crawlerCircle : 1;
    Object.assign(ship, offset(around.x, around.y, wide * circleX * Math.cos(turn), wide * circleY * Math.sin(turn)));
}

// The rockets' one target: the drone they turn onto, which takes no harm.
function preyTarget(): Target
{
    const hurt = (): Hit => ({ kind: "drone", ...prey, z: airAltitude, killed: false, points: 0, colours: rocketColours });
    return { kind: "drone", ...prey, radius: 0.6, hurt };
}

// Rocket pairs from the hidden ship, a fresh rack each time, bursting on the drone or burning out.
function stepRockets(ship: Ship, dt: number): void
{
    salvo -= dt;
    if (salvo <= 0)
    {
        salvo = salvoEvery;
        refillRockets();
        fireRockets(ship, still, [preyTarget()]);
    }
    updateRockets(dt, () => [preyTarget()], (x, y) => { explode(x, y, airAltitude, rocketColours, rocketPower); }, (x, y) => { sparks(x, y, airAltitude, 0, 0); });
}

/** Moves the staged subject one step with nothing armed, and eases the camera onto it. */
export function stepStudio(entry: GuideEntry, ship: Ship, dt: number): void
{
    const { subject } = entry;
    updateTurrets(ship, dt, null, subject === "turret");
    updateBugs(ship, still, dt, null, subject === "bug");
    if (bug) {bug = bugNear(bug.x, bug.y, 2) ?? bug;}
    placeStandIn(entry, ship);
    const boss = studioBosses[subject] ?? null;
    if (boss || subject === "drone" || subject === "gunship" || subject === "gunshipPair")
    {
        updateEnemies(ship, still, still, dt, null, boss !== null, false);
        if (boss) {boss.update?.(ship, dt, null, bossPhase(boss));}
        else if (enemyCount() === 0) {sendAir(entry, subjectFocus(entry));}
    }
    if (subject === "crawler") {setCrawlerShutters((clock.play - staged) % shutterCycle >= shuttersShut);}
    if (subject === "ship") {ship.bank = bankSway * Math.sin((clock.play - staged) * swayRate);}
    if (subject === "rocket") {stepRockets(ship, dt);}
    updateExplosions(dt);
    const view = cameraFor(subjectFocus(entry));
    const ease = 1 - Math.exp(-panRate * dt);
    setCamera({ x: camera.x + (view.x - camera.x) * ease, y: camera.y + (view.y - camera.y) * ease });
}

// Whether a point at a height shows inside the view.
function shown(x: number, y: number, z: number): boolean
{
    const at = worldToScreen(x, y, z);
    return at.x >= 0 && at.x <= viewWidth && at.y >= playTop && at.y <= playBottom;
}

// How many of a few points at a height show in the view.
function count(points: readonly { x: number; y: number }[], z: number): number
{
    return points.filter(point => shown(point.x, point.y, z)).length;
}

// How many of a creature group show in the view.
function herdInView(z: number): number
{
    const found = group;
    return found ? count(Array.from({ length: found.count }, (_, i) => wanderPose(found.path, i, found.seed, clock.play)), z) : 0;
}

// How many of each subject show in the view.
const inView: Record<GuideEntry["subject"], (ship: Ship) => number> = {
    drone: () => count(airTargets(), airAltitude),
    gunship: () => count(airTargets(), airAltitude),
    gunshipPair: () => count(airTargets(), airAltitude),
    carrier: () => count(carrierBoss.targets?.() ?? [], airAltitude),
    serpent: () => count(serpentAt(), airAltitude),
    crawler: () => crawlerAt().filter(part => shown(part.x, part.y, part.z)).length,
    whale: () =>
    {
        const at = whaleAt();
        return at ? count([at], airAltitude) : 0;
    },
    turret: turretsInView,
    bug: bugsInView,
    grazer: () => herdInView(heights.grazer),
    beetle: () => herdInView(heights.beetle),
    drifter: () => herdInView(heights.drifter),
    truck: () =>
    {
        const found = route;
        return found ? count(Array.from({ length: found.trucks }, (_, i) => truckPose(found, i, clock.play)), heights.truck) : 0;
    },
    ship: ship => shown(ship.x, ship.y, ship.altitude) ? 1 : 0,
    rocket: rocketCount,
};

/** How many of the entry's subject show in the view now (rockets: how many fly), for the checks. */
export function subjectsInView(entry: GuideEntry, ship: Ship): number
{
    return inView[entry.subject](ship);
}
