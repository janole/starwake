import type { ControlMode } from "./flight.ts";

// Which control mode the arrows use, kept in localStorage where the browser allows it (some block
// storage for file:// pages; then a switch lasts the session). `?controls=screen|ship` in the page's
// address picks the mode at start without changing the kept one, so a shared link or a check
// doesn't overwrite the player's choice.

const storageKey = "starwake.controls";
const modes: readonly ControlMode[] = ["screen", "ship"];
const asked = new URLSearchParams(location.search).get("controls");
let mode: ControlMode = asMode(asked) ?? loadMode();

function asMode(value: string | null): ControlMode | undefined
{
    return modes.find(candidate => candidate === value);
}

function loadMode(): ControlMode
{
    try
    {
        return asMode(localStorage.getItem(storageKey)) ?? "screen";
    }
    catch
    {
        return "screen";
    }
}

function saveMode(): void
{
    try
    {
        localStorage.setItem(storageKey, mode);
    }
    catch
    {
        // Session only.
    }
}

/** The control mode in use. */
export function controlMode(): ControlMode
{
    return mode;
}

/** Uses a control mode for this session, without keeping it. */
export function setControlMode(next: ControlMode): void
{
    mode = next;
}

/** Switches to the next control mode and keeps it across reloads; returns the new mode. */
export function cycleControlMode(): ControlMode
{
    mode = modes[(modes.indexOf(mode) + 1) % modes.length] ?? "screen";
    saveMode();
    return mode;
}
