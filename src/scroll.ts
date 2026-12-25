import { atan2, cos, sin } from "./exact.ts";
import type { Velocity } from "./flight.ts";

// Auto-scroll: during a run in play mode the view advances on its own along a course of legs, each
// a screen direction (and a share of the scroll speed) held for some seconds. A leg swings round
// from the last one's direction, and eases to its speed, over its first seconds, so a change of
// course reads as a turn, not a cut. The stage (stage.ts) owns the course; past its last leg the
// view holds that leg. Explore mode is the free roam: there the camera follows the ship anywhere.

/** The scroll speed in screen pixels per second, a fraction of the ship's top speed. */
export const scrollSpeed = 50;

/** One leg of a course: a screen direction (radians, y down), its length in seconds with its turn, and a share of the scroll speed (1 if left out). */
export interface Leg {
    angle: number;
    seconds: number;
    speed?: number;
}

/** Screen directions (y down): up the screen, the iso grid's diagonals (2:1 on screen, along the streets), and sideways. */
export const headings = {
    up: -Math.PI / 2,
    upRight: atan2(-1, 2),
    upLeft: atan2(-1, -2),
    right: 0,
    left: Math.PI,
} as const;

// Seconds a leg takes to swing round from the last one's direction, and a run's start to reach full speed.
const turnSeconds = 3;
const startSeconds = 2;

// Only the checks turn it off, so their legs fly where they steer.
let enabled = true;

/** Whether runs in play mode auto-scroll. */
export function autoScrollEnabled(): boolean
{
    return enabled;
}

/** Turns auto-scroll on or off for this session (for the checks). */
export function setAutoScroll(on: boolean): void
{
    enabled = on;
}

// Eases in and out, 0 to 1.
function smooth(t: number): number
{
    return t * t * (3 - 2 * t);
}

// The leg `time` seconds into a course, the one before it, and how far into it; past the end, the last leg holds.
function legAt(course: readonly Leg[], time: number): { leg: Leg; from: Leg; into: number }
{
    let t = Math.max(0, time);
    for (let i = 0; i < course.length; i++)
    {
        const leg = course[i];
        if (!leg) {break;}
        if (t < leg.seconds || i === course.length - 1)
        {
            // A course's first leg starts straight, at its own speed.
            return { leg, from: course[i - 1] ?? leg, into: t };
        }
        t -= leg.seconds;
    }
    const still: Leg = { angle: headings.up, seconds: 1, speed: 0 };
    return { leg: still, from: still, into: 0 };
}

/** The scroll's screen direction (radians, y down) `time` seconds into a course. */
export function courseAngle(course: readonly Leg[], time: number): number
{
    const { leg, from, into } = legAt(course, time);
    const turn = atan2(sin(leg.angle - from.angle), cos(leg.angle - from.angle));
    return from.angle + turn * smooth(Math.min(1, into / turnSeconds));
}

/** Sets the scroll velocity `time` seconds into a course: along its direction, easing between the legs' speeds and up to speed at the start. */
export function courseVelocity(course: readonly Leg[], time: number, out: Velocity): void
{
    const { leg, from, into } = legAt(course, time);
    const share = (from.speed ?? 1) + ((leg.speed ?? 1) - (from.speed ?? 1)) * smooth(Math.min(1, into / turnSeconds));
    const angle = courseAngle(course, time);
    const speed = scrollSpeed * share * smooth(Math.min(1, Math.max(0, time) / startSeconds));
    out.x = cos(angle) * speed;
    out.y = sin(angle) * speed;
}
