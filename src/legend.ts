import { frameHeight, frameWidth } from "./iso.ts";
import { color } from "./palette.ts";
import { drawText, glyphHeight, textWidth } from "./pixelfont.ts";

// The controls legend: one line in the HUD's bitmap font on a full-width, semi-transparent dark
// band, on its own canvas scaled up by the stage's whole-pixel factor. It sits snug under the
// frame when the window has room for it, and otherwise over the frame's bottom edge; the game
// never shrinks for it. The page keeps the same controls as plain text for screen readers.

const text = "ENTER START  ·  ←↑↓→ / WASD FLY  ·  SPACE FIRE  ·  C CONTROLS  ·  X PLAY/EXPLORE  ·  P/ESC PAUSE";
// Frame pixels above and below the outlined line.
const padY = 3;
const height = glyphHeight + 2 + 2 * padY;
const bandAlpha = 0.6;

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
context.globalAlpha = bandAlpha;
context.fillStyle = color("hudCurtain");
context.fillRect(0, 0, frameWidth, height);
context.globalAlpha = 1;
drawText(context, text, Math.round((frameWidth - textWidth(text, 1)) / 2), padY + 1, 1, color("hudText"));

/** Sizes the legend to the stage's `scale` and puts it under the frame, or over its bottom edge when the window has no room below. */
export function placeLegend(scale: number): void
{
    canvas.style.width = frameWidth * scale + "px";
    canvas.style.height = height * scale + "px";
    canvas.classList.toggle("over", innerHeight < (frameHeight + height) * scale);
}
