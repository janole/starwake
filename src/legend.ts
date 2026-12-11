import { frameHeight, frameWidth } from "./iso.ts";
import { color } from "./palette.ts";
import { drawText, glyphHeight, textWidth } from "./pixelfont.ts";

// The controls legend: one line in the HUD's bitmap font on a semi-transparent dark band over the
// bottom edge of the frame. It has its own small canvas in the stage, drawn once, which the stage
// scales up by the same whole-pixel factor as the HUD. The page keeps the same controls as plain
// text for screen readers.

const text = "ENTER START  ·  ←↑↓→ / WASD FLY  ·  SPACE FIRE  ·  C CONTROLS  ·  X PLAY/EXPLORE  ·  P/ESC PAUSE";
// The band reaches this many frame pixels past the outlined text on each side.
const padX = 6;
const padY = 3;
const height = glyphHeight + 2 + 2 * padY;
// The band's bottom edge sits this many frame pixels above the frame's.
const lift = 4;
const bandAlpha = 0.6;

const stage = document.querySelector(".stage");
if (!stage) {throw new Error("Starwake needs a stage for its controls legend.");}
const canvas = document.createElement("canvas");
canvas.width = frameWidth;
canvas.height = height;
canvas.className = "legend";
canvas.setAttribute("aria-hidden", "true");
// Placed in frame pixels as a share of the stage, so it scales with the frame by whole pixels.
canvas.style.top = (frameHeight - lift - height) / frameHeight * 100 + "%";
canvas.style.height = height / frameHeight * 100 + "%";
stage.append(canvas);
const context = canvas.getContext("2d");
if (!context) {throw new Error("Starwake needs a 2D canvas for its controls legend.");}

const width = textWidth(text, 1) + 2 + 2 * padX;
const x = Math.round((frameWidth - width) / 2);
context.globalAlpha = bandAlpha;
context.fillStyle = color("hudCurtain");
context.fillRect(x, 0, width, height);
context.globalAlpha = 1;
drawText(context, text, x + padX + 1, padY + 1, 1, color("hudText"));
