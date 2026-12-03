import { canvas, ctx, resize } from "./canvas.ts";
import type { SceneClock } from "./clock.ts";
import { advanceClock, clock, setClock } from "./clock.ts";
import { chunkCount, drawGround } from "./ground.ts";
import { clearInput, isHeld } from "./input.ts";
import type { WorldPoint } from "./iso.ts";
import { camera, panCamera, setCamera } from "./iso.ts";
import { drawProps } from "./props.ts";
import type { Ship } from "./ship.ts";
import { drawShadow, drawShip } from "./ship.ts";
import { drawShipDebug } from "./ship-debug.ts";

// Until the ship flies, the arrows pan the camera over the ground, in screen pixels per second.
const panSpeed = 240;
// How fast the ship swings round to face where it is going, in radians per second.
const turnRate = 5;
const debugShip = new URLSearchParams(location.search).get("debug") === "ship";

// Until flight lands, the ship rides the camera, faces the pan direction and banks while it turns.
const ship: Ship = { x: 0, y: 0, altitude: 28, angle: -Math.PI / 2, bank: 0 };

function steer(dx: number, dy: number, dt: number): void
{
    ship.bank = 0;
    if (dx === 0 && dy === 0) {return;}
    // Screen-up is half as far in the world as screen-right, so the facing unsquashes the y axis.
    const target = Math.atan2(dy * 2, dx);
    const turn = Math.atan2(Math.sin(target - ship.angle), Math.cos(target - ship.angle));
    const stepAngle = Math.min(Math.abs(turn), turnRate * dt);
    ship.angle += Math.sign(turn) * stepAngle;
    if (Math.abs(turn) > 0.05) {ship.bank = turn > 0 ? 1 : -1;}
}

function update(dt: number): void
{
    const dx = Number(isHeld("right")) - Number(isHeld("left"));
    const dy = Number(isHeld("down")) - Number(isHeld("up"));
    const scale = dx !== 0 && dy !== 0 ? Math.SQRT1_2 : 1;
    panCamera(dx * scale * panSpeed * dt, dy * scale * panSpeed * dt);
    steer(dx, dy, dt);
}

function draw(): void
{
    if (debugShip)
    {
        drawShipDebug(ctx, clock.play);
        return;
    }
    ship.x = camera.x;
    ship.y = camera.y;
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
