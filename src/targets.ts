import type { Target } from "./enemy-parts.ts";
import { outside, screenOffset } from "./enemy-parts.ts";
import { atan2, cos, hypot, sin } from "./exact.ts";
import { airAltitude } from "./world.ts";

// Which enemy to go for, shared by the homing rockets and the nose that tracks enemies (nose.ts).

// The cone either side of a heading that counts as ahead, and how much nearer a bigger prize counts.
const cone = (70 * Math.PI) / 180;
const worth: Record<Target["kind"], number> = { drone: 1, bug: 1, turret: 1.5, gunship: 1.5, carrier: 2, serpent: 2, crawler: 2, whale: 2 };
// A target moves less than this (tiles) between steps, so the nearest one this close to where it was is the same one.
const track = 0.4;

// How far a target is off a screen heading, in radians.
function offHeading(fromX: number, fromY: number, heading: number, target: Target): number
{
    const to = screenOffset(fromX, fromY, target.x, target.y);
    const off = atan2(to.y, to.x) - heading;
    return Math.abs(atan2(sin(off), cos(off)));
}

/** The targets in view, best first as seen from a point: nearest, a bigger prize counting nearer. */
export function ranked(x: number, y: number, targets: readonly Target[]): Target[]
{
    const score = (target: Target): number => hypot(target.x - x, target.y - y) / worth[target.kind];
    return targets.filter(target => outside(target.x, target.y, airAltitude) <= 0).sort((a, b) => score(a) - score(b));
}

/** Those of the targets inside the cone round a screen heading (radians clockwise from screen-right) from a point, in the order given. */
export function ahead(x: number, y: number, heading: number, targets: readonly Target[]): Target[]
{
    return targets.filter(target => offHeading(x, y, heading, target) <= cone);
}

/** The target that was at (x, y) a step ago, or null if it is gone. */
export function sameTarget(x: number, y: number, targets: readonly Target[]): Target | null
{
    let same: Target | null = null;
    let nearest = track;
    for (const target of targets)
    {
        const distance = hypot(target.x - x, target.y - y);
        if (distance < nearest)
        {
            same = target;
            nearest = distance;
        }
    }
    return same;
}
