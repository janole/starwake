import { frameHeight, frameWidth } from "./iso.ts";
import { color } from "./palette.ts";
import { drawText, glyphHeight, textWidth } from "./pixelfont.ts";

// The controls legend: one line in the HUD's bitmap font on its own 640-wide canvas, scaled up by
// the stage's whole-pixel factor. It sits in a strip under the frame when the window has room for
// it, and otherwise over the frame's bottom edge on a dark band; the game never shrinks for it.
// The page keeps the same controls as plain text for screen readers.

const text = "ENTER START  ·  ←↑↓→ / WASD FLY  ·  SPACE FIRE  ·  C CONTROLS  ·  X PLAY/EXPLORE  ·  P/ESC PAUSE";
// Frame pixels above and below the outlined line.
const padTop = 4;
const padBottom = 3;
const height = padTop + glyphHeight + 2 + padBottom;
const bandAlpha = 0.86;

const main = document.querySelector("main");
if (!main) {throw new Error("Starwake needs a <main> for its controls legend.");}
const canvas = document.createElement("canvas");
canvas.width = frameWidth;
canvas.height = height;
canvas.className = "legend";
canvas.setAttribute("aria-hidden", "true");
main.append(canvas);
const context = canvas.getContext("2d");
if (!context) {throw new Error("Starwake needs a 2D canvas for its controls legend.");}
const g = context;

let drawnOver: boolean | undefined;

function draw(over: boolean): void
{
    g.clearRect(0, 0, frameWidth, height);
    if (over)
    {
        g.globalAlpha = bandAlpha;
        g.fillStyle = color("hudCurtain");
        g.fillRect(0, 0, frameWidth, height);
        g.globalAlpha = 1;
    }
    drawText(g, text, Math.round((frameWidth - textWidth(text, 1)) / 2), padTop + 1, 1, color("hudText"));
}

/** Sizes the legend to the stage's `scale` and puts it under the frame, or over its bottom edge when the window has no room below. */
export function placeLegend(scale: number): void
{
    const over = innerHeight < (frameHeight + height) * scale;
    canvas.style.width = frameWidth * scale + "px";
    canvas.style.height = height * scale + "px";
    canvas.classList.toggle("over", over);
    if (over !== drawnOver)
    {
        drawnOver = over;
        draw(over);
    }
}
