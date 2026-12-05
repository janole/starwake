// The run's state. For now it only keeps the score: kills and points, which the HUD will show.

let points = 0;
let killCount = 0;

/** Counts a kill worth some points. */
export function addKill(value: number): void
{
    killCount++;
    points += value;
}

/** The points scored this run. */
export function score(): number
{
    return points;
}

/** How many enemies were destroyed this run. */
export function kills(): number
{
    return killCount;
}
