import { bugStates, saveBugs } from "./bugs.ts";
import { saveCrates } from "./crates.ts";
import { saveEnemies } from "./enemies.ts";
import { saveEnemyShots } from "./enemy-shots.ts";
import { saveRun } from "./game.ts";
import { camera } from "./iso.ts";
import { streamDraws } from "./random.ts";
import { saveRockets } from "./rockets.ts";
import { saveShots } from "./shots.ts";
import { saveStage } from "./stage.ts";
import { saveTurrets, turretStates } from "./turrets.ts";

// One number for the simulation's whole state, to tell whether a replay still matches its run.
// Every number counts to its last bit, since a run drifts apart from the smallest difference.

const float = new Float64Array(1);
const words = new Uint32Array(float.buffer);
let sum = 0;

// Murmur3's mixing step.
function mix(word: number): void
{
    const k = Math.imul(word, 0xcc9e2d51);
    sum ^= Math.imul(k << 15 | k >>> 17, 0x1b873593);
    sum = Math.imul(sum << 13 | sum >>> 19, 5) + 0xe6546b64 | 0;
}

function mixNumber(value: number): void
{
    // Adding 0 turns -0 into 0, as storing a state as JSON does.
    float[0] = value + 0;
    mix(words[0] ?? 0);
    mix(words[1] ?? 0);
}

// Walks plain data; fields that are undefined count as missing.
function walk(value: unknown): void
{
    if (typeof value === "number") {mixNumber(value);}
    else if (typeof value === "boolean") {mix(value ? 1 : 2);}
    else if (typeof value === "string")
    {
        mix(value.length);
        for (let i = 0; i < value.length; i++) {mix(value.charCodeAt(i));}
    }
    else if (value === null) {mix(3);}
    else if (Array.isArray(value))
    {
        mix(value.length);
        for (const item of value) {walk(item);}
    }
    else if (typeof value === "object")
    {
        for (const item of Object.values(value)) {walk(item);}
    }
}

/** A checksum of the whole simulation: every play module's state and the random streams, with the frame loop's own parts in `loop`. */
export function stateChecksum(loop: object): number
{
    sum = 0;
    walk(loop);
    walk([camera.x, camera.y]);
    // Whether it's a new high score depends on the player's browser, not on the run.
    walk({ ...saveRun(), newBest: false });
    walk([saveEnemies(), saveEnemyShots(), saveTurrets(), turretStates(), saveBugs(), bugStates(), saveShots(), saveRockets(), saveCrates(), saveStage()]);
    walk(streamDraws());
    return sum >>> 0;
}
