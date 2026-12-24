import type { HudLine } from "./hud.ts";
import type { Initials } from "./initials.ts";
import { changeInitial, initialsName, moveCursor, rememberedInitials, rememberInitials, typeInitial } from "./initials.ts";
import { isPortrait } from "./iso.ts";
import type { Board, Standing } from "./scores.ts";
import { canSendScore, loadBoard, sendScore } from "./scores.ts";

// The shared board on game over. A run that can go on the board loads it during the lockout; if it
// is there when the lockout ends and the score makes the top 10 or beats the player's best (or the
// player has none yet), the player picks initials, else game over shows the top 10 below it.
// Nothing is sent without confirming; refused initials go back to picking, any other failure is
// tried once more and then left at a quiet line. Closing (leaving game over, another run) counts
// as a new screen, so an answer for an earlier one is ignored.

/** Where the board screen is: off (game over as without it), loading during the lockout, picking initials, sending them, or showing the top 10. */
export type ScoreboardState = "off" | "loading" | "picking" | "sending" | "board";

const places = 10;
// The pick's help, the public notice and the hints are this small; the initials this big. The
// board's rows sit close, so the ten fit the 360-texel frame under game over; in two columns
// (ranks 1–5 and 6–10) they leave room below for the touch menu.
const small = 1;
const big = 4;
const rowSize = 2;
const rowGap = 4;
const headGap = 10;
const caretGap = 6;
const columnGap = "    ";

let state: ScoreboardState = "off";
// Counts screens, so an answer arriving after its screen closed finds a newer number and is ignored.
let screen = 0;
let board: Board | null = null;
let picked: Initials = rememberedInitials();
let refused = false;
let failed = false;

/** Where the board screen is now. */
export function scoreboardState(): ScoreboardState
{
    return state;
}

/** The initials being picked, as one name. */
export function pickedName(): string
{
    return initialsName(picked);
}

/** Opens the board screen at game over: loads the board if the run can go on it, else stays off. */
export function openScoreboard(): void
{
    closeScoreboard();
    if (!canSendScore()) {return;}
    state = "loading";
    const opened = screen;
    void loadBoard().then(loaded =>
    {
        if (opened === screen && state === "loading") {board = loaded;}
    });
}

/** Closes the board screen: game over left or another run started; late answers are ignored. */
export function closeScoreboard(): void
{
    screen++;
    state = "off";
    board = null;
    refused = false;
    failed = false;
}

/** At the end of game over's lockout: picks initials if the score qualifies, else shows the board, or nothing if it isn't there. */
export function settleScoreboard(score: number): void
{
    if (state !== "loading") {return;}
    if (!board) {state = "off";}
    else if (qualifies(board, score))
    {
        picked = rememberedInitials();
        state = "picking";
    }
    else {state = "board";}
}

/** Steps the picked initial under the cursor. */
export function changePicked(delta: number): void
{
    if (state === "picking") {changeInitial(picked, delta);}
}

/** Sets the picked initial under the cursor to a typed letter or digit and moves on. */
export function typePicked(char: string): void
{
    if (state === "picking") {typeInitial(picked, char);}
}

/** Moves the cursor over the picked initials. */
export function movePicked(delta: number): void
{
    if (state === "picking") {moveCursor(picked, delta);}
}

/** Leaves picking without sending: the top 10 below game over. */
export function skipInitials(): void
{
    if (state === "picking") {state = "board";}
}

/** Sends the run under the picked initials, trying once more on a failure that isn't refused initials. */
export function confirmInitials(): void
{
    if (state !== "picking") {return;}
    state = "sending";
    refused = false;
    const opened = screen;
    const name = initialsName(picked);
    void (async () =>
    {
        let result = await sendScore(name);
        if (result.kind === "failed" && opened === screen) {result = await sendScore(name);}
        if (opened !== screen) {return;}
        if (result.kind === "bad_name")
        {
            refused = true;
            state = "picking";
            return;
        }
        if (result.kind === "failed")
        {
            failed = true;
            state = "board";
            return;
        }
        rememberInitials(name);
        const loaded = await loadBoard();
        if (opened !== screen) {return;}
        board = loaded ?? (board && { top: board.top, you: result.you });
        state = "board";
    })();
}

/** Whether Enter belongs to the board screen now (picking or sending) rather than leaving game over. */
export function scoreboardHoldsEnter(): boolean
{
    return state === "picking" || state === "sending";
}

/** The lines the board screen puts under game over's score; a touch screen gets no keyboard help (its menu has the buttons), and in landscape the board in two columns, clear of that menu. */
export function scoreboardLines(touch: boolean): HudLine[]
{
    if (state === "picking") {return pickLines(!touch);}
    if (state === "sending")
    {
        const lines: HudLine[] = [{ text: "SENDING...", size: small, role: "hudDim" }];
        if (!touch) {lines.push({ text: "ESC FOR TITLE", size: small, role: "hudText" });}
        return lines;
    }
    if (state !== "board" || !board) {return [];}
    return boardLines(board, touch && !isPortrait(), failed, "TOP 10");
}

// The top 10 is open, or the score beats the tenth, or the player's own best (or they have none yet).
function qualifies(loaded: Board, score: number): boolean
{
    const tenth = loaded.top[places - 1];
    return !tenth || score > tenth.score || !loaded.you || score > loaded.you.score;
}

// The initials with the one under the cursor lit, between carets that point at it.
function pickLines(keys: boolean): HudLine[]
{
    const last = picked.chars.length - 1;
    const caret = (glyph: string): string => " ".repeat(2 * picked.cursor) + glyph + " ".repeat(2 * (last - picked.cursor));
    const parts = picked.chars.map((char, i) => ({ text: char + (i < last ? " " : ""), role: i === picked.cursor ? "hudNotice" as const : "hudText" as const }));
    const lines: HudLine[] = [
        { text: "ENTER YOUR INITIALS", size: 2, role: "hudNotice" },
        { text: caret("▲"), size: big, role: "hudNotice" },
        { text: picked.chars.join(" "), size: big, role: "hudText", gap: caretGap, parts },
        { text: caret("▼"), size: big, role: "hudNotice", gap: caretGap },
    ];
    if (refused) {lines.push({ text: "THOSE INITIALS AREN'T ALLOWED. PICK OTHERS", size: small, role: "hudTitle" });}
    if (keys) {lines.push({ text: "TYPE OR ↑↓ CHANGE  ←→ MOVE  ENTER SEND  ESC SKIP", size: small, role: "hudText" });}
    lines.push({ text: "INITIALS AND SCORE GO ON A PUBLIC BOARD", size: small, role: "hudDim", gap: 4 });
    return lines;
}

/** The top 10 under a heading, with the player's best lit, their own row under it if it's outside the ten, in two columns (ranks 1–5 and 6–10) if asked; game over's and the title's. */
export function boardLines(shown: Board, columns: boolean, sendFailed: boolean, heading: string): HudLine[]
{
    const own = shown.you;
    const isOwn = (entry: Standing): boolean => own !== null && entry.rank === own.rank && entry.name === own.name && entry.score === own.score;
    const rows = shown.top.slice(0, places);
    const below = own && !rows.some(isOwn) ? own : null;
    const rankWidth = Math.max(2, ...[...rows, ...(below ? [below] : [])].map(entry => String(entry.rank).length));
    const cell = (entry: Standing): { text: string; role: "hudNotice" | "hudText" } => ({ text: String(entry.rank).padStart(rankWidth) + " " + entry.name.padEnd(3).slice(0, 3) + " " + String(entry.score).padStart(6, "0"), role: isOwn(entry) ? "hudNotice" : "hudText" });
    const lines: HudLine[] = [{ text: heading, size: rowSize, role: "hudTitle", gap: headGap }];
    if (rows.length === 0) {lines.push({ text: "NO SCORES YET", size: rowSize, role: "hudDim", gap: headGap });}
    const height = columns ? Math.ceil(places / 2) : places;
    for (let i = 0; i < Math.min(height, rows.length); i++)
    {
        const left = rows[i];
        const right = columns ? rows[i + height] : undefined;
        if (!left) {continue;}
        const first = cell(left);
        // A short second column keeps the first one where a full one would put it.
        const second = columns ? (right ? cell(right) : { text: " ".repeat(first.text.length), role: "hudText" as const }) : null;
        const parts = second ? [{ text: first.text + columnGap, role: first.role }, second] : [first];
        lines.push({ text: parts.map(part => part.text).join(""), size: rowSize, role: first.role, gap: i === 0 ? headGap - 4 : rowGap, parts });
    }
    if (below) {lines.push({ ...cell(below), size: rowSize, gap: 2 * rowGap });}
    if (sendFailed) {lines.push({ text: "SCORE NOT SENT", size: small, role: "hudDim" });}
    return lines;
}
