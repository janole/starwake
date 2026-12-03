import { screenOffsetToWorld, setCamera, snapToPixel } from "./iso.ts";
import type { Ship } from "./ship.ts";

// Flight is screen-relative: velocity is in screen pixels per second, so "up" flies towards the top
// of the canvas at the same speed as "right". Positions stay in world units.

// Top speed in screen pixels per second; drag sets how long the ship takes to reach it or coast to a stop.
const topSpeed = 200;
const drag = 5;
const thrust = topSpeed * drag;
// How fast the ship swings round to face where it is going, in radians per second.
const turnRate = 6;
// The camera looks ahead of the ship by this many seconds of its velocity, eased in at followRate.
const leadTime = 0.55;
const followRate = 4;

/** The ship's velocity in screen pixels per second. */
export interface Velocity {
    x: number;
    y: number;
}

/**
 * The camera is a scroll position plus an offset that follows the ship, both in world units.
 * Free flight keeps the scroll velocity at zero; an auto-scroll only has to set it.
 */
export interface View {
    scrollX: number;
    scrollY: number;
    /** Screen pixels per second. */
    scrollVelocity: Velocity;
    followX: number;
    followY: number;
}

/** Accelerates the ship towards a screen direction (each axis -1, 0 or 1), with drag, and moves it. */
export function fly(ship: Ship, velocity: Velocity, dx: number, dy: number, dt: number): void
{
    const scale = dx !== 0 && dy !== 0 ? Math.SQRT1_2 : 1;
    velocity.x += (dx * scale * thrust - velocity.x * drag) * dt;
    velocity.y += (dy * scale * thrust - velocity.y * drag) * dt;
    const speed = Math.hypot(velocity.x, velocity.y);
    if (speed > topSpeed)
    {
        velocity.x *= topSpeed / speed;
        velocity.y *= topSpeed / speed;
    }
    const move = screenOffsetToWorld(velocity.x * dt, velocity.y * dt);
    ship.x += move.x;
    ship.y += move.y;
    turn(ship, velocity, dt);
}

// Faces the direction of travel, banking into the turn while the nose swings round.
function turn(ship: Ship, velocity: Velocity, dt: number): void
{
    ship.bank = 0;
    if (Math.hypot(velocity.x, velocity.y) < topSpeed * 0.1) {return;}
    // Screen-up is half as far in the world as screen-right, so the facing unsquashes the y axis.
    const target = Math.atan2(velocity.y * 2, velocity.x);
    const offset = Math.atan2(Math.sin(target - ship.angle), Math.cos(target - ship.angle));
    ship.angle += Math.sign(offset) * Math.min(Math.abs(offset), turnRate * dt);
    if (Math.abs(offset) > 0.05) {ship.bank = offset > 0 ? 1 : -1;}
}

/** Advances the scroll, eases the follow offset towards a point ahead of the ship and places the camera. */
export function follow(view: View, ship: Ship, velocity: Velocity, dt: number): void
{
    const scroll = screenOffsetToWorld(view.scrollVelocity.x * dt, view.scrollVelocity.y * dt);
    view.scrollX += scroll.x;
    view.scrollY += scroll.y;
    const lead = screenOffsetToWorld(velocity.x * leadTime, velocity.y * leadTime);
    const ease = 1 - Math.exp(-followRate * dt);
    view.followX += (ship.x + lead.x - view.scrollX - view.followX) * ease;
    view.followY += (ship.y + lead.y - view.scrollY - view.followY) * ease;
    // Snap the ship and its offset from the camera separately, so the ship holds still on screen
    // while the ground scrolls under it in whole pixels.
    const anchor = snapToPixel(ship.x, ship.y);
    const offset = snapToPixel(view.scrollX + view.followX - ship.x, view.scrollY + view.followY - ship.y);
    setCamera({ x: anchor.x + offset.x, y: anchor.y + offset.y });
}
