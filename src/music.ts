// The soundtrack: a 16-bar synthwave loop in D minor, written here as note data and played by Web
// Audio voices on the music bus. A look-ahead scheduler places each 16th-note step on the audio
// clock (step n sounds at origin + n × step length, so the timing can't drift). The loop is in
// three stems that fade with the fight's threat level: ambient (pads, sub bass, a sparse bell
// melody) always plays, drive (bass pulse, hats) joins when enemies show, and combat (kick, gated
// snare, arpeggio) in a full fight. During a boss fight the combat stem drives harder: a kick on
// every beat and the arpeggio an octave up. Every voice is built once and re-triggered by automation: the
// music's whole budget is 14 oscillators, one noise source and one delay, with no nodes per note.

import { musicOutput } from "./audio.ts";

const bpm = 104;
const stepsPerBar = 16;
const stepTime = 60 / bpm / 4;
// Steps are scheduled this far ahead of the audio clock, in seconds; the first sounds after `lead`.
const lookAhead = 0.25;
const lead = 0.1;
// A stem fades fully in or out over a bar and a half.
const fadeTime = 1.5 * stepsPerBar * stepTime;
// The threat levels between which the drive and combat stems fade in.
const driveRange = [0.08, 0.28] as const;
const combatRange = [0.45, 0.7] as const;

/** The layers of the loop, each with a level from 0 to 1. */
export type Stem = "ambient" | "drive" | "combat";

// A bar's chord: the four pad notes and the bass root, as MIDI notes.
interface Chord {
    pad: readonly [number, number, number, number];
    root: number;
}

const dm9: Chord = { pad: [50, 57, 64, 65], root: 38 };
const bbMaj7: Chord = { pad: [46, 53, 57, 62], root: 34 };
const gm7: Chord = { pad: [43, 53, 58, 62], root: 31 };
const aSus: Chord = { pad: [45, 52, 57, 62], root: 33 };
const aMajor: Chord = { pad: [45, 52, 57, 61], root: 33 };
const fMaj7: Chord = { pad: [41, 52, 57, 60], root: 29 };
const cMajor: Chord = { pad: [48, 52, 55, 64], root: 36 };
const bars: readonly Chord[] = [dm9, dm9, bbMaj7, bbMaj7, gm7, gm7, aSus, aMajor, dm9, dm9, fMaj7, fMaj7, bbMaj7, bbMaj7, cMajor, aMajor];

// The bell melody: for each bar, [step, MIDI note] pairs.
const melody: readonly (readonly (readonly [number, number])[])[] = [
    [[0, 69], [6, 74], [12, 76]], [[0, 77]], [[0, 74], [8, 69]], [[4, 65]],
    [[0, 70], [6, 74], [12, 77]], [[0, 79]], [[0, 76], [8, 74]], [[0, 73]],
    [[0, 74], [6, 77], [12, 81]], [[0, 79], [8, 77]], [[0, 76], [8, 72]], [[4, 69]],
    [[0, 74], [6, 77], [12, 81]], [[0, 82], [8, 81]], [[0, 79], [8, 76]], [[0, 76], [8, 73]],
];
// The stings, each over the loop restarted on D minor: game over a falling D minor phrase on the
// bell, a stage clear a rising one that lands on D major.
type Phrase = readonly (readonly [number, number])[];
const overPhrase: Phrase = [[0, 74], [3, 69], [6, 65], [9, 62]];
const clearPhrase: Phrase = [[0, 69], [2, 74], [4, 78], [6, 81], [10, 86]];
const stingSteps = 2 * stepsPerBar;

// Per 16th step: the bass's octave jumps (semitones over the root), the arpeggio's walk through
// the chord (pad note index, +4 for each octave up), and the drum hits (0 is a rest).
const bassLine = [0, 0, 12, 0, 0, 0, 12, 0, 0, 0, 12, 0, 0, 12, 0, 12];
const arpLine = [0, 2, 1, 3, 4, 3, 2, 1, 0, 2, 1, 3, 4, 3, 5, 3];
const kickLine = [1, 0, 0, 0, 0, 0, 0, 0, 1, 0, 1, 0, 0, 0, 0, 0];
const bossKickLine = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 0];
const snareLine = [0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0];
// Every fourth bar ends on a short snare fill.
const snareFill = [0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0.6, 0.8];
const hatLine = [0.5, 0.25, 1, 0.25, 0.5, 0.25, 1, 0.25, 0.5, 0.25, 1, 0.25, 0.5, 0.25, 1, 0.25];
// The open hat, on the last off-beat of every second bar.
const openHatStep = 14;

// Voice levels before the stems; the music bus sets the level of the whole soundtrack.
const padLevel = 0.045;
const subLevel = 0.09;
const bellLevel = 0.1;
const bassLevel = 0.2;
const hatLevel = 0.1;
const kickLevel = 0.42;
const snareLevel = 0.2;
const arpLevel = 0.13;
// Each kick pulls the pads and the bass down by this much, as a sidechain compressor would.
const pump = 0.45;

interface Rig {
    context: AudioContext;
    stems: Record<Stem, { out: GainNode; send: GainNode }>;
    /** The eight pad saws, two detuned ones per chord note. */
    pads: OscillatorNode[];
    padAmp: GainNode;
    pumps: GainNode[];
    sub: OscillatorNode;
    bell: OscillatorNode;
    bellAmp: GainNode;
    bass: OscillatorNode;
    bassFilter: BiquadFilterNode;
    bassAmp: GainNode;
    hatAmp: GainNode;
    kick: OscillatorNode;
    kickAmp: GainNode;
    snareAmp: GainNode;
    snareTone: OscillatorNode;
    snareToneAmp: GainNode;
    arp: OscillatorNode;
    arpFilter: BiquadFilterNode;
    arpAmp: GainNode;
}

const levels: Record<Stem, number> = { ambient: 1, drive: 0, combat: 0 };
let rig: Rig | null = null;
// The audio time of step 0, the next step to schedule, and the step the loop last (re)started on.
let origin = 0;
let nextStep = 0;
let loopStart = 0;
// The bar whose chord the pads hold, the step a sting started on, whether one is asked for and
// which, and whether the boss variation plays.
let chordBar = -1;
let stingStart = -stingSteps;
let stingDue = false;
let sting: Phrase = overPhrase;
let boss = false;

const hertz = (note: number): number => 440 * 2 ** ((note - 69) / 12);

// Builds every voice, silent, and wires them through the stems into the music bus and the delay.
function build(context: AudioContext, bus: GainNode, noiseBuffer: AudioBuffer): Rig
{
    const gain = (value: number, ...to: AudioNode[]): GainNode =>
    {
        const node = new GainNode(context, { gain: value });
        for (const next of to) {node.connect(next);}
        return node;
    };
    const filter = (type: BiquadFilterType, frequency: number, q: number, to: AudioNode): BiquadFilterNode =>
    {
        const node = new BiquadFilterNode(context, { type, frequency, Q: q });
        node.connect(to);
        return node;
    };
    const osc = (type: OscillatorType, note: number, to: AudioNode, detune = 0): OscillatorNode =>
    {
        const node = new OscillatorNode(context, { type, frequency: hertz(note), detune });
        node.connect(to);
        node.start();
        return node;
    };
    const pan = (value: number, to: AudioNode): StereoPannerNode =>
    {
        const node = new StereoPannerNode(context, { pan: value });
        node.connect(to);
        return node;
    };

    // A dotted-eighth feedback delay, darkened on each repeat, for space.
    const delay = new DelayNode(context, { delayTime: stepTime * 3, maxDelayTime: 1 });
    const echo = filter("lowpass", 2400, 0.5, delay);
    delay.connect(gain(0.42, echo));
    delay.connect(gain(0.5, bus));
    const stem = (level: number): { out: GainNode; send: GainNode } => ({ out: gain(level, bus), send: gain(level, echo) });
    const stems = { ambient: stem(0), drive: stem(0), combat: stem(0) };

    // Ambient: wide detuned saw pads, one of each pair to either side, through lowpass filters
    // that a slow oscillator opens and closes in opposite directions; a sub bass; a bell.
    const ambientPump = gain(1, stems.ambient.out);
    const padAmp = gain(padLevel, ambientPump);
    const left = filter("lowpass", 1000, 1.2, pan(-0.6, padAmp));
    const right = filter("lowpass", 1000, 1.2, pan(0.6, padAmp));
    const sweep = new OscillatorNode(context, { frequency: 0.06 });
    sweep.connect(gain(450)).connect(left.frequency);
    sweep.connect(gain(-450)).connect(right.frequency);
    sweep.start();
    const first = bars[0] ?? dm9;
    const pads = first.pad.flatMap((note, i) => [osc("sawtooth", note, left, -8 - i * 2), osc("sawtooth", note, right, 8 + i * 2)]);
    const sub = osc("triangle", first.root, filter("lowpass", 160, 0.7, gain(subLevel, ambientPump)));
    const bellAmp = gain(0, stems.ambient.out, gain(0.6, stems.ambient.send));
    const bell = osc("triangle", 69, bellAmp);

    // Drive: a plucked saw bass and hats cut from noise.
    const drivePump = gain(1, stems.drive.out);
    const bassAmp = gain(0, drivePump);
    const bassFilter = filter("lowpass", 400, 4, bassAmp);
    const bass = osc("sawtooth", first.root, bassFilter);
    const noise = new AudioBufferSourceNode(context, { buffer: noiseBuffer, loop: true });
    noise.start();
    const hatAmp = gain(0, pan(0.25, stems.drive.out));
    noise.connect(filter("highpass", 7500, 0.7, hatAmp));

    // Combat: a sine kick, a gated noise snare with a short tone under it, and a saw arpeggio.
    const kickAmp = gain(0, stems.combat.out);
    const kick = osc("sine", 33, kickAmp);
    const snareAmp = gain(0, stems.combat.out, gain(0.2, stems.combat.send));
    noise.connect(filter("bandpass", 1700, 0.6, snareAmp));
    const snareToneAmp = gain(0, stems.combat.out);
    const snareTone = osc("triangle", 55, snareToneAmp);
    const arpAmp = gain(0, pan(-0.25, stems.combat.out), gain(0.45, stems.combat.send));
    const arpFilter = filter("lowpass", 2000, 3, arpAmp);
    const arp = osc("sawtooth", 62, arpFilter);

    return { context, stems, pads, padAmp, pumps: [ambientPump, drivePump], sub, bell, bellAmp, bass, bassFilter, bassAmp, hatAmp, kick, kickAmp, snareAmp, snareTone, snareToneAmp, arp, arpFilter, arpAmp };
}

// Re-triggers a voice: its level heads for `peak` at `time`, then dies away after `hold`. Targets
// start from wherever the level is, so a note cutting the last one off doesn't click.
function strike(amp: GainNode, time: number, peak: number, hold: number, decay: number, attack = 0.003): void
{
    amp.gain.setTargetAtTime(peak, time, attack);
    amp.gain.setTargetAtTime(0, time + hold, decay);
}

// The ambient stem's step: the pads glide to each bar's chord and swell back in (checked on
// every step, so a chord isn't missed when steps were skipped), and the bell plays the melody or
// the sting.
function scheduleAmbient(voices: Rig, step: number, time: number, barIndex: number, beat: number, chord: Chord): void
{
    if (barIndex !== chordBar)
    {
        chordBar = barIndex;
        voices.pads.forEach((pad, i) => { pad.frequency.setTargetAtTime(hertz(chord.pad[Math.floor(i / 2)] ?? chord.root), time, 0.06); });
        voices.sub.frequency.setTargetAtTime(hertz(chord.root), time, 0.04);
        voices.padAmp.gain.setTargetAtTime(padLevel * 0.6, time, 0.04);
        voices.padAmp.gain.setTargetAtTime(padLevel, time + 0.12, 0.5);
    }
    const sinceSting = step - stingStart;
    const inSting = sinceSting < stingSteps;
    const phrase = sinceSting < stepsPerBar ? sting : [];
    const note = (inSting ? phrase : melody[barIndex] ?? []).find(([at]) => at === beat);
    if (!note) {return;}
    voices.bell.frequency.setValueAtTime(hertz(note[1]), time);
    strike(voices.bellAmp, time, bellLevel * (inSting ? 2 : 1), 0.05, inSting ? 0.5 : 0.35, 0.008);
}

function scheduleDrive(voices: Rig, time: number, barIndex: number, beat: number, chord: Chord): void
{
    const accent = beat % 2 === 0 ? 1 : 0.7;
    voices.bass.frequency.setValueAtTime(hertz(chord.root + (bassLine[beat] ?? 0)), time);
    voices.bassFilter.frequency.setValueAtTime(1500 * accent, time);
    voices.bassFilter.frequency.exponentialRampToValueAtTime(320, time + 0.11);
    strike(voices.bassAmp, time, bassLevel * accent, 0.07, 0.03);
    const open = beat === openHatStep && barIndex % 2 === 1;
    strike(voices.hatAmp, time, hatLevel * (hatLine[beat] ?? 0), 0.005, open ? 0.07 : 0.012, 0.001);
}

function scheduleCombat(voices: Rig, time: number, barIndex: number, beat: number, chord: Chord): void
{
    if ((boss ? bossKickLine : kickLine)[beat])
    {
        voices.kick.frequency.setValueAtTime(150, time);
        voices.kick.frequency.exponentialRampToValueAtTime(44, time + 0.11);
        strike(voices.kickAmp, time, kickLevel, 0.09, 0.05, 0.002);
        for (const node of voices.pumps)
        {
            node.gain.setTargetAtTime(1 - pump * levels.combat, time, 0.008);
            node.gain.setTargetAtTime(1, time + 0.06, 0.1);
        }
    }
    const snare = (barIndex % 4 === 3 ? snareFill : snareLine)[beat] ?? 0;
    if (snare)
    {
        // Gated: the noise holds, then is cut short.
        strike(voices.snareAmp, time, snareLevel * snare, 0.13, 0.012, 0.002);
        voices.snareTone.frequency.setValueAtTime(210, time);
        voices.snareTone.frequency.exponentialRampToValueAtTime(140, time + 0.08);
        strike(voices.snareToneAmp, time, snareLevel * snare * 0.8, 0.03, 0.03, 0.002);
    }
    const walk = arpLine[beat] ?? 0;
    voices.arp.frequency.setValueAtTime(hertz((chord.pad[walk % 4] ?? chord.root) + (boss ? 24 : 12) + 12 * Math.floor(walk / 4)), time);
    voices.arpFilter.frequency.setValueAtTime(3200, time);
    voices.arpFilter.frequency.exponentialRampToValueAtTime(900, time + 0.1);
    strike(voices.arpAmp, time, arpLevel, 0.06, 0.04);
}

// Schedules everything that sounds on one 16th step, at its audio time; silent stems are skipped.
function scheduleStep(voices: Rig, step: number, time: number): void
{
    const position = step - loopStart;
    const barIndex = Math.floor(position / stepsPerBar) % bars.length;
    const beat = position % stepsPerBar;
    const chord = bars[barIndex] ?? dm9;
    scheduleAmbient(voices, step, time, barIndex, beat, chord);
    if (levels.drive > 0) {scheduleDrive(voices, time, barIndex, beat, chord);}
    if (levels.combat > 0) {scheduleCombat(voices, time, barIndex, beat, chord);}
}

/**
 * Keeps the soundtrack scheduled a moment ahead of the audio clock; call it with every drawn frame. It
 * starts with the audio, on the first key press. After a stall it skips the missed steps and
 * carries on in time.
 */
export function scheduleMusic(): void
{
    if (!rig)
    {
        const output = musicOutput();
        if (!output) {return;}
        rig = build(output.context, output.bus, output.noise);
        origin = output.context.currentTime + lead;
        for (const stem of ["ambient", "drive", "combat"] as const) {setStem(rig, stem, 0.8);}
    }
    const now = rig.context.currentTime;
    nextStep = Math.max(nextStep, Math.ceil((now - origin) / stepTime));
    while (origin + nextStep * stepTime < now + lookAhead)
    {
        if (stingDue)
        {
            stingDue = false;
            loopStart = nextStep;
            stingStart = nextStep;
        }
        scheduleStep(rig, nextStep, origin + nextStep * stepTime);
        nextStep++;
    }
}

function setStem(voices: Rig, stem: Stem, glide: number): void
{
    const level = levels[stem] ** 2;
    const now = voices.context.currentTime;
    voices.stems[stem].out.gain.setTargetAtTime(level, now, glide);
    voices.stems[stem].send.gain.setTargetAtTime(level, now, glide);
}

/**
 * Fades the stems after the fight's threat level (0 to 1), one simulation step at a time: the
 * drive stem comes in at a low threat and the combat stem at a high one, each over a bar or two.
 */
export function followThreat(threat: number, dt: number): void
{
    const wanted = { drive: driveRange, combat: combatRange };
    for (const stem of ["drive", "combat"] as const)
    {
        const [low, high] = wanted[stem];
        const target = Math.max(0, Math.min(1, (threat - low) / (high - low)));
        const level = levels[stem];
        if (level === target) {continue;}
        levels[stem] = level + Math.max(-dt / fadeTime, Math.min(dt / fadeTime, target - level));
        if (rig) {setStem(rig, stem, 0.03);}
    }
}

/** Plays the game over sting: the loop restarts on its home chord under a falling phrase. */
export function gameOverSting(): void
{
    sting = overPhrase;
    stingDue = rig !== null;
}

/** Plays the stage clear sting: the loop restarts on its home chord under a rising phrase. */
export function stageClearSting(): void
{
    sting = clearPhrase;
    stingDue = rig !== null;
}

/** Switches the combat stem's boss variation on or off. */
export function setBossMusic(on: boolean): void
{
    boss = on;
}

/** The loop bar now sounding, the 16th steps played since the music started, and each stem's level. */
export function musicState(): { bar: number; step: number; stems: Readonly<Record<Stem, number>> }
{
    const step = rig ? Math.max(0, Math.floor((rig.context.currentTime - origin) / stepTime)) : 0;
    return { bar: Math.floor(Math.max(0, step - loopStart) / stepsPerBar) % bars.length, step, stems: { ...levels } };
}
