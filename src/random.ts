import { hash } from "./world.ts";

// The simulation never calls Math.random: spawns and spreads draw from seeded streams on the
// world's hash, and every run starts them afresh, so a run replays exactly.

const streams: { draws: number }[] = [];

/** A deterministic stream of numbers in [0, 1); each salt is its own stream. */
export function seeded(salt: number): () => number
{
    const stream = { draws: 0 };
    streams.push(stream);
    return () => hash(stream.draws++, 0, salt);
}

/** Starts every stream afresh, for a new run. */
export function resetStreams(): void
{
    for (const stream of streams) {stream.draws = 0;}
}

/** How many numbers each stream has given so far. */
export function streamDraws(): number[]
{
    return streams.map(stream => stream.draws);
}
