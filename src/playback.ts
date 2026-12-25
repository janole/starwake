import type { FrameShape } from "./iso.ts";
import type { RunRecord, StepInput } from "./recording.ts";
import { readRecording } from "./recording.ts";

/** What a playback did: the steps it ran, the checksums that matched and the step after which the first one differed, if any. */
export interface PlaybackResult {
    steps: number;
    checksums: number;
    differsAt: number | null;
}

/** What a playback needs from the frame loop: to change the frame (moving the view along, if `reframe`) and the state's checksum. */
export interface PlaybackHost {
    setFrame(frame: FrameShape, reframe: boolean): void;
    checksum(): number;
}

/** Feeds a recording to the simulation in place of the player: call `advance` once the run has started and after every step. */
export class Playback
{
    readonly result: PlaybackResult = { steps: 0, checksums: 0, differsAt: null };
    /** Whether the recording is over, or stopped at a checksum that differed. */
    done = false;
    private readonly host: PlaybackHost;
    private readonly records: Generator<RunRecord, void>;
    private readonly input: StepInput = { dx: 0, dy: 0, fire: false, launch: false, turnRate: 0 };
    // Steps the input still holds for.
    private left = 0;

    constructor(recording: Uint8Array, host: PlaybackHost)
    {
        this.host = host;
        this.records = readRecording(recording);
    }

    /** The input of the step about to run; none once the recording is over. */
    next(): StepInput
    {
        if (this.done) {return { ...this.input, dx: 0, dy: 0, fire: false, launch: false };}
        this.left--;
        this.result.steps++;
        return this.input;
    }

    /** Applies everything recorded up to the next step. */
    advance(): void
    {
        while (this.left === 0 && !this.done)
        {
            const record = this.records.next();
            if (record.done) {this.done = true;}
            else {this.apply(record.value);}
        }
    }

    private apply(record: RunRecord): void
    {
        if (record.kind === "input")
        {
            this.left = record.count;
            Object.assign(this.input, { dx: record.dx, dy: record.dy, fire: record.fire, launch: record.launch });
        }
        else if (record.kind === "turnRate") {this.input.turnRate = record.rate;}
        else if (record.kind !== "checksum") {this.host.setFrame(record.frame, record.kind === "reframe");}
        else if (record.value === this.host.checksum()) {this.result.checksums++;}
        else
        {
            this.result.differsAt = this.result.steps;
            this.done = true;
        }
    }
}
