import { frameHeight, frameWidth, hudTop } from "./iso.ts";
import type { Role } from "./palette.ts";
import { color } from "./palette.ts";
import { drawText, glyphHeight, textWidth } from "./pixelfont.ts";

// The two lines drawn into the HUD on the title and on pause, written like the panel of an arcade
// cabinet: each key a boxed cap, the action after it, groups split by dim dots. Being part of the
// picture, they bend, darken and round off with the CRT glass like the score.
// - The bottom line is how to play: the controls on a full-width, semi-transparent dark band, as
//   far above the bottom edge as the score sits below the top. Its one motion is the ENTER cap
//   lighting up in step with the title's "PRESS ENTER".
// - The top line is everything around the game: the field guide and the captain's log on the
//   left, GitHub on the right, each on a small dark plate, clear of the score and the shield pips
//   that share its row on pause. Its entries are links too: hovered, the cap lights up and the
//   label turns gold.
// The page keeps the same controls and links as plain text for screen readers.

/** An entry on the top line. */
export type Link = "guide" | "log" | "github";

type Part = { kind: "key" | "action" | "or" | "dot" | "mark"; text: string; link?: Link };

const key = (text: string, link?: Link): Part => ({ kind: "key", text, link });
const action = (text: string, link?: Link): Part => ({ kind: "action", text, link });
const or: Part = { kind: "or", text: "/" };
const dot: Part = { kind: "dot", text: "·" };

const controls: Part[] = [
    key("ENTER"), action("START"), dot,
    key("←"), key("↑"), key("↓"), key("→"), action("FLY"), dot,
    key("SPACE"), action("FIRE"), dot,
    key("Z"), action("ROCKETS"), dot,
    key("X"), action("MODE"), dot,
    key("C"), action("STRAFE"), dot,
    key("P"), or, key("ESC"), action("PAUSE"), dot,
    key("F"), action("FULL"),
];
const around: Part[] = [key("B", "guide"), action("GUIDE", "guide"), dot, key("L", "log"), action("LOG", "log")];
const source: Part[] = [key("G", "github"), { kind: "mark", text: "", link: "github" }, action("GITHUB", "github")];

// The GitHub mark: a disc with the cat cut out of it.
const mark = [
    "...#####...",
    ".#########.",
    ".##.###.##.",
    "##.......##",
    "#.........#",
    "#.........#",
    "#.........#",
    "##.......##",
    ".#.#...###.",
    ".##....###.",
    "...#...#...",
];

// A cap: a one-pixel rim, a pixel of room, then the label; its height sets the lines'.
const capInset = 2;
const capHeight = glyphHeight + 2 * capInset;
// Frame pixels above and below the caps: the bottom band's, and the top line's plates.
const padY = 2;
const height = capHeight + 2 * padY;
const bandAlpha = 0.6;
// The top line's groups keep this far in from the sides: past the six-digit score on the left and
// the shield pips on the right.
const sideInset = 96;
const plateX = 4;

// The gap in frame pixels between two neighbouring parts.
function gap(left: Part, right: Part): number
{
    if (left.kind === "dot" || right.kind === "dot") {return 7;}
    if (left.kind === "key" && right.kind === "key") {return 2;}
    return 4;
}

function partWidth(part: Part): number
{
    if (part.kind === "mark") {return mark[0]?.length ?? 0;}
    return textWidth(part.text, 1) + (part.kind === "key" ? 2 * capInset : 0);
}

function lineWidth(parts: readonly Part[]): number
{
    return parts.reduce((sum, part, i) => sum + partWidth(part) + (i > 0 ? gap(parts[i - 1] as Part, part) : 0), 0);
}

/** Where the top line's entries sit, in frame pixels, for the pointer. */
interface Spot { link: Link; x: number; y: number; w: number; h: number }

// The top line's two groups, left and right; the bottom line is centred.
function topGroups(): { parts: readonly Part[]; x: number }[]
{
    return [
        { parts: around, x: sideInset },
        { parts: source, x: frameWidth - sideInset - lineWidth(source) },
    ];
}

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
    target.fillStyle = color(role);
    mark.forEach((row, j) =>
    {
        for (let i = 0; i < row.length; i++)
        {
            if (row.charAt(i) === "#") {target.fillRect(x + i, y + j, 1, 1);}
        }
    });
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
            const role: Role = part.kind === "action" ? on ? "hudNotice" : "hudText" : "hudDim";
            drawText(target, part.text, x, y + capInset, 1, color(role));
        }
        x += partWidth(part);
    });
}

// The bottom line, the controls, its ENTER cap lit or not.
function drawLegend(target: CanvasRenderingContext2D, enterLit: boolean): void
{
    const y = bottomY();
    target.globalAlpha = bandAlpha;
    target.fillStyle = color("hudCurtain");
    target.fillRect(0, y, frameWidth, height);
    target.globalAlpha = 1;
    const x = Math.round((frameWidth - lineWidth(controls)) / 2);
    drawParts(target, controls, x, y + padY, part => enterLit && part.text === "ENTER");
}

// The top line, the guide, log and GitHub links, the hovered one lit.
function drawLinks(target: CanvasRenderingContext2D, hover: Link | null): void
{
    const y = topY();
    for (const { parts, x } of topGroups())
    {
        target.globalAlpha = bandAlpha;
        target.fillStyle = color("hudCurtain");
        target.fillRect(x - plateX, y - padY, lineWidth(parts) + 2 * plateX, height);
        target.globalAlpha = 1;
        drawParts(target, parts, x, y, part => part.link !== undefined && part.link === hover);
    }
}

/** Draws both lines onto the HUD: the links with the hovered one lit, and the controls with the ENTER cap lit or not; null draws neither. */
export function drawCrtLines(target: CanvasRenderingContext2D, lines: { hover: Link | null; enterLit: boolean } | null): void
{
    if (!lines) {return;}
    drawLinks(target, lines.hover);
    drawLegend(target, lines.enterLit);
}

function spots(): Spot[]
{
    const found: Spot[] = [];
    for (const { parts, x: start } of topGroups())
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
export function linkAt(x: number, y: number): Link | null
{
    const spare = 3;
    const spot = spots().find(s => x >= s.x - spare && x < s.x + s.w + spare && y >= s.y - spare && y < s.y + s.h + spare);
    return spot?.link ?? null;
}
