import { screenOffsetToWorld, setCamera } from "./iso.ts";
import type { Ship } from "./ship.ts";

// Flight is screen-relative: velocity is in screen pixels per second, so "up" flies towards the top
// of the canvas at the same speed as "right". Positions stay in world units.

/** The ship's top speed in screen pixels per second. */
export const topSpeed = 200;
// Drag sets how long the ship takes to reach top speed or coast to a stop.
const drag = 5;
const thrust = topSpeed * drag;
// How fast the ship swings round to face where it is going, in radians per second.
const turnRate = 6;
// The ship leans into a turn by how much of it is left, fully from an eighth of a turn up, and follows
// that lean on a slightly underdamped spring (stiffness in rad/s, damping ratio) so it overshoots
// a little and settles.
const fullBankTurn = Math.PI / 4;
const bankSpring = 14;
const bankDamping = 0.35;
// Strafing at top speed leans this much of a full bank.
const strafeLean = 0.7;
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

/**
 * Accelerates the ship towards a screen direction (each axis -1, 0 or 1), with drag, and moves it.
 * With `holdHeading` the nose stays put and the ship strafes, leaning into the slide.
 */
export function fly(ship: Ship, velocity: Velocity, dx: number, dy: number, dt: number, holdHeading = false): void
{
    // Diagonals follow the iso grid (2:1 on screen, along the streets) at the same speed.
    const diagonal = dx !== 0 && dy !== 0;
    const ax = diagonal ? (2 * dx) / Math.sqrt(5) : dx;
    const ay = diagonal ? dy / Math.sqrt(5) : dy;
    velocity.x += (ax * thrust - velocity.x * drag) * dt;
    velocity.y += (ay * thrust - velocity.y * drag) * dt;
    const speed = Math.hypot(velocity.x, velocity.y);
    if (speed > topSpeed)
    {
        velocity.x *= topSpeed / speed;
        velocity.y *= topSpeed / speed;
    }
    const move = screenOffsetToWorld(velocity.x * dt, velocity.y * dt);
    ship.x += move.x;
    ship.y += move.y;
    turn(ship, velocity, dt, holdHeading);
}

// Faces the direction of travel, banking into the turn while the nose swings round; or, holding
// the heading, leans into the sideways part of the velocity.
function turn(ship: Ship, velocity: Velocity, dt: number, holdHeading: boolean): void
{
    let lean = 0;
    if (holdHeading)
    {
        // The heading's screen direction, y squashed 2:1; its right-hand side is a quarter turn clockwise.
        const hx = Math.cos(ship.angle);
        const hy = Math.sin(ship.angle) / 2;
        const h = Math.hypot(hx, hy);
        const side = (velocity.y * hx - velocity.x * hy) / h / topSpeed;
        lean = Math.max(-1, Math.min(1, side * strafeLean));
    }
    else if (Math.hypot(velocity.x, velocity.y) >= topSpeed * 0.1)
    {
        // Screen-up is half as far in the world as screen-right, so the facing unsquashes the y axis.
        const target = Math.atan2(velocity.y * 2, velocity.x);
        const offset = Math.atan2(Math.sin(target - ship.angle), Math.cos(target - ship.angle));
        ship.angle += Math.sign(offset) * Math.min(Math.abs(offset), turnRate * dt);
        // The square root gives small turns a visible lean without making big ones lean further.
        lean = Math.sign(offset) * Math.min(1, Math.sqrt(Math.abs(offset) / fullBankTurn));
    }
    ship.bankRate += (bankSpring * bankSpring * (lean - ship.bank) - 2 * bankDamping * bankSpring * ship.bankRate) * dt;
    ship.bank += ship.bankRate * dt;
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
    setCamera({ x: view.scrollX + view.followX, y: view.scrollY + view.followY });
}
