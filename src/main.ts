import { canvas, ctx, resize } from "./canvas.ts";
import type { SceneClock } from "./clock.ts";
import { advanceClock, clock, setClock } from "./clock.ts";
import { chunkCount, drawGround } from "./ground.ts";
import { clearInput, isHeld } from "./input.ts";
import type { WorldPoint } from "./iso.ts";
import { camera, panCamera, setCamera } from "./iso.ts";
import { drawProps } from "./props.ts";

// Until the ship flies, the arrows pan the camera over the ground, in screen pixels per second.
const panSpeed = 240;

function update(dt: number): void
{
    const dx = Number(isHeld("right")) - Number(isHeld("left"));
    const dy = Number(isHeld("down")) - Number(isHeld("up"));
    const scale = dx !== 0 && dy !== 0 ? Math.SQRT1_2 : 1;
    panCamera(dx * scale * panSpeed * dt, dy * scale * panSpeed * dt);
}

function draw(): void
{
    drawGround(ctx);
    drawProps(ctx);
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
        update(step);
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

// The one deliberate global: the checks in tools/ pose the clock and camera and draw single frames.
interface StarwakeHandle {
    canvas: HTMLCanvasElement;
    draw(): void;
    readonly clock: Readonly<SceneClock>;
    setClock(time: Partial<SceneClock>): void;
    readonly camera: Readonly<WorldPoint>;
    setCamera(point: Partial<WorldPoint>): void;
    chunkCount(): number;
}
declare global
{
    interface Window {
        starwake: StarwakeHandle;
    }
}
window.starwake = { canvas, draw, clock, setClock, camera, setCamera, chunkCount };

resize();
draw();
syncLoop();
window.addEventListener("resize", resize);
document.addEventListener("visibilitychange", syncLoop);
