import type { Target } from "./enemy-parts.ts";
import { screenOffset } from "./enemy-parts.ts";
import { atan2, cos, exp, hypot, sin } from "./exact.ts";
import type { Velocity } from "./flight.ts";
import { swing } from "./flight.ts";
import { worldOffsetToScreen } from "./iso.ts";
import type { Ship } from "./ship.ts";
import { aimSpoilt, boltPace } from "./shots.ts";
import { ahead, ranked, sameTarget } from "./targets.ts";

// On a stage's course, holding fire turns the nose towards an enemy, so the player flies while the
// ship aims. It locks onto the best one ahead and stays on it until it is
// gone, out of view or out of the cone, and aims where a bolt will meet it. Hot guns spoil that aim:
// the nose turns more slowly and sways round the target, so firing in bursts hits more.

// Radians per second: half the rate the nose follows the flight at, so a fast crossing enemy still takes some flying.
const trackRate = 3;
// White-hot guns slow the nose to this, and sway the aim by up to this far either side on screen (radians).
const hotTrackRate = 1;
const hotSway = 14 * Math.PI / 180;
// The sway is two swings of different lengths (radians per second, and the slower one's share), so its rhythm is hard to ride.
const sway = { slow: 3.1, fast: 7.3, share: 0.7 };
// Seconds over which a change in the target's speed counts, so the knock of each bolt doesn't shake the aim.
const speedEase = 0.15;

// The enemy locked onto: where it was last step (tiles) and its speed through the world in screen
// pixels a second, or null until it has been seen for two steps.
interface Lock {
    x: number;
    y: number;
    speed: Velocity | null;
}

let lock: Lock | null = null;

/** Lets go of the enemy, as when fire is released. */
export function clearLock(): void
{
    lock = null;
}

// The locked enemy if it is still there, in view and ahead, else the best one ahead.
function choose(ship: Ship, targets: readonly Target[]): Target | null
{
    // The heading's screen direction: its y is squashed 2:1, as the ship's facing unsquashes it.
    const inCone = ahead(ship.x, ship.y, atan2(sin(ship.angle) / 2, cos(ship.angle)), ranked(ship.x, ship.y, targets));
    const same = lock && sameTarget(lock.x, lock.y, inCone);
    if (!same) {lock = null;}
    return same ?? inCone[0] ?? null;
}

// Keeps the lock on the target and its speed up to date; one just found counts as riding along with the view.
function hold(target: Target, carry: Velocity, dt: number): Velocity
{
    let speed: Velocity | null = null;
    if (lock)
    {
        const moved = worldOffsetToScreen(target.x - lock.x, target.y - lock.y);
        speed = { x: moved.x / dt, y: moved.y / dt };
        if (lock.speed)
        {
            const ease = 1 - exp(-dt / speedEase);
            speed.x = lock.speed.x + (speed.x - lock.speed.x) * ease;
            speed.y = lock.speed.y + (speed.y - lock.speed.y) * ease;
        }
    }
    lock = { x: target.x, y: target.y, speed };
    return speed ?? carry;
}

// Seconds until a bolt at `pace` meets something at an offset (screen pixels) moving at a velocity over the view.
function flightTime(offset: Velocity, motion: Velocity, pace: number): number
{
    const closing = pace * pace - motion.x * motion.x - motion.y * motion.y;
    // Nothing flies as fast as a bolt; if it did, aim at where it is.
    if (closing <= 0) {return 0;}
    const along = offset.x * motion.x + offset.y * motion.y;
    return (along + Math.sqrt(along * along + closing * (offset.x * offset.x + offset.y * offset.y))) / closing;
}

// How far off the target white-hot guns point at a time, from -1 to 1.
function swayAt(time: number): number
{
    return sway.share * sin(sway.slow * time) + (1 - sway.share) * sin(sway.fast * time);
}

/**
 * Turns the nose one step towards where a bolt will meet the best enemy ahead, or leaves it with none.
 * `velocity` is the ship's own over the view, which moves at `carry`, both in screen pixels a second.
 * The sway follows `time`, the seconds into the stage's course, so a replay sways alike.
 */
export function trackNose(ship: Ship, velocity: Velocity, carry: Velocity, targets: readonly Target[], time: number, dt: number): void
{
    const target = choose(ship, targets);
    if (!target) {return;}
    const speed = hold(target, carry, dt);
    const offset = screenOffset(ship.x, ship.y, target.x, target.y);
    // The ship has already moved this step and the enemies haven't.
    offset.x += speed.x * dt;
    offset.y += speed.y * dt;
    const distance = hypot(offset.x, offset.y);
    if (distance === 0) {return;}
    const motion = { x: speed.x - carry.x, y: speed.y - carry.y };
    const flight = flightTime(offset, motion, boltPace(velocity, offset.x / distance, offset.y / distance));
    const [x, y] = [offset.x + motion.x * flight, offset.y + motion.y * flight];
    const spoilt = aimSpoilt();
    const off = spoilt * hotSway * swayAt(time);
    const [c, s] = [cos(off), sin(off)];
    swing(ship, x * c - y * s, x * s + y * c, (trackRate + (hotTrackRate - trackRate) * spoilt) * dt);
}
