// Whether holding fire locks the ship's heading, so it strafes while it shoots. Off by default:
// the auto-scroll stages bring enemies in from ahead, so the nose follows the flight and the bolts
// go where it points. Kept in localStorage where the browser allows it, like the game mode;
// `?strafe=on|off` in the page's address picks it for the session without changing the kept one.

const storageKey = "starwake.strafe";
let strafe = asSetting(new URLSearchParams(location.search).get("strafe")) ?? loadStrafe();

function asSetting(value: string | null): boolean | undefined
{
    if (value === "on") {return true;}
    if (value === "off") {return false;}
    return undefined;
}

function loadStrafe(): boolean
{
    try
    {
        return asSetting(localStorage.getItem(storageKey)) ?? false;
    }
    catch
    {
        return false;
    }
}

/** Whether holding fire locks the heading. */
export function strafeOn(): boolean
{
    return strafe;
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
