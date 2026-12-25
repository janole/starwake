import type { HudLine } from "./hud.ts";
import { frameWidth, isPortrait, playBottom, playTop, viewWidth } from "./iso.ts";
import { canReplay } from "./recording.ts";
import { boardLines } from "./scoreboard.ts";
import type { Board, Standing } from "./scores.ts";
import { loadBoard } from "./scores.ts";

// The top 10 on the title, taking turns with the title lines as an arcade machine's attract
// screen does. The board loads once when the page opens and again each time a run returns to the
// title, never on a timer; an empty or unreachable board leaves the title as it was. It swaps in
// with a hard cut, nothing scrolls or blinks, and the first key or touch brings the title back at
// once while still doing its usual job. Opened, it stays, to pick a run to watch: those with a
// recording this version can play are marked.

// The title lines show this long, then the board this long, round and round. The first turn after
// the page opens comes sooner, so a new visitor sees there is a board before starting.
const titleSeconds = 12;
const boardSeconds = 8;
const firstTitleSeconds = 6;
// On touch, frame pixels from row to row at most, and what the heading and the help take.
const widePitch = 34;
const boardSurround = 70;

const noRuns: readonly Standing[] = [];

let board: Board | null = null;
// Counts loads, so an answer arriving after a newer load was asked for is ignored.
let loads = 0;
let time = titleSeconds - firstTitleSeconds;
let open = false;
// The recording of the run chosen last.
let chosen = "";
let notice = "";

/** Loads the board for the title (nothing without a scores service); after a run, the title lines start their turn again. */
export function loadTitleBoard(): void
{
    const asked = ++loads;
    if (asked > 1) {wakeTitle();}
    void loadBoard().then(loaded =>
    {
        if (asked !== loads) {return;}
        if (loaded && loaded.top.length > 0) {board = loaded;}
        // An open board stays on when the service doesn't answer.
        else if (!open || loaded) {board = null;}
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

/** Whether there is a board to show. */
export function hasTitleBoard(): boolean
{
    return board !== null;
}

/** The board's runs, best first; the same array until the board loads again. */
export function boardRuns(): readonly Standing[]
{
    return board?.top ?? noRuns;
}

/** Whether the board has its turn on the title now, or is open. */
export function titleBoardShown(): boolean
{
    return board !== null && (open || time >= titleSeconds);
}

/** Whether the board is open to pick a run to watch. */
export function titleBoardOpen(): boolean
{
    return open && board !== null;
}

/** Opens the board, on the run picked last or the best that can be watched, and loads it afresh. */
export function openTitleBoard(): void
{
    if (!board) {return;}
    open = true;
    notice = "";
    loadTitleBoard();
}

/** Closes the board, back to the title lines. */
export function closeTitleBoard(): void
{
    open = false;
    wakeTitle();
}

/** Says something under the open board, such as why a run can't be watched; "" brings its help back. */
export function tellTitleBoard(text: string): void
{
    notice = text;
}

/** What the open board says in place of its help, or "" for nothing. */
export function titleNotice(): string
{
    return notice;
}

/** The run chosen to be watched, or null if none can be. */
export function chosenRun(): Standing | null
{
    const runs = watchable();
    return runs.find(run => run.recording?.id === chosen) ?? runs[0] ?? null;
}

/** Chooses the run with this recording. */
export function chooseRun(recording: string): void
{
    chosen = recording;
    notice = "";
}

/** Chooses the next (1) or previous (-1) run that can be watched, wrapping round. */
export function moveChosen(delta: 1 | -1): void
{
    const runs = watchable();
    const at = runs.findIndex(run => run === chosenRun());
    const next = runs[(at + delta + runs.length) % runs.length];
    if (next?.recording) {chooseRun(next.recording.id);}
}

function canWatch(run: Standing): boolean
{
    return run.recording !== null && canReplay(run.recording.version);
}

function watchable(): Standing[]
{
    return board?.top.filter(canWatch) ?? [];
}

/** The board's lines for the title; for touch the rows stand a thumb apart, in landscape in two columns clear of its menu. */
export function titleBoardLines(touch: boolean): HudLine[]
{
    if (!board) {return [];}
    const columns = touch && !isPortrait();
    const lines = boardLines(board, { columns, heading: "STARWAKE TOP 10", pitch: touch ? touchPitch(board) : undefined, watch: { can: canWatch, chosen: open && !touch ? chosenRun() : null } });
    const help = helpLine(touch);
    if (help) {lines.push({ text: help, size: touch ? 2 : 1, gap: touch ? 20 : 12, role: notice && open ? "hudNotice" : "hudText" });}
    return lines;
}

function helpLine(touch: boolean): string
{
    if (open && notice) {return notice;}
    if (watchable().length === 0) {return open ? "NO RUN TO WATCH YET" + (touch ? "" : "   ESC BACK") : "";}
    if (touch) {return "TAP A ▶ RUN TO WATCH";}
    return open ? "↑↓ CHOOSE   ENTER WATCH   ESC BACK" : "T TO WATCH A RUN";
}

// Rows as far apart as a thumb wants, as long as the board fits the flight area.
function touchPitch(shown: Board): number
{
    if (!isPortrait()) {return widePitch;}
    const room = (playBottom - playTop) * frameWidth / viewWidth - boardSurround;
    return Math.max(18, Math.min(widePitch, Math.floor(room / (shown.top.length + (shown.you ? 1 : 0)))));
}

// Capture comes first, so the title is back before the key or touch does its job.
window.addEventListener("keydown", wakeTitle, { capture: true });
window.addEventListener("pointerdown", wakeTitle, { capture: true });
