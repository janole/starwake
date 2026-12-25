import { canReplayIn, recordingSteps } from "./recording.ts";
import type { Standing } from "./scores.ts";
import { loadRecording } from "./scores.ts";
import { boardRuns } from "./title-board.ts";

// Which run plays behind the title: the best on the shared top 10 recorded in the screen's own
// format, so it never needs bars. It loads in the background, and not at all when the browser asks
// to save data; until it's here, and without one, the title flight stays. The frame loop plays it
// (see main.ts), dimmed and without its HUD, and starts it again after its end.

/** A run of the top 10 with its recording, ready to play. */
export interface LoadedRun {
    run: Standing;
    bytes: Uint8Array;
}

/** Steps of the fade to dark or back between the title flight and a run, and between two rounds of one. */
export const cutSteps = 36;

// The recording loaded last and the one on its way, by id.
let ready: { id: string; bytes: Uint8Array } | null = null;
let loading = "";
// Recordings that didn't load or didn't play right, passed over until the board loads again.
const dropped = new Set<string>();
let board: readonly Standing[] = [];

function savesData(): boolean
{
    const connection = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
    return connection?.saveData === true || matchMedia("(prefers-reduced-data: reduce)").matches;
}

/** The run to play behind the title in this format, or null while there is none; asked every step, it loads what it needs. */
export function titleRun(portrait: boolean): LoadedRun | null
{
    if (board !== boardRuns())
    {
        board = boardRuns();
        dropped.clear();
    }
    const run = board.find(({ recording }) => recording && !dropped.has(recording.id) && canReplayIn(recording.version, portrait));
    if (!run?.recording || savesData()) {return null;}
    const { id } = run.recording;
    if (ready?.id === id) {return { run, bytes: ready.bytes };}
    if (loading !== id) {load(id);}
    return null;
}

function load(id: string): void
{
    loading = id;
    void loadRecording(id).then(bytes =>
    {
        if (bytes && recordingSteps(bytes)) {ready = { id, bytes };}
        else {dropped.add(id);}
        if (loading === id) {loading = "";}
    });
}

/** Passes over a run that came out differently, for the next best one. */
export function dropTitleRun(run: Standing): void
{
    if (run.recording) {dropped.add(run.recording.id);}
}

/** Whose run it is, with its rank and score. */
export function runCredit(run: Standing): string
{
    return `#${String(run.rank)} ${run.name}  ${String(run.score).padStart(6, "0")}`;
}

/** How dark a fade is `steps` into its way to dark, 0 to 1, in the hard steps of the title tour's. */
export function cutCurtain(steps: number): number
{
    return Math.ceil(Math.max(0, Math.min(1, steps / cutSteps)) * 4) / 4;
}
