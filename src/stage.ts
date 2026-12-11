import type { AirKind, Formation, WavePath } from "./enemies.ts";
import type { HudLine } from "./hud.ts";
import { screenOffsetToWorld } from "./iso.ts";
import type { Leg } from "./scroll.ts";
import { courseAngle, courseVelocity, headings } from "./scroll.ts";

// The stage: the objective of a run in play mode. A stage is data: the auto-scroll course it flies
// (legs) and the waves it sends (at a time on the course, a group of a kind in a formation from an
// edge of the view). The world under it stays endless and procedural, so the stage starts at a fixed
// tile, chosen so that wasteland, then woods, then a colony with its rooftop turrets pass under
// the legs. A wave of drones may fly a scripted path (paths.ts) instead of entering from an edge. It ends on a slow hold where a gunship pair, the boss, comes in. When both are down:
// "STAGE CLEAR", a bonus for the shield left and for no deaths, a fade, and the stage starts again
// from the top, its enemies faster, firing sooner and taking more hits ("STAGE 2" and on).

/** Where a wave enters, relative to the scroll's direction. */
export type Edge = "ahead" | "aheadLeft" | "aheadRight" | "left" | "right" | "behind";

/** One wave: at `time` seconds into the course, `count` enemies of a kind enter in a formation, from an edge or (drones only) on a scripted path. */
export type Wave = {
    time: number;
    kind: AirKind;
    count: number;
    formation: Formation;
    boss?: boolean;
} & ({ edge: Edge } | { path: WavePath });

/** A stage: the tile it starts on, its course and its waves in time order. */
export interface StageData {
    start: { x: number; y: number };
    legs: readonly Leg[];
    waves: readonly Wave[];
}

const { up, upRight } = headings;

// Stage 1, about 2½ minutes: wasteland with drones from the top on slow paths that hold their fire
// and leave, then one pair that hovers, fires and dives (0–30 s), the woods with the types mixed
// (32–82 s), a colony with turrets at two-thirds speed (88–122 s), then a slow hold over the open
// land beyond it for the boss pair. Quiet stretches sit between the sections.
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
        { time: 34, kind: "drone", count: 5, formation: "line", edge: "ahead" },
        { time: 41, kind: "gunship", count: 1, formation: "line", edge: "ahead" },
        { time: 50, kind: "drone", count: 4, formation: "file", edge: "aheadRight" },
        { time: 52, kind: "drone", count: 4, formation: "file", edge: "aheadLeft" },
        { time: 61, kind: "drone", count: 3, formation: "line", edge: "behind" },
        { time: 67, kind: "drone", count: 5, formation: "line", edge: "ahead" },
        { time: 89, kind: "drone", count: 3, formation: "line", edge: "ahead" },
        { time: 97, kind: "drone", count: 4, formation: "line", edge: "aheadLeft" },
        { time: 104, kind: "gunship", count: 1, formation: "line", edge: "aheadRight" },
        { time: 112, kind: "drone", count: 2, formation: "file", edge: "left" },
        { time: 112, kind: "drone", count: 2, formation: "file", edge: "right" },
        { time: 124, kind: "gunship", count: 2, formation: "line", edge: "ahead", boss: true },
    ],
};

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
export type SendGroup = (kind: AirKind, count: number, direction: number, formation: Formation, boss: boolean, path?: WavePath) => void;

/** A stage's state as a saved scene holds it; level 0 is no stage (explore mode, or the checks' free flight). */
export interface SavedStage {
    level: number;
    nextWave: number;
    bossSent: boolean;
    /** Seconds since the stage started, and since it was cleared (-1 before). */
    since: number;
    cleared: number;
    deathsBefore: number;
    bonus: { shield: number; flawless: number };
}

let level = 0;
let nextWave = 0;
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

/** How much tougher than stage 1 the enemies of a stage are: speed, fire rate and hit points. */
export function stageToughness(n: number): number
{
    return 1 + toughnessStep * Math.max(0, n - 1);
}

/** The course every stage flies. */
export function stageLegs(): readonly Leg[]
{
    return stage1.legs;
}

/** Where on the ground the course is `time` seconds in, in tiles: the stage's start tile plus the scroll so far. */
export function coursePoint(time: number): { x: number; y: number }
{
    const step = 1 / 60;
    const velocity = { x: 0, y: 0 };
    const point = { ...stage1.start };
    for (let t = 0; t < time - step / 2; t += step)
    {
        courseVelocity(stage1.legs, t + step, velocity);
        const move = screenOffsetToWorld(velocity.x * step, velocity.y * step);
        point.x += move.x;
        point.y += move.y;
    }
    return point;
}

/**
 * Starts stage `n` (0 ends the stage play) `time` seconds into its course, after `deaths` deaths
 * so far this run. Waves before that time are skipped, but the boss pair always comes.
 */
export function startStage(n: number, time: number, deaths: number): void
{
    level = n;
    nextWave = stage1.waves.findIndex(wave => wave.time >= time || wave.boss === true);
    if (nextWave < 0) {nextWave = stage1.waves.length;}
    bossSent = false;
    since = 0;
    cleared = -1;
    deathsBefore = deaths;
    bonus = { shield: 0, flawless: 0 };
}

/** What a step of the stage brought: the boss pair down (with the bonus to add), or time to start the next stage. */
export type StageEvent = { kind: "clear"; points: number } | { kind: "next" } | null;

/**
 * Runs the stage one step at `time` seconds into its course: sends the waves that come due through
 * `send`, notices the boss pair gone (`bossesLeft` alive or still to enter) and counts the clear
 * down to the next stage. `shield` and `deaths` decide the clear bonus.
 */
export function updateStage(time: number, dt: number, send: SendGroup, bossesLeft: () => number, shield: number, deaths: number): StageEvent
{
    if (level === 0) {return null;}
    since += dt;
    if (cleared >= 0)
    {
        cleared += dt;
        return cleared >= clearSeconds + fadeSeconds ? { kind: "next" } : null;
    }
    for (let wave = stage1.waves[nextWave]; wave && wave.time <= time; wave = stage1.waves[++nextWave])
    {
        const direction = courseAngle(stage1.legs, time) + ("edge" in wave ? edgeTurns[wave.edge] : 0);
        send(wave.kind, wave.count, direction, wave.formation, wave.boss ?? false, "path" in wave ? wave.path : undefined);
        if (wave.boss) {bossSent = true;}
    }
    if (!bossSent || bossesLeft() > 0) {return null;}
    cleared = 0;
    bonus = { shield: shield * shieldBonus, flawless: deaths === deathsBefore ? flawlessBonus : 0 };
    return { kind: "clear", points: bonus.shield + bonus.flawless };
}

/** Whether the stage is cleared and resting before the next: enemies hold fire and nothing hits the ship. */
export function stageResting(): boolean
{
    return level > 0 && cleared >= 0;
}

/** Whether a stage's boss pair has come in and is still being fought. */
export function bossFight(): boolean
{
    return level > 0 && bossSent && cleared < 0;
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
    return { level, nextWave, bossSent, since, cleared, deathsBefore, bonus: { ...bonus } };
}

/** Puts the stage back as a saved scene had it; a scene from before stages has none. */
export function restoreStage(saved: SavedStage | undefined): void
{
    ({ level, nextWave, bossSent, since, cleared, deathsBefore } = saved ?? { level: 0, nextWave: 0, bossSent: false, since: 0, cleared: -1, deathsBefore: 0 });
    bonus = { ...(saved?.bonus ?? { shield: 0, flawless: 0 }) };
}
