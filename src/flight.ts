import { camera, screenOffsetToWorld, setCamera, viewHeight, viewWidth, worldOffsetToScreen } from "./iso.ts";
import type { Leg } from "./scroll.ts";
import { courseVelocity, scrollSpeed } from "./scroll.ts";
import type { Ship } from "./ship.ts";
import { pushOut, shipReach } from "./solids.ts";

// Velocity is in screen pixels per second; positions stay in world units. Screen steering flies
// towards a screen direction ("up" is the top of the canvas, as fast as "right"); ship steering
// turns the nose and thrusts along it.

/** How the arrows steer: towards a screen direction, or turning the ship and thrusting along its nose. */
export type ControlMode = "screen" | "ship";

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
// Ship steering turns at this rate (rad/s), gentler than the auto-facing so the nose isn't twitchy,
// and backs off at this share of the forward thrust, so at that share of top speed.
const shipTurnRate = 3.5;
const reverseShare = 0.5;
// At top speed the camera looks ahead by this share of the half-view on each axis (about 60 px across,
// 34 px up or down), so "ahead" is the same share of screen in every direction. It eases in at
// followRate; the target also leads by the lag that easing leaves (velocity / followRate), so the
// settled look-ahead is the intended one.
const leadShare = 0.25;
const followRate = 4;
// Near drones pull the camera towards them by up to this share of the half-view, so the ship sits on
// the far side of centre with room to turn and face them. The pull takes over from the look-ahead as
// it grows. It builds over about a second and fades over two, so one drone flicking past or a kill
// doesn't jerk the view.
const threatShare = 0.3;
const threatRise = 1;
const threatFall = 2;
// Under auto-scroll the camera follows only this share of the ship's offset from the scroll, so the
// ship roams the screen, and looks ahead along the scroll by this share of the half-view.
const scrollFollowShare = 0.3;
const scrollLeadShare = 0.3;
// Under auto-scroll the drawn ship keeps this many game pixels inside the view's sides, top and bottom.
const edgeX = 24;
const edgeTop = 20;
const edgeBottom = 16;

// Flying into something solid slides the ship off sideways at no less than this many tiles a second,
// or this many times the speed it pushes in at, so a head-on hit slips round instead of stopping.
const slipSpeed = 4;
const slipShare = 5;

/** The ship's velocity in screen pixels per second. */
export interface Velocity {
    x: number;
    y: number;
}

/**
 * The camera is a scroll position plus an offset that follows the ship, both in world units.
 * Free flight keeps the scroll velocity at zero; auto-scroll sets it from its course.
 */
export interface View {
    scrollX: number;
    scrollY: number;
    /** Screen pixels per second. */
    scrollVelocity: Velocity;
    /** Seconds into the auto-scroll course; a run starts it at 0. */
    courseTime: number;
    followX: number;
    followY: number;
    /** The eased threat pull: its direction in half-view units, scaled by its weight (0–1). */
    threatX: number;
    threatY: number;
}

/** Where the threat lies from the ship: a unit direction in half-view units (x per half-width, y per half-height) and a weight from 0 to 1. */
export interface ThreatPull {
    x: number;
    y: number;
    weight: number;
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
    move(ship, velocity, ax, ay, dt);
    turn(ship, velocity, dt, holdHeading);
}

/**
 * Ship steering: `turnInput` (-1 left, 0 or 1 right) turns the nose, `thrustInput` (1 forwards, 0
 * or -1 backwards) thrusts along it. Momentum carries on and drag pulls it round to the new heading.
 */
export function steerShip(ship: Ship, velocity: Velocity, turnInput: number, thrustInput: number, dt: number): void
{
    // On screen (y down) a falling angle turns counter-clockwise, towards the ship's own left.
    ship.angle += turnInput * shipTurnRate * dt;
    const nose = heading(ship);
    const push = thrustInput < 0 ? -reverseShare : thrustInput;
    move(ship, velocity, nose.x * push, nose.y * push, dt);
    // Lean fully into a held turn, plus into any sideways slip as the momentum swings round.
    bank(ship, Math.max(-1, Math.min(1, turnInput + slip(ship, velocity))), dt);
}

// Accelerates towards a screen direction scaled to at most 1, with drag, and moves the ship.
function move(ship: Ship, velocity: Velocity, ax: number, ay: number, dt: number): void
{
    velocity.x += (ax * thrust - velocity.x * drag) * dt;
    velocity.y += (ay * thrust - velocity.y * drag) * dt;
    const speed = Math.hypot(velocity.x, velocity.y);
    if (speed > topSpeed)
    {
        velocity.x *= topSpeed / speed;
        velocity.y *= topSpeed / speed;
    }
    const offset = screenOffsetToWorld(velocity.x * dt, velocity.y * dt);
    ship.x += offset.x;
    ship.y += offset.y;
}

/** Moves the ship out of anything solid it flew into and takes away only the speed into it, so it slides along the side. */
export function slide(ship: Ship, velocity: Velocity): void
{
    pushOut(ship, shipReach, (nx, ny) =>
    {
        const speed = screenOffsetToWorld(velocity.x, velocity.y);
        const inwards = -(speed.x * nx + speed.y * ny);
        if (inwards <= 0) {return;}
        // Round a circle the sideways speed already points to the side the ship is on; dead centre takes a fixed side.
        const along = speed.y * nx - speed.x * ny;
        const slip = Math.max(Math.abs(along), Math.min(slipSpeed, slipShare * inwards)) * (along < 0 ? -1 : 1);
        const { x, y } = worldOffsetToScreen(-ny * slip, nx * slip);
        // A tile is longer across the screen than up it, so a turn can raise the screen speed.
        const scale = Math.min(1, topSpeed / Math.hypot(x, y));
        velocity.x = x * scale;
        velocity.y = y * scale;
    });
}

// The heading's unit direction on screen, y squashed 2:1.
function heading(ship: Ship): Velocity
{
    const hx = Math.cos(ship.angle);
    const hy = Math.sin(ship.angle) / 2;
    const h = Math.hypot(hx, hy);
    return { x: hx / h, y: hy / h };
}

// How far to lean into the sideways part of the velocity; the heading's right-hand side is a
// quarter turn clockwise.
function slip(ship: Ship, velocity: Velocity): number
{
    const nose = heading(ship);
    const side = (velocity.y * nose.x - velocity.x * nose.y) / topSpeed;
    return Math.max(-1, Math.min(1, side * strafeLean));
}

// Faces the direction of travel, banking into the turn while the nose swings round; or, holding
// the heading, leans into the sideways part of the velocity.
function turn(ship: Ship, velocity: Velocity, dt: number, holdHeading: boolean): void
{
    let lean = 0;
    if (holdHeading) {lean = slip(ship, velocity);}
    else if (Math.hypot(velocity.x, velocity.y) >= topSpeed * 0.1)
    {
        // Screen-up is half as far in the world as screen-right, so the facing unsquashes the y axis.
        const target = Math.atan2(velocity.y * 2, velocity.x);
        const offset = Math.atan2(Math.sin(target - ship.angle), Math.cos(target - ship.angle));
        ship.angle += Math.sign(offset) * Math.min(Math.abs(offset), turnRate * dt);
        // The square root gives small turns a visible lean without making big ones lean further.
        lean = Math.sign(offset) * Math.min(1, Math.sqrt(Math.abs(offset) / fullBankTurn));
    }
    bank(ship, lean, dt);
}

// Follows a lean on the bank spring.
function bank(ship: Ship, lean: number, dt: number): void
{
    ship.bankRate += (bankSpring * bankSpring * (lean - ship.bank) - 2 * bankDamping * bankSpring * ship.bankRate) * dt;
    ship.bank += ship.bankRate * dt;
}

/**
 * The ground point under the ship's drawn body: the ship flies `altitude` pixels above its ground
 * point (where its shadow is), so the camera aims this far up the screen to frame the hull. The
 * hover bob is left out so the view doesn't bob with it.
 */
export function bodyOffset(ship: Ship): { x: number; y: number }
{
    return screenOffsetToWorld(0, -ship.altitude);
}

/**
 * Advances the scroll, eases the follow offset towards a point ahead of the ship's body, leaning
 * towards the threat as it grows, and places the camera. Given a `course`, the scroll runs along it
 * and the camera follows the ship only a little, looking ahead along the scroll.
 */
export function follow(view: View, ship: Ship, velocity: Velocity, dt: number, threat: ThreatPull | null = null, course: readonly Leg[] | null = null): void
{
    const scrolling = course !== null;
    if (scrolling)
    {
        view.courseTime += dt;
        courseVelocity(course, view.courseTime, view.scrollVelocity);
    }
    else
    {
        view.scrollVelocity.x = 0;
        view.scrollVelocity.y = 0;
    }
    const scroll = screenOffsetToWorld(view.scrollVelocity.x * dt, view.scrollVelocity.y * dt);
    view.scrollX += scroll.x;
    view.scrollY += scroll.y;
    const body = bodyOffset(ship);
    // The pull eases as one vector, so drones swapping sides swing the lean round rather than flipping it.
    const pull = scrolling ? null : threat;
    const targetX = pull ? pull.x * pull.weight : 0;
    const targetY = pull ? pull.y * pull.weight : 0;
    const rising = Math.hypot(targetX, targetY) > Math.hypot(view.threatX, view.threatY);
    const threatEase = 1 - Math.exp(-dt / (rising ? threatRise : threatFall));
    view.threatX += (targetX - view.threatX) * threatEase;
    view.threatY += (targetY - view.threatY) * threatEase;
    const ease = 1 - Math.exp(-followRate * dt);
    if (scrolling)
    {
        const ahead = screenOffsetToWorld(
            view.scrollVelocity.x / scrollSpeed * scrollLeadShare * viewWidth / 2,
            view.scrollVelocity.y / scrollSpeed * scrollLeadShare * viewHeight / 2,
        );
        view.followX += ((ship.x + body.x - view.scrollX) * scrollFollowShare + ahead.x - view.followX) * ease;
        view.followY += ((ship.y + body.y - view.scrollY) * scrollFollowShare + ahead.y - view.followY) * ease;
    }
    else
    {
        const weight = Math.min(1, Math.hypot(view.threatX, view.threatY));
        // The lag compensation stays whole, so the settled offset is the blend itself.
        const lead = screenOffsetToWorld(
            velocity.x * (leadShare * viewWidth / 2 / topSpeed * (1 - weight) + 1 / followRate) + view.threatX * threatShare * viewWidth / 2,
            velocity.y * (leadShare * viewHeight / 2 / topSpeed * (1 - weight) + 1 / followRate) + view.threatY * threatShare * viewHeight / 2,
        );
        view.followX += (ship.x + body.x + lead.x - view.scrollX - view.followX) * ease;
        view.followY += (ship.y + body.y + lead.y - view.scrollY - view.followY) * ease;
    }
    setCamera({ x: view.scrollX + view.followX, y: view.scrollY + view.followY });
}

/**
 * Keeps the drawn ship inside the view under auto-scroll: an edge it reaches holds it, and the
 * ship's speed out through that edge drops to the scroll's, so the trailing edge carries it along.
 */
export function keepInView(ship: Ship, velocity: Velocity, view: View): void
{
    const at = worldOffsetToScreen(ship.x - camera.x, ship.y - camera.y);
    // The hull is drawn `altitude` pixels above the ship's ground point.
    const x = Math.max(edgeX - viewWidth / 2, Math.min(viewWidth / 2 - edgeX, at.x));
    const y = Math.max(edgeTop - viewHeight / 2, Math.min(viewHeight / 2 - edgeBottom, at.y - ship.altitude)) + ship.altitude;
    if (x === at.x && y === at.y) {return;}
    if (x > at.x) {velocity.x = Math.max(velocity.x, view.scrollVelocity.x);}
    if (x < at.x) {velocity.x = Math.min(velocity.x, view.scrollVelocity.x);}
    if (y > at.y) {velocity.y = Math.max(velocity.y, view.scrollVelocity.y);}
    if (y < at.y) {velocity.y = Math.min(velocity.y, view.scrollVelocity.y);}
    const offset = screenOffsetToWorld(x, y);
    ship.x = camera.x + offset.x;
    ship.y = camera.y + offset.y;
}
