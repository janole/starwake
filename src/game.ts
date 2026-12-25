import { exp } from "./exact.ts";

// The run's state: which screen the game is on (title, playing, paused, game over), the score
// (kills and points), the run's length in simulated seconds, the lives, the ship's shield and
// whether it is flying or dead, with the invulnerability after a hit or a respawn, the high score,
// and how hot the fight is (the threat level the soundtrack follows). The field guide is a screen
// of its own off the title, with no run.

/** The screens around the action: the title, the field guide off it, a run (paused on top of it) and its game over. */
export type Phase = "title" | "guide" | "playing" | "paused" | "over";

/** Whether the ship is flying or lies wrecked, waiting to respawn. */
export type RunState = "playing" | "dead";

/** Shield points the ship starts and respawns with. */
export const fullShield = 3;
/** Ships a run starts with; losing the last one ends it. */
export const startLives = 3;
// Invulnerability after a hit and after a respawn, and how long the wreck lies before the respawn, in seconds.
const hitGrace = 1.5;
const respawnGrace = 2;
const deadTime = 2;
// Game over ignores Enter this long, so a key still held from playing doesn't skip it.
const overLockout = 1.5;
const storageKey = "starwake.highScore";
// Threat: each enemy in view and each enemy orb in flight adds this much, up to 1. It rises
// quickly when a fight starts and falls slowly after, so the music doesn't flap between waves.
// While a stage's boss is alive it stays at least at `bossThreat`.
const threatPerEnemy = 0.15;
const threatPerShot = 0.04;
const threatRise = 0.8;
const threatFall = 3;
const bossThreat = 0.75;

let phase: Phase = "title";
let points = 0;
let killCount = 0;
let livesLeft = startLives;
let shieldPoints = fullShield;
let state: RunState = "playing";
let deathCount = 0;
// Seconds of invulnerability left, of lying dead, and of the game over lockout.
let grace = 0;
let dead = 0;
let lockout = 0;
// Simulated seconds of the run so far, over all stages and without pauses or game over.
let seconds = 0;
// The flight check keeps the ship alive so its runs stay comparable.
let alwaysInvulnerable = false;
let best = loadHighScore();
let newBest = false;
// A replay leaves the player's high score alone.
let counts = true;
let threat = 0;

// Storage can be unavailable (some browsers block it for file:// pages); then the high score
// lasts for the session only.
function loadHighScore(): number
{
    try
    {
        const value = Number(localStorage.getItem(storageKey));
        return Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
    }
    catch
    {
        return 0;
    }
}

function saveHighScore(value: number): void
{
    try
    {
        localStorage.setItem(storageKey, String(value));
    }
    catch
    {
        // Session only.
    }
}

/** The run for a saved scene: everything but the high score, which stays the player's own. */
export interface SavedRun {
    phase: Phase;
    points: number;
    kills: number;
    lives: number;
    shield: number;
    state: RunState;
    deaths: number;
    grace: number;
    dead: number;
    lockout: number;
    newBest: boolean;
    threat: number;
    /** The run's length so far; a scene from before it has none. */
    seconds?: number;
}

/** A copy of the run's state, for a saved scene. */
export function saveRun(): SavedRun
{
    return { phase, points, kills: killCount, lives: livesLeft, shield: shieldPoints, state, deaths: deathCount, grace, dead, lockout, newBest, threat, seconds };
}

/** Puts the run back as a saved scene had it. */
export function restoreRun(saved: SavedRun): void
{
    ({ phase, points, state, grace, dead, lockout, newBest, threat } = saved);
    killCount = saved.kills;
    livesLeft = saved.lives;
    shieldPoints = saved.shield;
    deathCount = saved.deaths;
    seconds = saved.seconds ?? 0;
}

/** The screen the game is on. */
export function currentPhase(): Phase
{
    return phase;
}

/** Puts another screen on over a run that goes on behind the title, or its own back; returns the one that was on. */
export function switchPhase(next: Phase): Phase
{
    const was = phase;
    phase = next;
    return was;
}

/** Starts a fresh run: score, kills, deaths, lives and shield reset, with a moment of grace. A replay's doesn't count for the high score. */
export function startRun(replay = false): void
{
    counts = !replay;
    phase = "playing";
    points = 0;
    killCount = 0;
    deathCount = 0;
    livesLeft = startLives;
    shieldPoints = fullShield;
    state = "playing";
    grace = respawnGrace;
    dead = 0;
    lockout = 0;
    newBest = false;
    threat = 0;
    seconds = 0;
}

/** Pauses a run or resumes it; ignored outside one. */
export function togglePause(): void
{
    if (phase === "playing") {phase = "paused";}
    else if (phase === "paused") {phase = "playing";}
}

/** Pauses a run, e.g. when the tab is hidden; ignored outside one. */
export function pause(): void
{
    if (phase === "playing") {phase = "paused";}
}

/** Whether game over is showing and its lockout has passed, so Enter leaves it. */
export function canLeaveGameOver(): boolean
{
    return phase === "over" && lockout === 0;
}

/** Opens the field guide from the title; true if it did. */
export function enterGuide(): boolean
{
    if (phase !== "title") {return false;}
    phase = "guide";
    return true;
}

/** Leaves the field guide for the title; true if it did. */
export function leaveGuide(): boolean
{
    if (phase !== "guide") {return false;}
    phase = "title";
    return true;
}

/** Leaves game over for the title, once its lockout has passed; true if it did. */
export function leaveGameOver(): boolean
{
    if (!canLeaveGameOver()) {return false;}
    phase = "title";
    return true;
}

/** Leaves a paused run for the title, keeping its score if it's the best; true if it did. */
export function quitToTitle(): boolean
{
    if (phase !== "paused") {return false;}
    phase = "title";
    threat = 0;
    keepBest();
    return true;
}

/** Ends a replay, wherever its run got to, on the title. */
export function endReplay(): void
{
    phase = "title";
    threat = 0;
}

/** The best score so far, kept across reloads where storage allows. */
export function highScore(): number
{
    return best;
}

/** Whether the run that just ended set the high score. */
export function isNewHighScore(): boolean
{
    return newBest;
}

/** Counts a kill worth some points. */
export function addKill(value: number): void
{
    killCount++;
    points += value;
}

/** Adds bonus points (a stage clear's) without counting a kill. */
export function addBonus(value: number): void
{
    points += value;
}

/** Refills the shield, as a new stage starts. */
export function refillShield(): void
{
    if (state === "playing") {shieldPoints = fullShield;}
}

/** The points scored this run. */
export function score(): number
{
    return points;
}

/** Simulated seconds of this run, over all its stages, without pauses. */
export function runSeconds(): number
{
    return seconds;
}

/** How many enemies were destroyed this run. */
export function kills(): number
{
    return killCount;
}

/** Ships left this run, counting the one flying. */
export function lives(): number
{
    return livesLeft;
}

/** The ship's shield points left. */
export function shield(): number
{
    return shieldPoints;
}

/** Whether the ship is flying or dead. */
export function runState(): RunState
{
    return state;
}

/** How many times the ship was destroyed this run. */
export function deaths(): number
{
    return deathCount;
}

/** Seconds of invulnerability left after a hit or respawn; 0 when hits land. */
export function graceLeft(): number
{
    return grace;
}

/** Whether hits pass through the ship right now. */
export function isInvulnerable(): boolean
{
    return alwaysInvulnerable || grace > 0 || state === "dead";
}

/** Keeps the ship from taking hits, or lets them land again. */
export function setInvulnerable(on: boolean): void
{
    alwaysInvulnerable = on;
}

/** Takes a hit: costs a shield point and grants a moment of grace, or at none left kills the ship and costs a life. */
export function damage(): "hit" | "killed"
{
    shieldPoints = Math.max(0, shieldPoints - 1);
    if (shieldPoints > 0)
    {
        grace = hitGrace;
        return "hit";
    }
    state = "dead";
    dead = deadTime;
    grace = 0;
    deathCount++;
    livesLeft = Math.max(0, livesLeft - 1);
    return "killed";
}

/**
 * Follows the fight one step: the threat heads for a level set by the enemies in view and the
 * enemy orbs in flight (and the boss, while one is alive), and for 0 outside a run.
 */
export function updateThreat(enemies: number, enemyShots: number, dt: number, boss = false): void
{
    const fight = Math.min(1, enemies * threatPerEnemy + enemyShots * threatPerShot);
    const target = phase === "playing" ? Math.max(fight, boss ? bossThreat : 0) : 0;
    threat += (target - threat) * (1 - exp(-dt / (target > threat ? threatRise : threatFall)));
}

/** How hot the fight is, from 0 (nothing about) to 1 (a full fight). */
export function threatLevel(): number
{
    return threat;
}

// Ends the run: game over, keeping the score if it's the best.
function gameOver(): void
{
    phase = "over";
    lockout = overLockout;
    // The fight is over at once, so the music's layers start fading under the sting.
    threat = 0;
    keepBest();
}

// Keeps the run's score as the high score if it beats it.
function keepBest(): void
{
    newBest = counts && points > best;
    if (!newBest) {return;}
    best = points;
    saveHighScore(best);
}

/**
 * Counts down the grace, the time dead and the game over lockout. Once the wreck has lain long
 * enough, the ship respawns ("respawn") or, with no lives left, the run ends ("over").
 */
export function updateRun(dt: number): "respawn" | "over" | null
{
    grace = Math.max(0, grace - dt);
    lockout = Math.max(0, lockout - dt);
    if (phase === "playing") {seconds += dt;}
    if (phase !== "playing" || state !== "dead") {return null;}
    dead -= dt;
    if (dead > 0) {return null;}
    if (livesLeft === 0)
    {
        gameOver();
        return "over";
    }
    state = "playing";
    shieldPoints = fullShield;
    grace = respawnGrace;
    return "respawn";
}
