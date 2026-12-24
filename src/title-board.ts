import type { HudLine } from "./hud.ts";
import { boardLines } from "./scoreboard.ts";
import type { Board } from "./scores.ts";
import { loadBoard } from "./scores.ts";

// The top 10 on the title, taking turns with the title lines as an arcade machine's attract
// screen does. The board loads once when the page opens and again each time a run returns to the
// title, never on a timer; an empty or unreachable board leaves the title as it was. It swaps in
// with a hard cut, nothing scrolls or blinks, and the first key or touch brings the title back at
// once while still doing its usual job.

// The title lines show this long, then the board this long, round and round. The first turn after
// the page opens comes sooner, so a new visitor sees there is a board before starting.
const titleSeconds = 12;
const boardSeconds = 8;
const firstTitleSeconds = 6;

let board: Board | null = null;
// Counts loads, so an answer arriving after a newer load was asked for is ignored.
let loads = 0;
let time = titleSeconds - firstTitleSeconds;

/** Loads the board for the title (nothing without a scores service); after a run, the title lines start their turn again. */
export function loadTitleBoard(): void
{
    const asked = ++loads;
    if (asked > 1) {time = 0;}
    void loadBoard().then(loaded =>
    {
        if (asked === loads) {board = loaded && loaded.top.length > 0 ? loaded : null;}
    });
}

/** Advances the turns by `dt` seconds on the title. */
export function advanceTitleBoard(dt: number): void
{
    if (board) {time = (time + dt) % (titleSeconds + boardSeconds);}
}

/** Brings the title lines back, starting their turn again. */
export function wakeTitle(): void
{
    time = 0;
}

/** Whether the board has its turn on the title now. */
export function titleBoardShown(): boolean
{
    return board !== null && time >= titleSeconds;
}

/** The board's lines for the title, in two columns if asked (touch landscape, clear of its menu). */
export function titleBoardLines(columns: boolean): HudLine[]
{
    return board ? boardLines(board, columns, false, "STARWAKE TOP 10") : [];
}

// Capture comes first, so the title is back before the key or touch does its job.
window.addEventListener("keydown", wakeTitle, { capture: true });
window.addEventListener("pointerdown", wakeTitle, { capture: true });
