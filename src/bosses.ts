import type { AirShadow } from "./air-shadows.ts";
import { bossesLeft, bossHitPoints, sendGroup } from "./enemies.ts";
import type { Hit, Shoot, Strike, Target } from "./enemy-parts.ts";
import { gunshipBossHp } from "./gunships.ts";
import type { Ship } from "./ship.ts";

// A stage's end boss is a slot (stage.ts picks one per stage number): what the stage, the HUD and
// the frame loop need from it. A boss built from the air enemies, like the gunship pair, only
// enters, counts what's left and reports its health; one with a body of its own also fills in the
// optional hooks, which the frame loop runs beside the air enemies.

/** A stage's end boss. */
export interface Boss {
    /** Its name over the HUD's health bar. */
    name: string;
    /** Health fractions, highest first, at which it moves to its next phase (0 above the first). */
    phases?: readonly number[];
    /** Brings it in from just outside the view, along a screen direction (radians, y down) from the view centre. */
    enter(direction: number): void;
    /** Its parts alive or still to enter; at 0 it's beaten. */
    left(): number;
    /** Its hit points left, as a fraction of its full. */
    health(): number;
    /** Once beaten, runs one step of what it leaves behind (a wreck's smoke) through the stage's rest. */
    linger?(dt: number): void;
    /** Moves it one step in a phase, firing through `shoot` (null holds fire). */
    update?(ship: Ship, dt: number, shoot: Shoot | null, phase: number): void;
    /** What a bolt's path this step strikes on it first, if anything. */
    strike?(x0: number, y0: number, x1: number, y1: number): Strike | null;
    /** What the ship ramming it within `reach` tiles of a point hits. */
    ram?(x: number, y: number, reach: number): Hit | null;
    /** Its parts as rocket targets. */
    targets?(): Target[];
    /** Poses it `blend` through the last step, adding its blob shadows. */
    draw?(blend: number, shadows: AirShadow[]): void;
    /** Refits screen-space motion and tells while paused, given the change in projection of a fixed point. */
    reframe?(dx: number, dy: number, oldWidth: number): void;
    /** Its state for a saved scene, and how to put it back. */
    save?(): unknown;
    restore?(saved: unknown): void;
    /** Removes it. */
    clear?(): void;
}

// The pair is two boss gunships side by side; the air enemies fly, hit and save them.
const pairSize = 2;

/** Stage 1's boss: two gunships that never leave and take three times the bolts. */
export const gunshipPair: Boss = {
    name: "GUNSHIP PAIR",
    enter: direction => { sendGroup("gunship", pairSize, direction, "line", true); },
    left: bossesLeft,
    health: () => bossHitPoints() / (pairSize * gunshipBossHp()),
};

/** The phase a boss is in at its health now: how many of its thresholds it has fallen to. */
export function bossPhase(boss: Boss): number
{
    const health = boss.health();
    return boss.phases?.filter(threshold => health <= threshold).length ?? 0;
}
