import { canvas, ctx, resize } from "./canvas.ts";
import type { SceneClock } from "./clock.ts";
import { advanceClock, clock, setClock } from "./clock.ts";
import { clearInput } from "./input.ts";
import { color } from "./palette.ts";

// Placeholder scene: a night sky and a static isometric plate prove the canvas, palette and loop.
// The flight proof-of-concept replaces it.
const tileWidth = 32;
const tileHeight = 16;
const plate = 8;

function drawSky(): void
{
    const gradient = ctx.createLinearGradient(0, 0, 0, canvas.height);
    gradient.addColorStop(0, color("skyTop"));
    gradient.addColorStop(0.7, color("skyLow"));
    gradient.addColorStop(1, color("horizonGlow"));
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = color("star");
    for (let i = 0; i < 60; i++)
    {
        const hash = Math.imul(i + 1, 2654435761) >>> 0;
        const x = hash % canvas.width;
        const y = (hash >>> 12) % (canvas.height / 2);
        if (Math.sin(clock.play * 2 + i) > -0.6) {ctx.fillRect(x, y, 1, 1);}
    }
}

function drawPlate(): void
{
    const originX = canvas.width / 2;
    const originY = canvas.height / 2 - (plate * tileHeight) / 2;
    for (let row = 0; row < plate; row++)
    {
        for (let column = 0; column < plate; column++)
        {
            const x = originX + ((column - row) * tileWidth) / 2;
            const y = originY + ((column + row) * tileHeight) / 2;
            ctx.fillStyle = color((row + column) % 2 === 0 ? "groundLit" : "groundShadow");
            ctx.beginPath();
            ctx.moveTo(x, y);
            ctx.lineTo(x + tileWidth / 2, y + tileHeight / 2);
            ctx.lineTo(x, y + tileHeight);
            ctx.lineTo(x - tileWidth / 2, y + tileHeight / 2);
            ctx.closePath();
            ctx.fill();
        }
    }
}

function draw(): void
{
    drawSky();
    drawPlate();
}

const step = 1 / 60;
let previous: number | null = null;
let accumulator = 0;
let frameId = 0;

function frame(now: number): void
{
    if (previous !== null)
    {
        accumulator += Math.min((now - previous) / 1000, 0.1);
    }
    previous = now;
    while (accumulator >= step)
    {
        advanceClock(step);
        accumulator -= step;
    }
    draw();
    frameId = requestAnimationFrame(frame);
}

function syncLoop(): void
{
    clearInput();
    cancelAnimationFrame(frameId);
    previous = null;
    accumulator = 0;
    if (!document.hidden) {frameId = requestAnimationFrame(frame);}
}

// The one deliberate global: the checks in tools/ pose the clock and draw single frames through it.
interface StarwakeHandle {
    canvas: HTMLCanvasElement;
    draw(): void;
    readonly clock: Readonly<SceneClock>;
    setClock(time: Partial<SceneClock>): void;
}
declare global
{
    interface Window {
        starwake: StarwakeHandle;
    }
}
window.starwake = { canvas, draw, clock, setClock };

resize();
draw();
syncLoop();
window.addEventListener("resize", resize);
document.addEventListener("visibilitychange", syncLoop);
