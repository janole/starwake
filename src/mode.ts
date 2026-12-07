// Whether a run is a game (play) or a calm flight with no enemies (explore), kept in localStorage
// where the browser allows it, like the control mode. `?mode=play|explore` in the page's address
// picks the mode at start without changing the kept one, so a link straight into explore mode
// doesn't overwrite the player's choice.

/** Play is the game; explore flies the same ship over the same world with no enemies and no score. */
export type GameMode = "play" | "explore";

const storageKey = "starwake.mode";
const modes: readonly GameMode[] = ["play", "explore"];
const asked = new URLSearchParams(location.search).get("mode");
let mode: GameMode = asMode(asked) ?? loadMode();

function asMode(value: string | null): GameMode | undefined
{
    return modes.find(candidate => candidate === value);
}

function loadMode(): GameMode
{
    try
    {
        return asMode(localStorage.getItem(storageKey)) ?? "play";
    }
    catch
    {
        return "play";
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

/** The mode the next (or current) run uses. */
export function gameMode(): GameMode
{
    return mode;
}

/** Whether runs are in explore mode. */
export function isExploring(): boolean
{
    return mode === "explore";
}

/** Uses a mode for this session, without keeping it. */
export function setGameMode(next: GameMode): void
{
    mode = next;
}

/** Switches between play and explore and keeps the choice across reloads; returns the new mode. */
export function cycleGameMode(): GameMode
{
    mode = modes[(modes.indexOf(mode) + 1) % modes.length] ?? "play";
    saveMode();
    return mode;
}
