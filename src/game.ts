// The run's state: the score (kills and points, which the HUD will show), the ship's shield and
// whether it is flying or dead, with the invulnerability after a hit or a respawn.

/** Whether the ship is flying or lies wrecked, waiting to respawn. */
export type RunState = "playing" | "dead";

/** Shield points the ship starts and respawns with. */
export const fullShield = 3;
// Invulnerability after a hit and after a respawn, and how long the wreck lies before the respawn, in seconds.
const hitGrace = 1.5;
const respawnGrace = 2;
const deadTime = 2;

let points = 0;
let killCount = 0;
let shieldPoints = fullShield;
let state: RunState = "playing";
let deathCount = 0;
// Seconds of invulnerability left, and of lying dead.
let grace = 0;
let dead = 0;
// The flight check keeps the ship alive so its runs stay comparable.
let alwaysInvulnerable = false;

/** Counts a kill worth some points. */
export function addKill(value: number): void
{
    killCount++;
    points += value;
}

/** The points scored this run. */
export function score(): number
{
    return points;
}

/** How many enemies were destroyed this run. */
export function kills(): number
{
    return killCount;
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

/** Takes a hit: costs a shield point and grants a moment of grace, or kills at none left. */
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
    return "killed";
}

/** Counts down the grace and the time dead; true on the step the ship should respawn. */
export function updateRun(dt: number): boolean
{
    grace = Math.max(0, grace - dt);
    if (state !== "dead") {return false;}
    dead -= dt;
    if (dead > 0) {return false;}
    state = "playing";
    shieldPoints = fullShield;
    grace = respawnGrace;
    return true;
}
