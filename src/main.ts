import { canvas, ctx, resize } from "./canvas.ts";
import type { SceneClock } from "./clock.ts";
import { advanceClock, clock, setClock } from "./clock.ts";
import type { Velocity, View } from "./flight.ts";
import { fly, follow } from "./flight.ts";
import { chunkCount, drawGround } from "./ground.ts";
import { clearInput, isHeld } from "./input.ts";
import type { WorldPoint } from "./iso.ts";
import { camera, setCamera } from "./iso.ts";
import { drawProps } from "./props.ts";
import type { Ship } from "./ship.ts";
import { drawShadow, drawShip } from "./ship.ts";
import { drawShipDebug } from "./ship-debug.ts";

const debugShip = new URLSearchParams(location.search).get("debug") === "ship";

const ship: Ship = { x: 0, y: 0, altitude: 28, angle: -Math.PI / 2, bank: 0 };
const velocity: Velocity = { x: 0, y: 0 };
const view: View = { scrollX: 0, scrollY: 0, scrollVelocity: { x: 0, y: 0 }, followX: 0, followY: 0 };

function update(dt: number): void
{
    const dx = Number(isHeld("right")) - Number(isHeld("left"));
    const dy = Number(isHeld("down")) - Number(isHeld("up"));
    fly(ship, velocity, dx, dy, dt);
    follow(view, ship, velocity, dt);
}

function draw(): void
{
    if (debugShip)
    {
        drawShipDebug(ctx, clock.play);
        return;
    }
    drawGround(ctx);
    drawShadow(ctx, ship);
    drawProps(ctx, { depth: ship.x + ship.y, draw: () => { drawShip(ctx, ship, clock.play); } });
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
