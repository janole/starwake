import type { FrameShape } from "./iso.ts";

// A run as a recording: a header, then one stream of records in the order things happened, so it can
// also be cut into batches. A run always starts clean at stage 1, so the start needs no state.
// The header is the format's version and the simulation's, a byte each. Each record is a byte that
// says what it is, then its data (little-endian):
// - below 16, the input of one or more steps: bit 0 fire, bit 1 a rocket launch, bit 2 two signed
//   bytes of steering follow (else it's as before), bit 3 a varint follows, the steps it holds for;
// - 16 the frame changed (portrait, height, HUD top as 16 bits, bottom of play as a float), and 17
//   the same, but the view also moved to keep the ship inside, as on turning a paused phone;
// - 18 how fast the nose turns while firing (a float);
// - 19 a checksum of the state after the step before (32 bits), one a second and one at the end.
// Steps the simulation stands still for (a hit-stop, a pause) take no input and leave no trace.

const formatVersion = 1;
/** Raise this with any change that makes a run play on differently, and with the format's version: older recordings no longer replay, and lose their mark on the top 10. */
const simulationVersion = 2;
const checksumEvery = 60;
const steps = 127;
const bits = { fire: 1, launch: 2, steer: 4, repeat: 8 };
const op = { frame: 16, reframe: 17, turnRate: 18, checksum: 19 };
// The frame heights a run can be played in, in texels; anyone can post a recording, so any other is damage.
const heights = { landscape: [360, 400], portrait: [360, 1000] } as const;

/** What a step of the simulation takes from the player. */
export interface StepInput {
    dx: number;
    dy: number;
    fire: boolean;
    launch: boolean;
    /** How fast the nose turns while firing, in rad/s. */
    turnRate: number;
}

/** One record of a recording. */
export type RunRecord =
    | { kind: "input"; dx: number; dy: number; fire: boolean; launch: boolean; count: number }
    | { kind: "frame" | "reframe"; frame: FrameShape }
    | { kind: "turnRate"; rate: number }
    | { kind: "checksum"; value: number };

/** Rounds a steering axis to what a recording holds; the simulation must only see rounded ones. */
export function roundSteering(axis: number): number
{
    // Adding 0 turns -0 into 0, which steers differently and isn't stored.
    return Math.round(Math.max(-1, Math.min(1, axis)) * steps) / steps + 0;
}

function sameFrame(a: FrameShape | null, b: FrameShape): boolean
{
    return a === b || a !== null && a.portrait === b.portrait && a.height === b.height && a.hudTop === b.hudTop && a.bottom === b.bottom;
}

/** Records a run while it is played. */
export class Recorder
{
    private bytes = new Uint8Array(4096);
    private data = new DataView(this.bytes.buffer);
    private length = 0;
    private taken = 0;
    private frame: FrameShape | null = null;
    private turnRate = -1;
    // The input of the last steps, how many took it, and the steering last written.
    private input = { dx: 0, dy: 0, buttons: 0 };
    private count = 0;
    private written = { dx: 0, dy: 0 };

    constructor()
    {
        this.byte(formatVersion);
        this.byte(simulationVersion);
    }

    /** Takes a step's input and the frame it is played in, before the step runs. */
    step(input: StepInput, frame: FrameShape): void
    {
        this.note(frame);
        if (input.turnRate !== this.turnRate)
        {
            this.flush();
            this.turnRate = input.turnRate;
            this.byte(op.turnRate);
            this.float(input.turnRate);
        }
        const [dx, dy] = [Math.round(input.dx * steps), Math.round(input.dy * steps)];
        const buttons = (input.fire ? bits.fire : 0) | (input.launch ? bits.launch : 0);
        if (dx !== this.input.dx || dy !== this.input.dy || buttons !== this.input.buttons)
        {
            this.flush();
            Object.assign(this.input, { dx, dy, buttons });
        }
        this.count++;
        this.taken++;
    }

    /** Notes that the frame changed between two steps and the view moved to keep the ship inside. */
    reframe(before: FrameShape, after: FrameShape): void
    {
        this.note(before);
        this.flush();
        this.frame = after;
        this.shape(op.reframe, after);
    }

    /** Whether the state after this step wants a checksum. */
    checksumDue(): boolean
    {
        return this.taken % checksumEvery === 0;
    }

    /** Adds a checksum of the state after the last step. */
    checksum(value: number): void
    {
        this.flush();
        this.byte(op.checksum);
        this.reserve(4);
        this.data.setUint32(this.length, value, true);
        this.length += 4;
    }

    /** The recording so far. */
    finish(): Uint8Array<ArrayBuffer>
    {
        this.flush();
        return this.bytes.slice(0, this.length);
    }

    private note(frame: FrameShape): void
    {
        if (sameFrame(this.frame, frame)) {return;}
        this.flush();
        this.frame = frame;
        this.shape(op.frame, frame);
    }

    // Writes the steps held back while their input stayed the same.
    private flush(): void
    {
        if (this.count === 0) {return;}
        const { dx, dy, buttons } = this.input;
        const steered = dx !== this.written.dx || dy !== this.written.dy;
        this.byte(buttons | (steered ? bits.steer : 0) | (this.count > 1 ? bits.repeat : 0));
        if (steered)
        {
            this.byte(dx);
            this.byte(dy);
            Object.assign(this.written, { dx, dy });
        }
        if (this.count > 1)
        {
            let left = this.count;
            for (; left > 127; left >>>= 7) {this.byte(left & 127 | 128);}
            this.byte(left);
        }
        this.count = 0;
    }

    private shape(kind: number, frame: FrameShape): void
    {
        this.byte(kind);
        this.byte(frame.portrait ? 1 : 0);
        this.reserve(4);
        this.data.setUint16(this.length, frame.height, true);
        this.data.setUint16(this.length + 2, frame.hudTop, true);
        this.length += 4;
        this.float(frame.bottom);
    }

    private float(value: number): void
    {
        this.reserve(8);
        this.data.setFloat64(this.length, value, true);
        this.length += 8;
    }

    private byte(value: number): void
    {
        this.reserve(1);
        this.bytes[this.length++] = value;
    }

    private reserve(room: number): void
    {
        if (this.length + room <= this.bytes.length) {return;}
        const larger = new Uint8Array(this.bytes.length * 2);
        larger.set(this.bytes);
        this.bytes = larger;
        this.data = new DataView(larger.buffer);
    }
}

/** Reads a recording record by record; throws on one from another version and on broken bytes. */
export function* readRecording(bytes: Uint8Array): Generator<RunRecord, void>
{
    const data = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let at = 0;
    // Takes a number's bytes, before reading it there.
    const skip = (size: number): number => (at += size) - size;
    if (data.getUint8(skip(1)) !== formatVersion || data.getUint8(skip(1)) !== simulationVersion) {throw new Error("This recording is from another version of the game.");}
    const varint = (): number =>
    {
        let value = 0;
        for (let place = 1; ; place *= 128)
        {
            const byte = data.getUint8(skip(1));
            value += (byte & 127) * place;
            if (byte < 128) {return value;}
        }
    };
    const shape = (): FrameShape =>
    {
        const frame = { portrait: data.getUint8(skip(1)) === 1, height: data.getUint16(skip(2), true), hudTop: data.getUint16(skip(2), true), bottom: data.getFloat64(skip(8), true) };
        const [least, most] = heights[frame.portrait ? "portrait" : "landscape"];
        if (frame.height < least || frame.height > most || frame.hudTop > frame.height || !(frame.bottom > 0 && frame.bottom <= frame.height)) {throw new Error("This recording is damaged.");}
        return frame;
    };
    let [dx, dy] = [0, 0];
    while (at < bytes.length)
    {
        const kind = data.getUint8(skip(1));
        if (kind < op.frame)
        {
            if (kind & bits.steer) {[dx, dy] = [data.getInt8(skip(1)) / steps, data.getInt8(skip(1)) / steps];}
            yield { kind: "input", dx, dy, fire: (kind & bits.fire) !== 0, launch: (kind & bits.launch) !== 0, count: kind & bits.repeat ? varint() : 1 };
        }
        else if (kind === op.frame) {yield { kind: "frame", frame: shape() };}
        else if (kind === op.reframe) {yield { kind: "reframe", frame: shape() };}
        else if (kind === op.turnRate) {yield { kind: "turnRate", rate: data.getFloat64(skip(8), true) };}
        else if (kind === op.checksum) {yield { kind: "checksum", value: data.getUint32(skip(4), true) };}
        else {throw new Error("This recording is damaged.");}
    }
}

/** A recording's steps, or null for one that is broken or from another version. */
export function recordingSteps(bytes: Uint8Array): number | null
{
    try
    {
        let count = 0;
        for (const record of readRecording(bytes))
        {
            if (record.kind === "input") {count += record.count;}
        }
        return count;
    }
    catch
    {
        return null;
    }
}

/** What the board keeps beside a recording: the simulation's version and the format it was played in, such as "2-portrait" ("mixed" if a phone was turned on the way). It tells what can be played without loading it. */
export function recordingVersion(bytes: Uint8Array): string
{
    const formats = new Set<string>();
    for (const record of readRecording(bytes))
    {
        if (record.kind === "frame" || record.kind === "reframe") {formats.add(record.frame.portrait ? "portrait" : "landscape");}
    }
    const [format] = formats;
    return `${String(simulationVersion)}-${formats.size === 1 && format ? format : "mixed"}`;
}

/** Whether this build can play a recording kept under this version, played in one format throughout: portrait or landscape. */
export function canReplayIn(version: string, portrait: boolean): boolean
{
    return version === `${String(simulationVersion)}-${portrait ? "portrait" : "landscape"}`;
}

/** Whether this build can play a recording kept under this version. */
export function canReplay(version: string): boolean
{
    return version.startsWith(`${String(simulationVersion)}-`);
}
