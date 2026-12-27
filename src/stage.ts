import type { Boss } from "./bosses.ts";
import { gunshipPair } from "./bosses.ts";
import { carrierBoss } from "./carrier.ts";
import { crawlerBoss } from "./crawler.ts";
import type { AirKind, Formation, WavePath } from "./enemies.ts";
import type { HudLine } from "./hud.ts";
import { screenOffsetToWorld } from "./iso.ts";
import type { Pattern } from "./paths.ts";
import type { Leg } from "./scroll.ts";
import { courseAngle, courseVelocity, headings } from "./scroll.ts";
import { serpentBoss } from "./serpent.ts";
import { whaleBoss } from "./whale.ts";

// The stage: the objective of a run in play mode. A stage is data: the auto-scroll course it flies
// (legs) and the waves it sends (at a time on the course, a group of a kind in a formation from an
// edge of the view). The world under it stays endless and procedural, so the stage starts at a fixed
// tile, chosen so that wasteland, then woods, then a colony with its rooftop turrets pass under
// the legs. A wave of drones may fly a scripted path (paths.ts) instead of entering from an edge. It
// ends on a slow hold where, after a blinking WARNING, the stage number's boss (bosses.ts) comes in,
// its health in a bar at the top of the HUD. When it's beaten: "STAGE CLEAR", a bonus for the shield left and for no deaths, a fade, and the stage starts again
// from the top ("STAGE 2" and on): its enemies faster, firing sooner and taking more hits, and its
// waves changed by loop modifiers (faster, shorter paths, more edges, more at once).

/** Where a wave enters, relative to the scroll's direction. */
export type Edge = "ahead" | "aheadLeft" | "aheadRight" | "left" | "right" | "behind";

/** One wave: at `time` seconds into the course, `count` enemies of a kind enter in a formation, from an edge or (drones only) on a scripted path; its drones fire at `fire` times the usual rate. */
export type Wave = {
    time: number;
    kind: AirKind;
    count: number;
    formation: Formation;
    fire?: number;
} & ({ edge: Edge } | { path: WavePath });

/** A stage: the tile it starts on, its course, its waves in time order and when its boss's warning starts. */
export interface StageData extends Course {
    waves: readonly Wave[];
    bossTime: number;
}

/** A course: the tile a stage starts on and the legs it scrolls along. */
interface Course {
    start: { x: number; y: number };
    legs: readonly Leg[];
}

const { up, upLeft, upRight } = headings;

// Stage 1, about 2½ minutes, climbing from easy to hard. The wasteland (0–30 s): drones from the top
// on slow paths that hold their fire and leave, then one pair that hovers, fires and dives. The
// woods (32–82 s): still from the top and its corners, but the paths end in an attack and the drones
// fire, slower than later on; the first gunship comes alone. The colony (88–122 s), with turrets at
// two-thirds speed: waves from the sides join and overlap, on shorter paths. Then a slow hold over
// the open land beyond it for the boss. Nothing comes from behind in stage 1.
const woodsFire = 0.6;
const stage1: StageData = {
    start: { x: -1744, y: -2584 },
    legs: [
        { angle: up, seconds: 30 },
        { angle: upRight, seconds: 12 },
        { angle: up, seconds: 36 },
        { angle: up, seconds: 28, speed: 0.65 },
        { angle: upRight, seconds: 14, speed: 0.65 },
        { angle: up, seconds: 10, speed: 0.3 },
    ],
    waves: [
        { time: 3, kind: "drone", count: 4, formation: "file", path: { pattern: "s-curve", after: "leave", holdFire: true } },
        { time: 9, kind: "drone", count: 4, formation: "line", path: { pattern: "swoop", after: "leave", holdFire: true } },
        { time: 15, kind: "drone", count: 3, formation: "file", path: { pattern: "loop", after: "leave", holdFire: true } },
        { time: 21, kind: "drone", count: 2, formation: "line", path: { pattern: "s-curve", after: "leave", holdFire: true } },
        { time: 25, kind: "drone", count: 2, formation: "line", path: { pattern: "dive", after: "dive" } },
        { time: 34, kind: "drone", count: 4, formation: "file", path: { pattern: "s-curve", after: "attack", share: 0.75 }, fire: woodsFire },
        { time: 41, kind: "gunship", count: 1, formation: "line", edge: "ahead" },
        { time: 49, kind: "drone", count: 4, formation: "line", path: { pattern: "swoop", after: "attack", share: 0.8 }, fire: woodsFire },
        { time: 53, kind: "drone", count: 3, formation: "file", edge: "aheadRight", fire: woodsFire },
        { time: 59, kind: "drone", count: 3, formation: "file", path: { pattern: "loop", after: "attack", share: 0.8 }, fire: woodsFire },
        { time: 66, kind: "drone", count: 4, formation: "line", edge: "ahead", fire: woodsFire },
        { time: 69, kind: "drone", count: 3, formation: "file", edge: "aheadLeft", fire: woodsFire },
        { time: 76, kind: "drone", count: 2, formation: "line", path: { pattern: "dive", after: "dive" }, fire: woodsFire },
        { time: 89, kind: "drone", count: 4, formation: "line", path: { pattern: "s-curve", after: "attack", share: 0.45 } },
        { time: 92, kind: "drone", count: 3, formation: "file", edge: "left" },
        { time: 97, kind: "drone", count: 4, formation: "line", path: { pattern: "swoop", after: "attack", share: 0.5 } },
        { time: 99, kind: "drone", count: 3, formation: "file", edge: "right" },
        { time: 104, kind: "gunship", count: 1, formation: "line", edge: "aheadRight" },
        { time: 108, kind: "drone", count: 3, formation: "file", path: { pattern: "loop", after: "attack", share: 0.55 } },
        { time: 112, kind: "drone", count: 2, formation: "file", edge: "left" },
        { time: 112, kind: "drone", count: 2, formation: "file", edge: "right" },
        { time: 117, kind: "drone", count: 2, formation: "line", path: { pattern: "dive", after: "dive" } },
    ],
    bossTime: 124,
};

// Stages 2 to 4 keep stage 1's waves and leg timing, each from a start tile and turn of its own, so
// its settlement passes under the 88–122 s stretch and the boss hold falls on open land beyond it:
// woods then a refinery, wasteland then a mine, woods then the military outpost.
const turnsTo = (turn: number): readonly Leg[] => stage1.legs.map(leg => leg.angle === upRight ? { ...leg, angle: turn } : leg);
const courses: readonly Course[] = [
    stage1,
    { start: { x: -914, y: 2218 }, legs: turnsTo(upLeft) },
    { start: { x: -983, y: -1042 }, legs: turnsTo(upRight) },
    { start: { x: 2609, y: -146 }, legs: turnsTo(upRight) },
];

/** How many stages fly a course of their own; later ones fly stage 1's. */
export const ownCourses = courses.length;
/** Seconds into every stage's course when its boss's warning starts. */
export const bossTime = stage1.bossTime;

// The boss for each stage number, cycling after the last.
const bossRotation: readonly Boss[] = [gunshipPair, carrierBoss, serpentBoss, crawlerBoss, whaleBoss];
// The WARNING shows this long before the boss enters.
const warningSeconds = 2;

// Each loop changes the waves as well as toughening the enemies, from the stage number given here on.
// From stage 2 the paths run faster and shorter, no wave holds its fire, paths that left attack
// instead, and drones come from the sides in the opening. From stage 3 waves also come from behind,
// a second pattern flies beside each, and the lone gunships come in pairs.
const loopFrom = { harder: 2, behind: 3 };
const fasterPaths = 1.3;
const shorterPaths = 0.7;
const earlySides: readonly Wave[] = [
    { time: 12, kind: "drone", count: 2, formation: "file", edge: "left" },
    { time: 18, kind: "drone", count: 2, formation: "file", edge: "right" },
];
const fromBehind: readonly Wave[] = [
    { time: 45, kind: "drone", count: 3, formation: "line", edge: "behind" },
    { time: 84, kind: "drone", count: 3, formation: "line", edge: "behind" },
];
// The pattern that flies beside each from stage 3; dives get no partner.
const partners: Record<Pattern, Pattern | null> = { "s-curve": "swoop", "swoop": "loop", "loop": "s-curve", "dive": null };

// A wave as stage `n` sends it, plus any partner wave beside it.
function loopWave(wave: Wave, n: number): Wave[]
{
    let changed: Wave = wave;
    if ("path" in wave)
    {
        const { path } = wave;
        const attack = path.after === "leave" ? "attack" : path.after;
        const share = attack === "attack" ? (path.share ?? 1) * shorterPaths : path.share;
        changed = { ...wave, path: { ...path, after: attack, holdFire: false, share, speed: (path.speed ?? 1) * fasterPaths } };
    }
    if (n < loopFrom.behind) {return [changed];}
    if (wave.kind === "gunship") {return [{ ...changed, count: 2 }];}
    const partner = "path" in changed ? partners[changed.path.pattern] : null;
    if (!partner || !("path" in changed)) {return [changed];}
    return [changed, { ...changed, count: Math.ceil(changed.count / 2), formation: "file", path: { ...changed.path, pattern: partner } }];
}

// Stage `n`'s waves: stage 1's, changed by the loop modifiers that number has unlocked, in time order.
function wavesFor(n: number): readonly Wave[]
{
    if (n < loopFrom.harder) {return stage1.waves;}
    const waves = [...stage1.waves.flatMap(wave => loopWave(wave, n)), ...earlySides];
    if (n >= loopFrom.behind) {waves.push(...fromBehind);}
    return waves.sort((a, b) => a.time - b.time);
}

// Each edge as a turn from the scroll's direction (y down, so a positive turn is clockwise).
const edgeTurns: Record<Edge, number> = { ahead: 0, aheadLeft: -0.7, aheadRight: 0.7, left: -Math.PI / 2, right: Math.PI / 2, behind: Math.PI };
// Each loop makes the enemies this much tougher than stage 1.
const toughnessStep = 0.2;
// The clear bonus: points per shield pip left, and for a stage with no deaths.
const shieldBonus = 500;
const flawlessBonus = 2000;
// "STAGE n" shows this long at a stage's start; "STAGE CLEAR" holds this long before the fade, and
// the fade to dark and back takes this long each way.
const introSeconds = 3;
const clearSeconds = 5;
const fadeSeconds = 0.6;

/** What a stage needs to send a wave: a group of a kind along a screen direction (radians, y down) from the view centre. */
export type SendGroup = (kind: AirKind, count: number, direction: number, formation: Formation, boss: boolean, path?: WavePath, fire?: number) => void;

/** A stage's state as a saved scene holds it; level 0 is no stage (explore mode, or the checks' free flight). */
export interface SavedStage {
    level: number;
    nextWave: number;
    bossSent: boolean;
    /** Seconds since the boss's warning started (-1 before). */
    warning?: number;
    /** The boss's own state, if it keeps one apart from the air enemies. */
    boss?: unknown;
    /** Seconds since the stage started, and since it was cleared (-1 before). */
    since: number;
    cleared: number;
    deathsBefore: number;
    bonus: { shield: number; flawless: number };
}

let level = 0;
// The waves of the stage being played.
let waves = stage1.waves;
let course: Course = stage1;
let nextWave = 0;
let boss = gunshipPair;
let warning = -1;
let bossSent = false;
let since = 0;
let cleared = -1;
let deathsBefore = 0;
let bonus = { shield: 0, flawless: 0 };

/** The stage a run is on, 1 and up, or 0 when it has none. */
export function stageLevel(): number
{
    return level;
}

/** The boss of stage `n` (1 and up). */
function bossFor(n: number): Boss
{
    return bossRotation[(Math.max(1, n) - 1) % bossRotation.length] ?? gunshipPair;
}

/** How much tougher than stage 1 the enemies of a stage are: speed, fire rate and hit points. */
export function stageToughness(n: number): number
{
    return 1 + toughnessStep * Math.max(0, n - 1);
}

// The course of stage `n` (1 and up); stage 0 and those past the table fly stage 1's.
function courseFor(n: number): Course
{
    return courses[n - 1] ?? stage1;
}

/** The legs stage `n` scrolls along. */
export function stageLegs(n: number): readonly Leg[]
{
    return courseFor(n).legs;
}

/** Where on the ground stage `n`'s course is `time` seconds in, in tiles: its start tile plus the scroll so far. */
export function coursePoint(n: number, time: number): { x: number; y: number }
{
    const { start, legs } = courseFor(n);
    const step = 1 / 60;
    const velocity = { x: 0, y: 0 };
    const point = { ...start };
    for (let t = 0; t < time - step / 2; t += step)
    {
        courseVelocity(legs, t + step, velocity);
        const move = screenOffsetToWorld(velocity.x * step, velocity.y * step);
        point.x += move.x;
        point.y += move.y;
    }
    return point;
}

/**
 * Starts stage `n` (0 ends the stage play) `time` seconds into its course, after `deaths` deaths
 * so far this run. Waves before that time are skipped, but the boss always comes.
 */
export function startStage(n: number, time: number, deaths: number): void
{
    level = n;
    waves = wavesFor(n);
    course = courseFor(n);
    boss = bossFor(n);
    nextWave = waves.findIndex(wave => wave.time >= time);
    if (nextWave < 0) {nextWave = waves.length;}
    warning = -1;
    bossSent = false;
    since = 0;
    cleared = -1;
    deathsBefore = deaths;
    bonus = { shield: 0, flawless: 0 };
}

/** What a step of the stage brought: the boss's warning, the boss beaten (with the bonus to add), or time to start the next stage. */
export type StageEvent = { kind: "warning" } | { kind: "clear"; points: number } | { kind: "next" } | null;

/**
 * Runs the stage one step at `time` seconds into its course: sends the waves that come due through
 * `send`, warns of the boss and brings it in, notices it beaten and counts the clear down to the
 * next stage. `shield` and `deaths` decide the clear bonus.
 */
export function updateStage(time: number, dt: number, send: SendGroup, shield: number, deaths: number): StageEvent
{
    if (level === 0) {return null;}
    since += dt;
    if (cleared >= 0)
    {
        cleared += dt;
        return cleared >= clearSeconds + fadeSeconds ? { kind: "next" } : null;
    }
    for (let wave = waves[nextWave]; wave && wave.time <= time; wave = waves[++nextWave])
    {
        const direction = courseAngle(course.legs, time) + ("edge" in wave ? edgeTurns[wave.edge] : 0);
        send(wave.kind, wave.count, direction, wave.formation, false, "path" in wave ? wave.path : undefined, wave.fire);
    }
    if (warning < 0 && time >= stage1.bossTime)
    {
        warning = 0;
        return { kind: "warning" };
    }
    if (!bossIn(time, dt) || boss.left() > 0) {return null;}
    cleared = 0;
    bonus = { shield: shield * shieldBonus, flawless: deaths === deathsBefore ? flawlessBonus : 0 };
    return { kind: "clear", points: bonus.shield + bonus.flawless };
}

// Counts the warning down and brings the boss in at its end, ahead of the scroll; whether it's in.
function bossIn(time: number, dt: number): boolean
{
    if (warning < 0 || bossSent) {return bossSent;}
    warning += dt;
    if (warning < warningSeconds) {return false;}
    boss.enter(courseAngle(course.legs, time));
    bossSent = true;
    return true;
}

/** Whether the stage is cleared and resting before the next: enemies hold fire and nothing hits the ship. */
export function stageResting(): boolean
{
    return level > 0 && cleared >= 0;
}

/** Whether a stage's boss is warned of or in, and still being fought. */
export function bossFight(): boolean
{
    return level > 0 && warning >= 0 && cleared < 0;
}

/** The boss being fought, once it has come in, for the frame loop to run its own hooks. */
export function stageBoss(): Boss | null
{
    return level > 0 && bossSent && cleared < 0 ? boss : null;
}

/** The boss beaten while the cleared stage rests, for the frame loop to run what it leaves behind. */
export function beatenBoss(): Boss | null
{
    return level > 0 && bossSent && cleared >= 0 ? boss : null;
}

/** Every boss in the rotation, to clear them all. */
export function allBosses(): readonly Boss[]
{
    return [...new Set(bossRotation)];
}

/** The HUD's WARNING before the boss enters: its name and seconds into the warning; null otherwise. */
export function bossWarning(): { name: string; time: number } | null
{
    return level > 0 && warning >= 0 && !bossSent && cleared < 0 ? { name: boss.name, time: warning } : null;
}

/** The HUD's boss bar: the boss's name and how full the bar is, filling up through the warning; null outside a boss fight. */
export function bossBar(): { name: string; fill: number } | null
{
    if (!bossFight()) {return null;}
    return { name: boss.name, fill: bossSent ? Math.max(0, boss.health()) : Math.min(1, warning / warningSeconds) };
}

/** The stage's message lines for the HUD: "STAGE n" at its start, then "STAGE CLEAR" with its bonus. */
export function stageMessages(): HudLine[]
{
    if (level === 0) {return [];}
    if (cleared >= 0 && cleared < clearSeconds)
    {
        const lines: HudLine[] = [
            { text: "STAGE CLEAR", size: 3, role: "hudTitle" },
            { text: "SHIELD BONUS " + String(bonus.shield), size: 2, role: "hudText" },
        ];
        if (bonus.flawless > 0) {lines.push({ text: "NO DEATHS " + String(bonus.flawless), size: 2, role: "hudNotice" });}
        return lines;
    }
    // A blank line under it lifts it clear of the ship, which starts at the view centre.
    if (cleared < 0 && since < introSeconds) {return [{ text: "STAGE " + String(level), size: 3, role: "hudTitle" }, { text: "", size: 6, role: "hudTitle" }];}
    return [];
}

/** How dark the fade over the view is, 0 to 1, in four hard steps: in from dark at a stage's start, out to dark before the next. */
export function stageCurtain(): number
{
    if (level === 0) {return 0;}
    const fadeIn = 1 - since / fadeSeconds;
    const fadeOut = cleared >= 0 ? (cleared - clearSeconds) / fadeSeconds : 0;
    const dark = Math.max(0, Math.min(1, Math.max(fadeIn, fadeOut)));
    return Math.ceil(dark * 4) / 4;
}

/** A copy of the stage's state, for a saved scene. */
export function saveStage(): SavedStage
{
    return { level, nextWave, bossSent, warning, boss: boss.save?.(), since, cleared, deathsBefore, bonus: { ...bonus } };
}

/** Puts the stage back as a saved scene had it; a scene from before stages has none. */
export function restoreStage(saved: SavedStage | undefined): void
{
    ({ level, nextWave, bossSent, since, cleared, deathsBefore } = saved ?? { level: 0, nextWave: 0, bossSent: false, since: 0, cleared: -1, deathsBefore: 0 });
    // A scene from before the warning had its boss in already if it was sent.
    warning = saved?.warning ?? (bossSent ? warningSeconds : -1);
    waves = wavesFor(level);
    course = courseFor(level);
    boss = bossFor(level);
    for (const each of allBosses()) {each.clear?.();}
    if (saved?.boss !== undefined) {boss.restore?.(saved.boss);}
    bonus = { ...(saved?.bonus ?? { shield: 0, flawless: 0 }) };
}
