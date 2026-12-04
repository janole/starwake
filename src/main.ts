import type { SceneClock } from "./clock.ts";
import { advanceClock, clock, setClock } from "./clock.ts";
import type { Velocity, View } from "./flight.ts";
import { fly, follow } from "./flight.ts";
import { chunkCount, updateGround } from "./ground.ts";
import { clearInput, isHeld } from "./input.ts";
import type { WorldPoint } from "./iso.ts";
import { camera, setCamera } from "./iso.ts";
import type { FrameStats } from "./renderer.ts";
import { canvas, frameStats, render, resize, scene } from "./renderer.ts";
import type { Ship } from "./ship.ts";
import { buildShip, poseShip } from "./ship.ts";

const ship: Ship = { x: 0, y: 0, altitude: 28, angle: -Math.PI / 2, bank: 0 };
const velocity: Velocity = { x: 0, y: 0 };
const view: View = { scrollX: 0, scrollY: 0, scrollVelocity: { x: 0, y: 0 }, followX: 0, followY: 0 };
const model = buildShip();
scene.add(model);

const step = 1 / 60;

// One fixed step of the simulation, steered towards a screen direction (each axis -1, 0 or 1).
function tick(dx: number, dy: number): void
{
    advanceClock(step);
    fly(ship, velocity, dx, dy, step);
    follow(view, ship, velocity, step);
}

// Places the ship at rest with the camera centred on it, as if it had hovered there.
function setShip(pose: Partial<Ship>): void
{
    Object.assign(ship, pose);
    velocity.x = 0;
    velocity.y = 0;
    Object.assign(view, { scrollX: ship.x, scrollY: ship.y, followX: 0, followY: 0 });
    setCamera({ x: ship.x, y: ship.y });
}

function draw(): void
{
    updateGround();
    poseShip(model, ship, clock.play);
    render();
}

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
        tick(Number(isHeld("right")) - Number(isHeld("left")), Number(isHeld("down")) - Number(isHeld("up")));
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

// The one deliberate global: the checks in tools/ pose the clock, camera and ship, steer the ship
// one step at a time and draw single frames. The next step places the camera behind the ship again.
interface StarwakeHandle {
    canvas: HTMLCanvasElement;
    draw(): void;
    readonly clock: Readonly<SceneClock>;
    setClock(time: Partial<SceneClock>): void;
    readonly camera: Readonly<WorldPoint>;
    setCamera(point: Partial<WorldPoint>): void;
    readonly ship: Readonly<Ship>;
    setShip(pose: Partial<Ship>): void;
    step(dx: number, dy: number): void;
    chunkCount(): number;
    frameStats(): FrameStats;
}
declare global
{
    interface Window {
        starwake: StarwakeHandle;
    }
}
window.starwake = { canvas, draw, clock, setClock, camera, setCamera, ship, setShip, step: tick, chunkCount, frameStats };

resize();
draw();
syncLoop();
window.addEventListener("resize", resize);
document.addEventListener("visibilitychange", syncLoop);
