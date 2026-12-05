import type { SceneClock } from "./clock.ts";
import { advanceClock, clock, setClock } from "./clock.ts";
import type { EnemyKind, EnemyPose } from "./enemies.ts";
import { drawEnemies, enemyCount, enemyMeshes, setSpawning, spawnEnemy, strike, updateEnemies } from "./enemies.ts";
import { debrisCount, drawExplosions, explode, explosionCount, explosionMeshes, particleCount, sparks, updateExplosions } from "./explosions.ts";
import type { Velocity, View } from "./flight.ts";
import { fly, follow } from "./flight.ts";
import { addKill, kills, score } from "./game.ts";
import { chunkCount, updateGround } from "./ground.ts";
import { clearInput, isHeld } from "./input.ts";
import type { WorldPoint } from "./iso.ts";
import { camera, setCamera, shake } from "./iso.ts";
import type { FrameStats } from "./renderer.ts";
import { canvas, frameStats, render, resize, scene } from "./renderer.ts";
import type { Ship } from "./ship.ts";
import { buildShip, heatWings, poseShip } from "./ship.ts";
import { drawShots, gunHeat, shotCount, shotMeshes, strikeBolts, updateShots } from "./shots.ts";

const ship: Ship = { x: 0, y: 0, altitude: 28, angle: -Math.PI / 2, bank: 0, bankRate: 0 };
const velocity: Velocity = { x: 0, y: 0 };
const view: View = { scrollX: 0, scrollY: 0, scrollVelocity: { x: 0, y: 0 }, followX: 0, followY: 0 };
const model = buildShip();
scene.add(model, ...shotMeshes, ...enemyMeshes, ...explosionMeshes);

const step = 1 / 60;
// The checks can't hold keys during a step, so they fire through this.
let firingHook = false;
// A kill freezes the simulation for a few steps (hit-stop) and shakes the view by a few texels.
const killFreeze = 3;
const killShake = 3;
let frozen = 0;

// Where the ship and camera were before the last step; frames between steps blend from here.
const before = { x: 0, y: 0, angle: 0, bank: 0, cameraX: 0, cameraY: 0 };

function remember(): void
{
    Object.assign(before, { x: ship.x, y: ship.y, angle: ship.angle, bank: ship.bank, cameraX: camera.x, cameraY: camera.y });
}

// One fixed step of the simulation, steered towards a screen direction (each axis -1, 0 or 1).
function tick(dx: number, dy: number): void
{
    if (frozen > 0)
    {
        frozen--;
        return;
    }
    remember();
    advanceClock(step);
    fly(ship, velocity, dx, dy, step);
    follow(view, ship, velocity, step);
    updateShots(ship, velocity, isHeld("fire") || firingHook, step);
    updateEnemies(ship, velocity, step);
    updateExplosions(step);
    strikeBolts(hit);
}

// A bolt's path this step against the enemies: a hit sparks, a kill explodes, scores, freezes and shakes.
function hit(x0: number, y0: number, x1: number, y1: number): boolean
{
    const struck = strike(x0, y0, x1, y1);
    if (!struck) {return false;}
    if (!struck.killed)
    {
        sparks(struck.x, struck.y, struck.z, x1 - x0, y1 - y0);
        return true;
    }
    explode(struck.x, struck.y, struck.z, struck.colours);
    addKill(struck.points);
    frozen = Math.max(frozen, killFreeze);
    shake(killShake);
    return true;
}

// Places the ship at rest with the camera centred on it, as if it had hovered there.
function setShip(pose: Partial<Ship>): void
{
    Object.assign(ship, { bankRate: 0 }, pose);
    velocity.x = 0;
    velocity.y = 0;
    Object.assign(view, { scrollX: ship.x, scrollY: ship.y, followX: 0, followY: 0 });
    setCamera({ x: ship.x, y: ship.y });
    remember();
}

// Draws the scene `blend` of the way from the previous step to the current one, so a display
// faster than the 60 Hz steps still sees motion every frame. The checks draw the current step.
function draw(blend = 1): void
{
    const mix = (from: number, to: number): number => from + (to - from) * blend;
    const turn = Math.atan2(Math.sin(ship.angle - before.angle), Math.cos(ship.angle - before.angle));
    const { x, y } = camera;
    setCamera({ x: mix(before.cameraX, x), y: mix(before.cameraY, y) });
    updateGround();
    const posed = { ...ship, x: mix(before.x, ship.x), y: mix(before.y, ship.y), angle: before.angle + turn * blend, bank: mix(before.bank, ship.bank) };
    const time = clock.play - step * (1 - blend);
    poseShip(model, posed, time);
    heatWings(gunHeat());
    drawShots(posed, blend, time);
    drawEnemies(blend, time);
    drawExplosions(blend);
    render();
    setCamera({ x, y });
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
    // A frozen step shows where the last one ended, without blending back.
    draw(frozen > 0 ? 1 : accumulator / step);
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
    /** Draws the current step. */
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
    /** Holds the fire button down or lets it go. */
    setFiring(on: boolean): void;
    shotCount(): number;
    /** Puts an enemy of a kind at a pose. */
    spawnEnemy(kind: EnemyKind, pose: EnemyPose): void;
    enemyCount(): number;
    /** Turns the timed enemy spawner on or off. */
    setSpawning(on: boolean): void;
    /** Explosions still showing, fire and spark particles alive, and debris chunks alive. */
    explosionCount(): number;
    particleCount(): number;
    debrisCount(): number;
    /** Points and kills this run. */
    score(): number;
    kills(): number;
}
declare global
{
    interface Window {
        starwake: StarwakeHandle;
    }
}
window.starwake = { canvas, draw: () => { draw(); }, clock, setClock, camera, setCamera, ship, setShip, step: tick, chunkCount, frameStats, setFiring: (on: boolean) => { firingHook = on; }, shotCount, spawnEnemy, enemyCount, setSpawning, explosionCount, particleCount, debrisCount, score, kills };

resize();
draw();
syncLoop();
window.addEventListener("resize", resize);
document.addEventListener("visibilitychange", syncLoop);
