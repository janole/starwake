import { airTargets } from "./enemies.ts";
import { screenOffset } from "./enemy-parts.ts";
import { hypot } from "./exact.ts";
import { atan2 } from "./exact.ts";
import { currentPhase, deaths, kills, setInvulnerable } from "./game.ts";
import { camera, worldToScreen } from "./iso.ts";
import { setGameMode } from "./mode.ts";
import type { FrameStats } from "./renderer.ts";
import { canvas, finishFrame, frameStats, gpuState } from "./renderer.ts";
import { setAutoScroll } from "./scroll.ts";
import type { Ship } from "./ship.ts";
import { shotCount } from "./shots.ts";
import { allBosses, bossBar, bossTime } from "./stage.ts";
import { setStrafe } from "./strafe.ts";

// The page's short check of itself, on the real GPU, where the checks in tools/ only see software
// WebGL: `starwake.selfCheck.start()` from the title, then ask `status()` until `state` is no longer
// "running". It draws the title, flies and fights a stretch and the boss of every stage, then lets
// the ship be shot down to game over. It fails on page errors, a broken shader, a lost context, a
// blank frame, a ship or view that doesn't move, silent guns, no kills, a missing boss, a run that
// doesn't end, or a median frame over the budget. It holds the frame loop and steps and draws by
// itself, so it also runs in a hidden tab, and draws nothing after its result: reload to play.

const stepsPerSecond = 60;
// Drawing takes nearly all the time, so only every few steps are drawn, and fewer while the run is lost.
// That leaves room under the limit when other work shares the GPU.
const drawEvery = 4;
const endDrawEvery = 12;
const limitSeconds = 50;
// Each stage is flown from these times into its course: over its settlement among the waves, and through its boss coming in.
const waveTime = 96;
const legSteps = 6 * stepsPerSecond;
const bossLegSteps = 7 * stepsPerSecond;
const titleSteps = stepsPerSecond;
// The ship swings from side to side, turning this often, and must cross this much of the view (game pixels).
const swingSteps = 45;
const leastSwing = 40;
// The view must scroll this many tiles in every wave leg.
const leastScroll = 3;
// With its shields down the ship must lose its last life within this many simulated seconds.
const endSeconds = 120;
// A frame drawn and finished by the GPU may take this long in the median, in milliseconds: 60 a second.
const frameBudget = 1000 / stepsPerSecond;
// Fewer colours than this in a small copy of a frame is a blank frame.
const leastColours = 16;
const sample = { width: 160, height: 90 };

/** What the check says about itself: `doing` is the part it is at or ended in, `problems` why it failed. */
export interface SelfCheckStatus {
    state: "idle" | "running" | "passed" | "failed" | "stopped";
    doing: string;
    seconds: number;
    problems: string[];
    gpu: string;
    steps: number;
    /** Milliseconds from starting a frame to the GPU finishing it. */
    frames: { count: number; median: number; p95: number; worst: number };
    /** The most any frame asked of the GPU. */
    peak: Pick<FrameStats, "calls" | "triangles">;
    kills: number;
}

/** What the check needs from the frame loop: `hold` stops it for good, and leaves scores and sound out of what follows. */
export interface SelfCheckHost {
    ship: Ship;
    hold(): void;
    startRun(): void;
    startStage(n: number, time: number): void;
    setFiring(on: boolean): void;
    step(dx: number, dy: number): void;
    draw(): void;
}

/** The check as `window.starwake` offers it. */
export interface SelfCheck {
    /** Starts the check from the title and returns at once. */
    start(): SelfCheckStatus;
    /** How far it is, or its result. */
    status(): SelfCheckStatus;
    /** Ends it early. */
    stop(): SelfCheckStatus;
}

/** Sets up the check; nothing runs before `start`. */
export function selfCheck(host: SelfCheckHost): SelfCheck
{
    let state: SelfCheckStatus["state"] = "idle";
    let doing = "";
    let began = 0;
    let ended = 0;
    let steps = 0;
    const problems: string[] = [];
    const times: number[] = [];
    const peak = { calls: 0, triangles: 0 };

    function status(): SelfCheckStatus
    {
        const sorted = [...times].sort((a, b) => a - b);
        const at = (share: number): number => Math.round((sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * share))] ?? 0) * 10) / 10;
        const seconds = state === "idle" ? 0 : Math.round(((ended || performance.now()) - began) / 100) / 10;
        return { state, doing, seconds, problems: [...problems], gpu: gpuState().name, steps, frames: { count: times.length, median: at(0.5), p95: at(0.95), worst: at(1) }, peak: { ...peak }, kills: kills() };
    }

    function running(): boolean
    {
        return state === "running";
    }

    function end(result: "passed" | "failed" | "stopped"): void
    {
        if (!running()) {return;}
        state = result;
        ended = performance.now();
    }

    function start(): SelfCheckStatus
    {
        if (running()) {return status();}
        if (state !== "idle" || currentPhase() !== "title") {throw new Error("The self-check starts from the title: reload the page.");}
        state = "running";
        began = performance.now();
        host.hold();
        void run();
        return status();
    }

    async function run(): Promise<void>
    {
        const release = catchErrors(problems);
        try
        {
            await checkGame();
            // An unhandled rejection is reported a task later.
            await nextTask();
        }
        catch (error) {problems.push(String(error));}
        release();
        end(problems.length > 0 ? "failed" : "passed");
    }

    async function checkGame(): Promise<void>
    {
        doing = "start";
        const { name, software } = gpuState();
        if (software) {throw new Error(`No GPU here (${name}): this check is for the real one.`);}
        setAutoScroll(true);
        setGameMode("play");
        setStrafe(true);
        doing = "title";
        await play(titleSteps, () => { host.step(0, 0); });
        if (!running()) {return;}
        checkPicture();
        host.startRun();
        setInvulnerable(true);
        let fired = 0;
        for (let stage = 1; stage <= allBosses().length && running(); stage++)
        {
            fired += await fight(stage, waveTime, legSteps);
            fired += await fight(stage, bossTime, bossLegSteps);
        }
        if (!running()) {return;}
        if (fired === 0) {problems.push("The guns never fired.");}
        if (kills() === 0) {problems.push("Nothing was shot down.");}
        await loseRun();
        if (!running()) {return;}
        const { median } = status().frames;
        if (median > frameBudget) {problems.push(`The median frame took ${String(median)} ms, budget ${frameBudget.toFixed(1)} ms.`);}
    }

    // Flies one stretch of a stage, swinging from side to side with the guns on the nearest enemy; returns the most bolts seen at once.
    async function fight(stage: number, time: number, count: number): Promise<number>
    {
        const boss = time === bossTime;
        doing = `stage ${String(stage)}${boss ? " boss" : ""}`;
        host.startStage(stage, time);
        host.setFiring(true);
        const from = { x: camera.x, y: camera.y };
        let [left, right, bolts] = [Infinity, -Infinity, 0];
        await play(count, step =>
        {
            aim();
            const swing = Math.floor(step / swingSteps + 0.5) % 2 === 0 ? 1 : -1;
            host.step(swing, 0);
            const { x } = worldToScreen(host.ship.x, host.ship.y);
            left = Math.min(left, x);
            right = Math.max(right, x);
            bolts = Math.max(bolts, shotCount());
        });
        if (!running()) {return bolts;}
        checkPicture();
        // Written so that NaN fails too.
        if (!(right - left >= leastSwing)) {problems.push(`${doing}: the ship moved ${(right - left).toFixed(1)} px across the view, want ${String(leastSwing)}.`);}
        const scrolled = hypot(camera.x - from.x, camera.y - from.y);
        if (!boss && !(scrolled >= leastScroll)) {problems.push(`${doing}: the view scrolled ${scrolled.toFixed(1)} tiles, want ${String(leastScroll)}.`);}
        if (boss && !bossBar()) {problems.push(`${doing}: no boss came.`);}
        return bolts;
    }

    // Guns off and hits landing, the ship flies at the enemies until its last life is gone.
    async function loseRun(): Promise<void>
    {
        doing = "game over";
        host.setFiring(false);
        setInvulnerable(false);
        host.startStage(1, bossTime);
        const over = (): boolean => currentPhase() === "over";
        await play(endSeconds * stepsPerSecond, () =>
        {
            const offset = nearestEnemy();
            host.step(Math.sign(Math.round((offset?.x ?? 0) / 8)), Math.sign(Math.round((offset?.y ?? 0) / 8)));
        }, endDrawEvery, over);
        if (running()) {drawTimed();}
        if (running() && !over()) {problems.push(`The run didn't end: ${String(deaths())} ships lost in ${String(endSeconds)} s.`);}
    }

    // Runs up to `count` steps until `done`, drawing every `every`th, and lets the page breathe after each drawn frame.
    async function play(count: number, act: (step: number) => void, every = drawEvery, done = (): boolean => false): Promise<void>
    {
        for (let i = 0; i < count && !done(); i++)
        {
            act(i);
            if (++steps % every !== 0) {continue;}
            drawTimed();
            await nextTask();
            if (!running()) {return;}
            if (problems.length > 0)
            {
                end("failed");
                return;
            }
            if (performance.now() - began > limitSeconds * 1000) {throw new Error(`Not done after ${String(limitSeconds)} s, in ${doing}: is the GPU busy with something else?`);}
        }
    }

    function drawTimed(): void
    {
        const from = performance.now();
        host.draw();
        finishFrame();
        times.push(performance.now() - from);
        const { calls, triangles } = frameStats();
        Object.assign(peak, { calls: Math.max(peak.calls, calls), triangles: Math.max(peak.triangles, triangles) });
        const { lost, brokenShaders } = gpuState();
        if (lost) {throw new Error("The WebGL context was lost.");}
        if (brokenShaders > 0) {throw new Error(`${String(brokenShaders)} shaders don't compile or link.`);}
    }

    // The browser clears the canvas after the task that drew it, so this draws once more.
    function checkPicture(): void
    {
        host.draw();
        const colours = coloursShown();
        if (colours < leastColours) {problems.push(`${doing}: the frame looks blank (${String(colours)} colours).`);}
    }

    function nearestEnemy(): { x: number; y: number } | null
    {
        const offsets = airTargets().map(target => screenOffset(host.ship.x, host.ship.y, target.x, target.y));
        return offsets.sort((a, b) => hypot(a.x, a.y) - hypot(b.x, b.y))[0] ?? null;
    }

    function aim(): void
    {
        const offset = nearestEnemy();
        // The ship's heading is on the ground, which the view squashes to half its height.
        host.ship.angle = offset ? atan2(offset.y * 2, offset.x) : -Math.PI / 2;
    }

    return {
        start,
        status,
        stop: () =>
        {
            end("stopped");
            return status();
        },
    };
}

// Collects uncaught errors and what is logged as an error (three.js reports there) until the returned function is called.
function catchErrors(problems: string[]): () => void
{
    const onError = (event: ErrorEvent): void => { problems.push(event.message); };
    const onRejection = (event: PromiseRejectionEvent): void => { problems.push(String(event.reason)); };
    const log = console.error;
    console.error = (...args: unknown[]): void =>
    {
        problems.push(args.map(String).join(" "));
        log.apply(console, args);
    };
    window.addEventListener("error", onError);
    window.addEventListener("unhandledrejection", onRejection);
    return () =>
    {
        console.error = log;
        window.removeEventListener("error", onError);
        window.removeEventListener("unhandledrejection", onRejection);
    };
}

// Goes on in a new task. Unlike a timer or an animation frame, a message isn't held back in a hidden tab.
function nextTask(): Promise<void>
{
    return new Promise(resolve =>
    {
        const { port1, port2 } = new MessageChannel();
        port1.onmessage = () =>
        {
            port1.close();
            resolve();
        };
        port2.postMessage(null);
    });
}

function coloursShown(): number
{
    const copy = document.createElement("canvas");
    Object.assign(copy, sample);
    const context = copy.getContext("2d");
    if (!context) {return 0;}
    context.drawImage(canvas, 0, 0, sample.width, sample.height);
    return new Set(new Uint32Array(context.getImageData(0, 0, sample.width, sample.height).data.buffer)).size;
}
