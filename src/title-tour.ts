import type { Velocity } from "./flight.ts";
import { courseVelocity } from "./scroll.ts";
import { coursePoint, ownCourses, stageLegs } from "./stage.ts";

// The title tour: behind the title the hidden ship flies the stage courses one after another at the
// real scroll speed, stage 1's, then each later stage's, then stage 1's again, so the idle screen
// shows every zone kind. Each course stops where its boss hold would begin; the view fades to dark,
// cuts to the next course's start tile and fades back in. Opening the title starts at stage 1's.

// The fade to dark and back takes this long each way, as at a stage cut.
const fadeSeconds = 0.6;

// The stage whose course is flown (0 before the title opens), seconds into it, and whether it was
// reached through a fade (the first course after opening the title cuts in without one).
let course = 0;
let time = 0;
let fadedIn = false;

// Seconds of a course the tour flies: all its legs but the boss hold at the end.
function tourSeconds(n: number): number
{
    const legs = stageLegs(n);
    return legs.slice(0, -1).reduce((sum, leg) => sum + leg.seconds, 0);
}

/** Ends the tour, so the next title opens on stage 1's course again. */
export function stopTour(): void
{
    course = 0;
}

/** Advances the tour by `dt` seconds; returns the tile to cut the view to when a course starts, else null. */
export function advanceTour(dt: number): { x: number; y: number } | null
{
    if (course > 0 && time + dt < tourSeconds(course))
    {
        time += dt;
        return null;
    }
    fadedIn = course > 0;
    course = course % ownCourses + 1;
    time = 0;
    return coursePoint(course, 0);
}

/** Sets the ship's velocity on the course flown, as the scroll would move the view there. */
export function tourVelocity(out: Velocity): void
{
    courseVelocity(stageLegs(course), time, out);
}

/** How dark the fade over the view is, 0 to 1, in four hard steps: out to dark at a course's end, in from dark after the cut. */
export function tourCurtain(): number
{
    if (course === 0) {return 0;}
    const fadeOut = (time - tourSeconds(course) + fadeSeconds) / fadeSeconds;
    const fadeIn = fadedIn ? 1 - time / fadeSeconds : 0;
    const dark = Math.max(0, Math.min(1, Math.max(fadeIn, fadeOut)));
    return Math.ceil(dark * 4) / 4;
}
