import type { Velocity } from "./flight.ts";

// Auto-scroll: during a run in play mode the view advances on its own along a fixed course of legs,
// each a screen direction held for some seconds. A leg swings round from the last one's direction
// over its first seconds on an eased turn, so a change of course reads as a turn, not a cut, and
// the course loops. The ship flies freely inside the moving view. `?free` in the page's address
// keeps free roam (the camera follows the ship anywhere); explore mode always roams freely.

/** The scroll speed in screen pixels per second, a fraction of the ship's top speed. */
export const scrollSpeed = 50;
// Screen directions (y down): up the screen, and the iso grid's diagonals (2:1 on screen, along the streets).
const up = -Math.PI / 2;
const upRight = Math.atan2(-1, 2);
const upLeft = Math.atan2(-1, -2);
const right = 0;
const left = Math.PI;
// The course: each leg's direction and its length in seconds, its turn included.
const course: readonly { angle: number; seconds: number }[] = [
    { angle: up, seconds: 14 },
    { angle: upRight, seconds: 10 },
    { angle: right, seconds: 8 },
    { angle: upRight, seconds: 8 },
    { angle: up, seconds: 10 },
    { angle: upLeft, seconds: 10 },
    { angle: left, seconds: 8 },
    { angle: upLeft, seconds: 8 },
];
const courseSeconds = course.reduce((sum, leg) => sum + leg.seconds, 0);
// Seconds a leg takes to swing round from the last one's direction, and a run's start to reach full speed.
const turnSeconds = 3;
const startSeconds = 2;

let enabled = !new URLSearchParams(location.search).has("free");

/** Whether runs in play mode auto-scroll (unless `?free` asked for free roam). */
export function autoScrollEnabled(): boolean
{
    return enabled;
}

/** Turns auto-scroll on or off for this session. */
export function setAutoScroll(on: boolean): void
{
    enabled = on;
}

// Eases in and out, 0 to 1.
function smooth(t: number): number
{
    return t * t * (3 - 2 * t);
}

/** The scroll's screen direction (radians, y down) `time` seconds into a run's course. */
export function courseAngle(time: number): number
{
    let t = ((time % courseSeconds) + courseSeconds) % courseSeconds;
    for (let i = 0; i < course.length; i++)
    {
        const leg = course[i];
        if (!leg) {break;}
        if (t < leg.seconds)
        {
            // A run's first leg starts straight; later ones (and the loop) swing round from the last.
            if (i === 0 && time < courseSeconds) {return leg.angle;}
            const from = course[(i + course.length - 1) % course.length]?.angle ?? leg.angle;
            const turn = Math.atan2(Math.sin(leg.angle - from), Math.cos(leg.angle - from));
            return from + turn * smooth(Math.min(1, t / turnSeconds));
        }
        t -= leg.seconds;
    }
    return up;
}

/** Sets the scroll velocity `time` seconds into a run's course: along its direction, easing up to speed at the start. */
export function courseVelocity(time: number, out: Velocity): void
{
    const angle = courseAngle(time);
    const speed = scrollSpeed * smooth(Math.min(1, Math.max(0, time) / startSeconds));
    out.x = Math.cos(angle) * speed;
    out.y = Math.sin(angle) * speed;
}
