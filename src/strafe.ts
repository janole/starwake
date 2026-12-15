// Whether holding fire locks the ship's heading, so it strafes while it shoots. Off by default on desktop:
// the auto-scroll stages bring enemies in from ahead, so the nose follows the flight (slowly while
// firing) and the bolts go where it points; touch play turns it on unless the player chose. Kept in localStorage where the browser allows it, like the game mode;
// `?strafe=on|off` in the page's address picks it for the session without changing the kept one.

const storageKey = "starwake.strafe";
const params = new URLSearchParams(location.search);
const chosen = asSetting(params.get("strafe")) ?? loadStrafe();
let strafe = chosen ?? false;
// With the lock off, the nose turns this slowly (rad/s) while fire is held, so it is easier to aim;
// a temporary `?fireturn=<rad/s>` tries other rates for the session, 0 acting as the lock.
const fireTurnRate = asRate(params.get("fireturn")) ?? 1.5;

function asRate(value: string | null): number | undefined
{
    const rate = value === null || value === "" ? NaN : Number(value);
    return Number.isFinite(rate) && rate >= 0 ? rate : undefined;
}

function asSetting(value: string | null): boolean | undefined
{
    if (value === "on") {return true;}
    if (value === "off") {return false;}
    return undefined;
}

function loadStrafe(): boolean | undefined
{
    try
    {
        return asSetting(localStorage.getItem(storageKey));
    }
    catch
    {
        return undefined;
    }
}

/** Whether holding fire locks the heading. */
export function strafeOn(): boolean
{
    return strafe;
}

/** How fast the nose turns while fire is held, in rad/s: 0 with the lock on. */
export function firingTurnRate(): number
{
    return strafe ? 0 : fireTurnRate;
}

/** Turns the lock on, as touch play prefers, unless the address or a kept choice picked a setting. */
export function preferStrafe(): void
{
    if (chosen === undefined) {strafe = true;}
}

/** Uses a setting for this session, without keeping it. */
export function setStrafe(on: boolean): void
{
    strafe = on;
}

/** Switches the strafe lock and keeps the choice across reloads; returns the new setting. */
export function toggleStrafe(): boolean
{
    strafe = !strafe;
    try
    {
        localStorage.setItem(storageKey, strafe ? "on" : "off");
    }
    catch
    {
        // Session only.
    }
    return strafe;
}
