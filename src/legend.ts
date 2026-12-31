import { frameHeight, frameWidth, hudTop, isPortrait, playBottom, viewWidth } from "./iso.ts";
import type { Role } from "./palette.ts";
import { color } from "./palette.ts";
import { drawText, glyphHeight, textWidth } from "./pixelfont.ts";

// The two lines drawn into the HUD on the title and on pause, written like the panel of an arcade
// cabinet: each key a boxed cap, the action after it, groups split by dim dots. Being part of the
// picture, they bend, darken and round off with the CRT glass like the score.
// Each line is two groups on small, semi-transparent dark plates, one flush left and one flush
// right, the same way in from the sides.
// - The bottom line is how to play: the controls, as far above the bottom edge as the score sits
//   below the top. Its one motion is the ENTER cap lighting up in step with the title's
//   "PRESS ENTER".
// - The top line is everything around the game: the field guide and the captain's log on the
//   left, GitHub on the right. On pause the score and the shield pips share its row, so its groups
//   move in past them. With a shared board, the title has its top 10 here too. Its entries are
//   links: hovered, the cap lights up and the label turns gold.
// While a run is watched, a line of its own says whose it is and which keys it takes.
// The page keeps the same controls and links as plain text for screen readers.

/** An entry on the top line. */
export type Link = "guide" | "board" | "log" | "github";

type Part = { kind: "key" | "action" | "or" | "dot" | "mark" | "live"; text: string; link?: Link };

// The words' colours; what plays behind the title is in that of the top 10's ▶.
const roles = { action: "hudText", live: "hudShield", or: "hudDim", dot: "hudDim" } as const;

const key = (text: string, link?: Link): Part => ({ kind: "key", text, link });
const action = (text: string, link?: Link): Part => ({ kind: "action", text, link });
const or: Part = { kind: "or", text: "/" };
const dot: Part = { kind: "dot", text: "·" };

const play: Part[] = [
    key("ENTER"), action("START"), dot,
    key("←"), key("↑"), key("↓"), key("→"), action("FLY"), dot,
    key("SPACE"), action("FIRE"), dot,
    key("Z"), action("ROCKETS"),
];
const strafe: Part[] = [key("C"), action("STRAFE"), dot];
const settings = (strafes: boolean): Part[] => [
    key("X"), action("MODE"), dot,
    ...strafes ? strafe : [],
    key("P"), or, key("ESC"), action("PAUSE"), dot,
    key("F"), action("FULL"),
];
const guide: Part[] = [key("B", "guide"), action("GUIDE", "guide"), dot];
const top10: Part[] = [key("T", "board"), action("TOP 10", "board"), dot];
const log: Part[] = [key("L", "log"), action("CAPTAIN'S LOG", "log")];
const source: Part[] = [key("G", "github"), { kind: "mark", text: "", link: "github" }, action("GITHUB", "github")];

// The GitHub mark, GitHub's own 16-unit outline drawn smoothly at this many frame pixels (two
// more than a cap, so it overhangs a pixel each way, still on its plate), tinted once per role.
const markSize = 13;
const markPath = "M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0016 8c0-4.42-3.58-8-8-8z";
const marks = new Map<Role, HTMLCanvasElement>();

// A cap: a one-pixel rim, a pixel of room, then the label; its height sets the lines'.
const capInset = 2;
const capHeight = glyphHeight + 2 * capInset;
// Frame pixels above and below the caps: the bottom band's, and the top line's plates.
const padY = 2;
const height = capHeight + 2 * padY;
const bandAlpha = 0.6;
// The lines' groups keep this far in from the sides, clear of the glass's rounded corners; on
// pause the top line's keep the wider inset, past the six-digit score and the shield pips.
const sideInset = 24;
const scoreInset = 96;
const plateX = 4;

// The gap in frame pixels between two neighbouring parts.
function gap(left: Part, right: Part): number
{
    if (left.kind === "dot" || left.kind === "live" || right.kind === "dot") {return 7;}
    if (left.kind === "key" && right.kind === "key") {return 2;}
    return 4;
}

function partWidth(part: Part): number
{
    if (part.kind === "mark") {return markSize;}
    return textWidth(part.text, 1) + (part.kind === "key" ? 2 * capInset : 0);
}

function lineWidth(parts: readonly Part[]): number
{
    return parts.reduce((sum, part, i) => sum + partWidth(part) + (i > 0 ? gap(parts[i - 1] as Part, part) : 0), 0);
}

/** Where the top line's entries sit, in frame pixels, for the pointer. */
interface Spot { link: Link; x: number; y: number; w: number; h: number }

// A line's two groups, flush left and flush right `inset` in from the sides.
function split(left: readonly Part[], right: readonly Part[], inset: number): { parts: readonly Part[]; x: number }[]
{
    return [
        { parts: left, x: inset },
        { parts: right, x: frameWidth - inset - lineWidth(right) },
    ];
}

const topGroups = ({ scoreRow, board }: TopLine) => split([...guide, ...board ? top10 : [], ...log], source, scoreRow ? scoreInset : sideInset);

const topY = (): number => hudTop + 1;
const bottomY = (): number => frameHeight - hudTop - height;

// A key cap with its top-left at (x, y): lit, it fills with the key colour and the label goes dark.
function drawCap(target: CanvasRenderingContext2D, label: string, x: number, y: number, lit: boolean): void
{
    const w = textWidth(label, 1) + 2 * capInset;
    target.fillStyle = color(lit ? "hudNotice" : "hudKeyRim");
    target.fillRect(x, y, w, capHeight);
    target.fillStyle = color(lit ? "hudNotice" : "hudOutline");
    target.fillRect(x + 1, y + 1, w - 2, capHeight - 2);
    drawText(target, label, x + capInset, y + capInset, 1, color(lit ? "hudOutline" : "hudNotice"), !lit);
}

function drawMark(target: CanvasRenderingContext2D, x: number, y: number, role: Role): void
{
    let art = marks.get(role);
    if (!art)
    {
        art = document.createElement("canvas");
        art.width = art.height = markSize;
        const context = art.getContext("2d");
        if (!context) {throw new Error("Starwake needs a 2D canvas for its GitHub mark.");}
        context.scale(markSize / 16, markSize / 16);
        context.fillStyle = color(role);
        context.fill(new Path2D(markPath));
        marks.set(role, art);
    }
    target.drawImage(art, x, y - (markSize - capHeight) / 2);
}

// One run of parts from x with its caps' tops at y; `lit` says which entries light up.
function drawParts(target: CanvasRenderingContext2D, parts: readonly Part[], x: number, y: number, lit: (part: Part) => boolean): void
{
    parts.forEach((part, i) =>
    {
        if (i > 0) {x += gap(parts[i - 1] as Part, part);}
        const on = lit(part);
        if (part.kind === "key") {drawCap(target, part.text, x, y, on);}
        else if (part.kind === "mark") {drawMark(target, x, y, on ? "hudNotice" : "hudText");}
        else
        {
            const role: Role = on ? "hudNotice" : roles[part.kind];
            drawText(target, part.text, x, y + capInset, 1, color(role));
        }
        x += partWidth(part);
    });
}

// A line's groups, each on its plate, with its caps' tops at y.
function drawGroups(target: CanvasRenderingContext2D, groups: readonly { parts: readonly Part[]; x: number }[], y: number, lit: (part: Part) => boolean): void
{
    for (const { parts, x } of groups)
    {
        target.globalAlpha = bandAlpha;
        target.fillStyle = color("hudCurtain");
        target.fillRect(x - plateX, y - padY, lineWidth(parts) + 2 * plateX, height);
        target.globalAlpha = 1;
        drawParts(target, parts, x, y, lit);
    }
}

/** What the top line makes room for: the score and pips in its row (on pause), and the top 10's entry (on the title, with a board). */
export interface TopLine { scoreRow: boolean; board: boolean }

/** What the two lines show: the hovered link, whether the ENTER cap is lit, whether C does anything, and the top line's layout. */
export interface CrtLines extends TopLine { hover: Link | null; enterLit: boolean; strafe: boolean }

/** While a run is watched: whose it is, how far it is, how fast it plays, and whether P resumes it or it is over. */
export interface WatchBar { who: string; time: string; speed: string; paused: boolean; over: boolean }

/** Draws whose run is watched and the keys for it: along the bottom in landscape, under the flight area in portrait; null draws nothing. */
export function drawWatchBar(target: CanvasRenderingContext2D, bar: WatchBar | null): void
{
    if (!bar) {return;}
    const time = [action(bar.time), dot, action(bar.speed)];
    const leave = [key("ESC"), action("TOP 10")];
    const keys = bar.over ? leave : [key("P"), action(bar.paused ? "RESUME" : "PAUSE"), dot, key("←"), key("→"), action("SPEED"), dot, ...leave];
    const none = (): boolean => false;
    if (!isPortrait())
    {
        drawGroups(target, split([action(bar.who), dot, ...time], keys, sideInset), bottomY() + padY, none);
        return;
    }
    const centred = (parts: readonly Part[]): { parts: readonly Part[]; x: number }[] => [{ parts, x: Math.round((frameWidth - lineWidth(parts)) / 2) }];
    const y = Math.round(playBottom * frameWidth / viewWidth) + 2 * height;
    // A portrait picture is small on a wide screen, so the name stands large on its own.
    drawText(target, bar.who, Math.round((frameWidth - textWidth(bar.who, 2)) / 2), y - height - padY, 2, color("hudText"));
    drawGroups(target, centred(time), y, none);
    drawGroups(target, centred(keys), y + height + padY, none);
}

/** Draws both lines onto the HUD: the links with the hovered one lit, and the controls with the ENTER cap lit or not; null draws neither. */
export function drawCrtLines(target: CanvasRenderingContext2D, lines: CrtLines | null): void
{
    if (!lines) {return;}
    const { hover, enterLit } = lines;
    drawGroups(target, topGroups(lines), topY(), part => part.link !== undefined && part.link === hover);
    drawGroups(target, split(play, settings(lines.strafe), sideInset), bottomY() + padY, part => enterLit && part.text === "ENTER");
}

/** Whose run plays behind the title, and whether it says so at the top, clear of the touch menu, or over the controls line. */
export interface Credit { who: string; top: boolean }

/** Draws whose run plays behind the title; null draws nothing. */
export function drawCredit(target: CanvasRenderingContext2D, credit: Credit | null): void
{
    if (!credit) {return;}
    const parts = [{ kind: "live", text: "REPLAY" }, action(credit.who)] as const;
    const x = Math.round((frameWidth - lineWidth(parts)) / 2);
    drawGroups(target, [{ parts, x }], credit.top ? topY() : bottomY() + padY - height - 10, () => false);
}

function spots(line: TopLine): Spot[]
{
    const found: Spot[] = [];
    for (const { parts, x: start } of topGroups(line))
    {
        let x = start;
        parts.forEach((part, i) =>
        {
            if (i > 0) {x += gap(parts[i - 1] as Part, part);}
            const last = found.at(-1);
            const w = partWidth(part);
            if (part.link && last?.link === part.link) {last.w = x + w - last.x;}
            else if (part.link) {found.push({ link: part.link, x, y: topY(), w, h: capHeight });}
            x += w;
        });
    }
    return found;
}

/** The top line's entry at a frame point, with a few pixels to spare round each, or null. */
export function linkAt(x: number, y: number, line: TopLine): Link | null
{
    const spare = 3;
    const spot = spots(line).find(s => x >= s.x - spare && x < s.x + s.w + spare && y >= s.y - spare && y < s.y + s.h + spare);
    return spot?.link ?? null;
}
