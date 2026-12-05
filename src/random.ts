import { hash } from "./world.ts";

// The simulation never calls Math.random: spawns and spreads draw from seeded streams on the
// world's hash, so a run replays exactly.

/** A deterministic stream of numbers in [0, 1); each salt is its own stream. */
export function seeded(salt: number): () => number
{
    let draw = 0;
    return () => hash(draw++, 0, salt);
}
