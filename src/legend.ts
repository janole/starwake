import { frameHeight, frameWidth } from "./iso.ts";
import type { Role } from "./palette.ts";
import { color } from "./palette.ts";
import { drawText, glyphHeight, textWidth } from "./pixelfont.ts";

// The controls legend, written like the panel of an arcade cabinet: each key a boxed cap, the
// action after it, groups split by dim dots. It sits on a full-width, semi-transparent dark band,
// on its own canvas scaled up by the stage's factor: snug under the frame when the window has room
// for it, otherwise over the frame's bottom edge; the game never shrinks for it. At a fractional
// factor it is drawn at the next whole multiple and the browser smooths it down the rest, so its
// pixels stay even.
// It shows only on the title and on pause, where a player looks for help; during a run and after a
// death it is hidden but keeps its place, so the frame never moves when it comes and goes.
// Its one motion is the ENTER cap lighting up in step with the HUD's "PRESS ENTER". The page keeps
// the same controls as plain text for screen readers.

type Part = { kind: "key" | "action" | "or" | "dot"; text: string };

const key = (text: string): Part => ({ kind: "key", text });
const action = (text: string): Part => ({ kind: "action", text });
const or: Part = { kind: "or", text: "/" };
const dot: Part = { kind: "dot", text: "·" };

const parts: Part[] = [
    key("ENTER"), action("START"), dot,
    key("←"), key("↑"), key("↓"), key("→"), or, key("W"), key("A"), key("S"), key("D"), action("FLY"), dot,
    key("SPACE"), action("FIRE"), dot,
    key("Z"), action("ROCKETS"), dot,
    key("X"), action("MODE"), dot,
    key("C"), action("STRAFE"), dot,
    key("P"), or, key("ESC"), action("PAUSE"), dot,
    key("F"), action("FULL"),
];

// A cap: a one-pixel rim, a pixel of room, then the label; its height sets the band's.
const capInset = 2;
const capHeight = glyphHeight + 2 * capInset;
// Frame pixels above and below the caps.
const padY = 2;
const height = capHeight + 2 * padY;
const bandAlpha = 0.6;
const textY = padY + capInset;

// The gap in frame pixels between two neighbouring parts.
function gap(left: Part, right: Part): number
{
    if (left.kind === "dot" || right.kind === "dot") {return 7;}
    if (left.kind === "key" && right.kind === "key") {return 2;}
    return 4;
}

function partWidth(part: Part): number
{
    return textWidth(part.text, 1) + (part.kind === "key" ? 2 * capInset : 0);
}

const width = parts.reduce((sum, part, i) => sum + partWidth(part) + (i > 0 ? gap(parts[i - 1] as Part, part) : 0), 0);
const left = Math.round((frameWidth - width) / 2);

const main = document.querySelector("main");
if (!main) {throw new Error("Starwake needs a <main> for its controls legend.");}
const canvas = document.createElement("canvas");
canvas.className = "legend";
canvas.setAttribute("aria-hidden", "true");
main.append(canvas);
const shown = canvas.getContext("2d");
// The legend in frame pixels, copied onto the page's canvas at its whole multiple.
const art = document.createElement("canvas");
art.width = frameWidth;
art.height = height;
const context = art.getContext("2d");
if (!context || !shown) {throw new Error("Starwake needs a 2D canvas for its controls legend.");}
const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");

// A key cap at x: lit, it fills with the key colour and the label goes dark.
function drawCap(target: CanvasRenderingContext2D, label: string, x: number, lit: boolean): void
{
    const w = textWidth(label, 1) + 2 * capInset;
    target.fillStyle = color(lit ? "hudNotice" : "hudKeyRim");
    target.fillRect(x, padY, w, capHeight);
    target.fillStyle = color(lit ? "hudNotice" : "hudOutline");
    target.fillRect(x + 1, padY + 1, w - 2, capHeight - 2);
    drawText(target, label, x + capInset, textY, 1, color(lit ? "hudOutline" : "hudNotice"), !lit);
}

function render(target: CanvasRenderingContext2D, enterLit: boolean): void
{
    target.clearRect(0, 0, frameWidth, height);
    target.globalAlpha = bandAlpha;
    target.fillStyle = color("hudCurtain");
    target.fillRect(0, 0, frameWidth, height);
    target.globalAlpha = 1;
    let x = left;
    parts.forEach((part, i) =>
    {
        if (i > 0) {x += gap(parts[i - 1] as Part, part);}
        if (part.kind === "key") {drawCap(target, part.text, x, enterLit && part.text === "ENTER");}
        else
        {
            const role: Role = part.kind === "action" ? "hudText" : "hudDim";
            drawText(target, part.text, x, textY, 1, color(role));
        }
        x += partWidth(part);
    });
}

let shownLit: boolean | null = null;

/** Shows the legend or hides it, and draws it with the ENTER cap lit or not, redrawing only on a change; reduced motion keeps it unlit. */
export function drawLegend(visible: boolean, enterLit: boolean): void
{
    canvas.classList.toggle("hidden", !visible);
    const lit = enterLit && !reducedMotion.matches;
    if (lit === shownLit || !context) {return;}
    shownLit = lit;
    render(context, lit);
    copy();
}

function copy(): void
{
    if (!shown) {return;}
    shown.imageSmoothingEnabled = false;
    shown.clearRect(0, 0, canvas.width, canvas.height);
    shown.drawImage(art, 0, 0, canvas.width, canvas.height);
}

/** Sizes the legend to the stage's `scale` and puts it under the frame, or over its bottom edge when the window has no room below. */
export function placeLegend(scale: number): void
{
    const multiple = Math.max(1, Math.ceil(scale * devicePixelRatio - 0.01));
    if (canvas.width !== frameWidth * multiple)
    {
        canvas.width = frameWidth * multiple;
        canvas.height = height * multiple;
        copy();
    }
    canvas.style.width = frameWidth * scale + "px";
    canvas.style.height = height * scale + "px";
    canvas.classList.toggle("over", innerHeight < (frameHeight + height) * scale);
}

drawLegend(true, false);
