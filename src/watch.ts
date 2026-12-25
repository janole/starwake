import type { Phase } from "./game.ts";
import type { WatchBar } from "./legend.ts";
import type { Standing } from "./scores.ts";

// The run being watched from the top 10: whose it is, how long it takes and how fast it plays. The
// frame loop plays it through the same simulation as a run (see playback.ts), so pausing it is
// pausing a run; only the keys, the touch menu and what the screen says differ.

const speeds = [1, 2, 4, 8];

let run: Standing | null = null;
let length = 0;
let speed = 0;

/** The run being watched, or null. */
export function watchedRun(): Standing | null
{
    return run;
}

/** Starts watching a run of `steps` steps at normal speed, or with null stops. */
export function setWatched(next: Standing | null, steps = 0): void
{
    run = next;
    length = steps;
    speed = 0;
}

/** How many times faster than played the watched run goes (1 without one). */
export function watchSpeed(): number
{
    return speeds[speed] ?? 1;
}

/** Plays the watched run a notch faster or slower. */
export function changeSpeed(delta: number): void
{
    speed = Math.max(0, Math.min(speeds.length - 1, speed + delta));
}

/** Plays the watched run a notch faster, and after the fastest at normal speed again. */
export function nextSpeed(): void
{
    speed = (speed + 1) % speeds.length;
}

/** The watched run's rank and name, how far it is after `steps` steps, and its speed; null without one. */
export function watchBar(steps: number, phase: Phase): WatchBar | null
{
    if (!run) {return null;}
    return { who: `#${String(run.rank)} ${run.name}`, time: `${clockTime(steps)} / ${clockTime(length)}`, speed: `${String(watchSpeed())}X`, paused: phase === "paused", over: phase === "over" };
}

function clockTime(steps: number): string
{
    const seconds = Math.floor(steps / 60);
    return `${String(Math.floor(seconds / 60))}:${String(seconds % 60).padStart(2, "0")}`;
}
