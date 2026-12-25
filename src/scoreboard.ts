import type { HudLine, HudPart } from "./hud.ts";
import { isPortrait } from "./iso.ts";
import type { NameEntry } from "./name.ts";
import { changeLetter, cleanName, deleteLetter, markedPlace, moveCursor, nameLength, rememberedName, rememberName, typeLetter } from "./name.ts";
import { glyphHeight } from "./pixelfont.ts";
import type { Board, Standing } from "./scores.ts";
import { canSendScore, loadBoard, sendScore } from "./scores.ts";

// The shared board on game over. A run that can go on the board loads it during the lockout; if it
// is there when the lockout ends and the score makes the top 10 or beats the player's best (or the
// player has none yet), the player enters a name, else game over shows the top 10 below it.
// Nothing is sent without confirming; a refused name goes back to picking, any other failure is
// tried once more and then left at a quiet line. Closing (leaving game over, another run) counts
// as a new screen, so an answer for an earlier one is ignored.

/** Where the board screen is: off (game over as without it), loading during the lockout, picking a name, sending it, or showing the top 10. */
export type ScoreboardState = "off" | "loading" | "picking" | "sending" | "board";

const places = 10;
// The pick's help, the public notice and the hints are this small; the name this big. The
// board's rows sit close, so the ten fit the 360-texel frame under game over; in two columns
// (ranks 1–5 and 6–10) they leave room below for the touch menu.
const small = 1;
const big = 4;
const rowSize = 2;
const rowGap = 4;
const headGap = 10;
const caretGap = 6;
const columnGap = "    ";
const watchMark = "▶ ";
/** Said wherever a name is entered, before it is sent. */
export const publicNotice = "NAME AND SCORE GO PUBLIC. OTHERS CAN WATCH THIS RUN";

let state: ScoreboardState = "off";
// Counts screens, so an answer arriving after its screen closed finds a newer number and is ignored.
let screen = 0;
let board: Board | null = null;
let picked: NameEntry = rememberedName();
let refused = false;
let failed = false;

/** Where the board screen is now. */
export function scoreboardState(): ScoreboardState
{
    return state;
}

/** The name being picked. */
export function pickedName(): string
{
    return picked.text;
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

/** At the end of game over's lockout: picks a name if the score qualifies, else shows the board, or nothing if it isn't there. */
export function settleScoreboard(score: number): void
{
    if (state !== "loading") {return;}
    if (!board) {state = "off";}
    else if (qualifies(board, score))
    {
        picked = rememberedName();
        state = "picking";
    }
    else {state = "board";}
}

/** Steps the character at the cursor of the picked name. */
export function changePicked(delta: number): void
{
    if (state === "picking") {changeLetter(picked, delta);}
}

/** Puts a typed letter or digit at the cursor of the picked name and moves on. */
export function typePicked(char: string): void
{
    if (state === "picking") {typeLetter(picked, char);}
}

/** Deletes the character before the cursor of the picked name. */
export function deletePicked(): void
{
    if (state === "picking") {deleteLetter(picked);}
}

/** Takes the whole picked name from a text field, dropping what a name can't have. */
export function fillPicked(text: string): void
{
    if (state !== "picking") {return;}
    const name = cleanName(text);
    picked = { text: name, cursor: name.length };
}

/** Moves the cursor over the picked name. */
export function movePicked(delta: number): void
{
    if (state === "picking") {moveCursor(picked, delta);}
}

/** Leaves picking without sending: the top 10 below game over. */
export function skipName(): void
{
    if (state === "picking") {state = "board";}
}

/** Sends the run under the picked name (nothing with an empty one), trying once more on a failure that isn't a refused name. */
export function confirmName(): void
{
    if (state !== "picking" || !picked.text) {return;}
    state = "sending";
    refused = false;
    const opened = screen;
    const name = picked.text;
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
        rememberName(name);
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
    return boardLines(board, { columns: touch && !isPortrait(), failed, heading: "TOP 10" });
}

// The top 10 is open, or the score beats the tenth, or the player's own best (or they have none yet).
function qualifies(loaded: Board, score: number): boolean
{
    const tenth = loaded.top[places - 1];
    return !tenth || score > tenth.score || !loaded.you || score > loaded.you.score;
}

// The name on its nine places, empty ones as dashes, with the one at the cursor lit between carets
// that point at it. On a touch screen a tap on it opens the phone's keyboard (see touch.ts).
function pickLines(keys: boolean): HudLine[]
{
    const place = markedPlace(picked);
    const caret = (glyph: string): string => " ".repeat(place) + glyph + " ".repeat(nameLength - 1 - place);
    const shown = picked.text.padEnd(nameLength, "_");
    const parts = Array.from(shown, (char, i) => ({ text: char, role: i === place ? "hudNotice" as const : i < picked.text.length ? "hudText" as const : "hudDim" as const }));
    const lines: HudLine[] = [
        refused ? { text: "NOT ALLOWED. TRY ANOTHER", size: 2, role: "hudTitle" } : { text: keys ? "ENTER YOUR NAME" : "TAP TO TYPE YOUR NAME", size: 2, role: "hudNotice" },
        { text: caret("▲"), size: big, role: "hudNotice", field: true },
        { text: shown, size: big, role: "hudText", gap: caretGap, parts, field: true },
        { text: caret("▼"), size: big, role: "hudNotice", gap: caretGap, field: true },
    ];
    if (keys) {lines.push({ text: "TYPE OR ↑↓ CHANGE  ←→ MOVE" + (picked.text ? "  ENTER SEND" : "") + "  ESC SKIP", size: small, role: "hudText" });}
    lines.push({ text: publicNotice, size: small, role: "hudDim", gap: 4 });
    return lines;
}

/** How the top 10 is laid out. */
export interface BoardLayout {
    heading: string;
    /** In two columns, ranks 1–5 and 6–10. */
    columns: boolean;
    /** Says that the score wasn't sent. */
    failed?: boolean;
    /** Frame pixels from row to row, if not close together. */
    pitch?: number;
    /** Marks the runs that can be watched, which a tap picks, with the chosen one's row lit. */
    watch?: { can: (entry: Standing) => boolean; chosen: Standing | null };
}

/** The top 10 under a heading, with the player's best lit and their own row under it if it's outside the ten; game over's and the title's. */
export function boardLines(shown: Board, layout: BoardLayout): HudLine[]
{
    const { columns, watch, pitch = glyphHeight * rowSize + rowGap } = layout;
    const between = pitch - glyphHeight * rowSize;
    const own = shown.you;
    const isOwn = (entry: Standing): boolean => own !== null && entry.rank === own.rank && entry.name === own.name && entry.score === own.score;
    const rows = shown.top.slice(0, places);
    const below = own && !rows.some(isOwn) ? own : null;
    const listed = below ? [...rows, below] : rows;
    const rankWidth = Math.max(2, ...listed.map(entry => String(entry.rank).length));
    const nameWidth = Math.min(nameLength, Math.max(3, ...listed.map(entry => entry.name.length)));
    const scoreWidth = Math.max(6, ...listed.map(entry => String(entry.score).length));
    const cell = (entry: Standing): HudPart[] =>
    {
        const row: HudPart = { text: String(entry.rank).padStart(rankWidth) + " " + entry.name.slice(0, nameLength).padEnd(nameWidth) + " " + String(entry.score).padStart(scoreWidth, "0"), role: isOwn(entry) ? "hudNotice" : "hudText" };
        if (!watch) {return [row];}
        if (!watch.can(entry)) {return [{ text: " ".repeat(watchMark.length), role: "hudText" }, row];}
        const pick = { lit: watch.chosen === entry, tap: entry.recording?.id };
        return [{ text: watchMark, role: "hudShield", ...pick }, { ...row, ...pick }];
    };
    const lines: HudLine[] = [{ text: layout.heading, size: rowSize, role: "hudTitle", gap: headGap }];
    if (rows.length === 0) {lines.push({ text: "NO SCORES YET", size: rowSize, role: "hudDim", gap: headGap });}
    const height = columns ? Math.ceil(places / 2) : places;
    for (let i = 0; i < Math.min(height, rows.length); i++)
    {
        const left = rows[i];
        const right = columns ? rows[i + height] : undefined;
        if (!left) {continue;}
        const first = cell(left);
        // A short second column keeps the first one where a full one would put it.
        const blank: HudPart = { text: columnGap + " ".repeat(first.reduce((sum, part) => sum + part.text.length, 0)), role: "hudText" };
        const parts = right ? [...first, { text: columnGap, role: "hudText" as const }, ...cell(right)] : columns ? [...first, blank] : first;
        lines.push({ ...asLine(parts), gap: i === 0 ? headGap - 4 + Math.round((between - rowGap) / 2) : between, pad: between / 2 });
    }
    if (below) {lines.push({ ...asLine(cell(below)), gap: Math.max(between, 2 * rowGap) });}
    if (layout.failed) {lines.push({ text: "SCORE NOT SENT", size: small, role: "hudDim" });}
    return lines;
}

function asLine(parts: HudPart[]): HudLine
{
    return { text: parts.map(part => part.text).join(""), size: rowSize, role: "hudText", parts };
}
