// Every sound is synthesized here with the Web Audio API: no audio files. One context, made on
// the first key press (browsers block audio until a gesture), feeds a master gain (mute) through
// a gentle limiter; an SFX bus and a music bus sit under it. Each effect is a short list of
// sfxr-style voices layered on each other: an oscillator (or a detuned pair) or noise (white or
// grainy), a pitch envelope (slide or note steps), an optional filter sweep, vibrato, bit-crush,
// saturation and flange, and an amplitude envelope. A voice can start late, for a second boom or a sparkle after a sweep,
// and send into one shared reverb for a tail. The soundtrack (music.ts) builds its own voices on
// the music bus.

import { viewHeight, viewWidth, worldToScreen } from "./iso.ts";

type Wave = "square" | "sawtooth" | "triangle" | "sine" | "noise";

interface Voice {
    wave: Wave;
    /** Start pitch in Hz; for noise, 0 is white noise and above 0 holds each value 1/freq s (grainy, 8-bit). */
    freq: number;
    /** Pitch it slides to (exponentially), over `slideTime` seconds or else the whole voice. */
    slideTo?: number;
    slideTime?: number;
    /** Cents: a second oscillator joins, this far below, with the first this far above. */
    detune?: number;
    /** Pitch multipliers, each held for `stepTime` seconds: chimes and jingles. */
    steps?: number[];
    stepTime?: number;
    /** A random spread of the pitch and the filter, as a fraction either way. */
    jitter?: number;
    filter?: { type: BiquadFilterType; freq: number; sweepTo?: number; q?: number };
    vibrato?: { rate: number; depth: number };
    /** Bits left after crushing: fewer is harsher. */
    crush?: number;
    /** A copy delayed by `from`→`to` ms mixed back in: a sweeping comb, sfxr's "phaser". */
    flange?: { from: number; to: number; mix: number };
    /** Saturation after the filter: 1 barely warms, 6 is close to clipping. */
    drive?: number;
    /** How much of the voice also goes into the reverb. */
    space?: number;
    /** Seconds before the voice starts, to layer it behind the others. */
    delay?: number;
    attack: number;
    hold: number;
    release: number;
    volume: number;
}

/** The sound effects the game plays. */
export type Effect = keyof typeof effects;

// The soundtrack is in D minor; the pitched effects sit on its D and A.
const noteD6 = 1174.66;

const effects = {
    // Plays ten times a second: a square dive through a sweeping flange, the classic retro laser.
    shot: [{ wave: "square", freq: 1400, slideTo: 380, slideTime: 0.08, jitter: 0.05, flange: { from: 0.4, to: 5, mix: 0.9 }, filter: { type: "lowpass", freq: 5500, sweepTo: 2000 }, attack: 0.001, hold: 0.01, release: 0.075, volume: 0.045 }],
    // Lower than the player's, but it warns, so it snarls and cuts through.
    enemyShot: [
        { wave: "square", freq: 420, slideTo: 170, detune: 14, vibrato: { rate: 34, depth: 40 }, filter: { type: "lowpass", freq: 2600, sweepTo: 900, q: 3 }, space: 0.25, attack: 0.004, hold: 0.05, release: 0.22, volume: 0.16 },
        { wave: "triangle", freq: 210, slideTo: 85, attack: 0.004, hold: 0.05, release: 0.2, volume: 0.14 },
    ],
    // A micro explosion: a short grainy crackle over a small low puff, clearly smaller than a kill.
    hit: [
        { wave: "noise", freq: 3200, slideTo: 380, slideTime: 0.06, jitter: 0.15, drive: 2, attack: 0.001, hold: 0.012, release: 0.11, volume: 0.15 },
        { wave: "sine", freq: 150, slideTo: 70, slideTime: 0.05, attack: 0.002, hold: 0.01, release: 0.07, volume: 0.12 },
    ],
    // A rocket pair leaves the wings: a breathy whoosh rising through a band, over a short low kick.
    rocketLaunch: [
        { wave: "noise", freq: 0, filter: { type: "bandpass", freq: 500, sweepTo: 3600, q: 3 }, jitter: 0.1, space: 0.25, attack: 0.02, hold: 0.12, release: 0.22, volume: 0.32 },
        { wave: "sawtooth", freq: 140, slideTo: 60, filter: { type: "lowpass", freq: 900 }, attack: 0.002, hold: 0.03, release: 0.1, volume: 0.12 },
    ],
    // A rocket bursting: a sharp crack and a punchy low thud, between a bolt's hit and a kill.
    rocketBlast: [
        { wave: "noise", freq: 2400, slideTo: 300, jitter: 0.15, drive: 3, space: 0.3, attack: 0.001, hold: 0.03, release: 0.3, volume: 0.24 },
        { wave: "sine", freq: 120, slideTo: 40, slideTime: 0.1, drive: 2, attack: 0.002, hold: 0.03, release: 0.25, volume: 0.32 },
    ],
    // Z on an empty rack: a dry mechanical click, no reverb.
    rocketEmpty: [
        { wave: "square", freq: 1800, slideTo: 900, slideTime: 0.01, filter: { type: "highpass", freq: 900 }, attack: 0.001, hold: 0.004, release: 0.02, volume: 0.12 },
        { wave: "noise", freq: 0, filter: { type: "bandpass", freq: 3000, q: 4 }, delay: 0.035, attack: 0.001, hold: 0.003, release: 0.02, volume: 0.14 },
    ],
    // A bug spits: a wet hiss through a narrow band sweeping down, over a gulp that wobbles.
    spit: [
        { wave: "noise", freq: 0, filter: { type: "bandpass", freq: 2600, sweepTo: 700, q: 5 }, jitter: 0.1, space: 0.2, attack: 0.004, hold: 0.04, release: 0.16, volume: 0.3 },
        { wave: "sine", freq: 520, slideTo: 160, vibrato: { rate: 28, depth: 60 }, attack: 0.003, hold: 0.03, release: 0.12, volume: 0.14 },
    ],
    // A bolt into a bug's shell: a soft squelch that pops down in pitch, nothing metal in it.
    squelch: [
        { wave: "noise", freq: 0, filter: { type: "bandpass", freq: 1500, sweepTo: 350, q: 7 }, jitter: 0.15, attack: 0.002, hold: 0.02, release: 0.09, volume: 0.3 },
        { wave: "sine", freq: 340, slideTo: 110, slideTime: 0.06, drive: 2, attack: 0.002, hold: 0.015, release: 0.07, volume: 0.16 },
    ],
    // A bug bursting: a fat wet splat whose band closes like a mouth, a low plop, and drips after.
    splat: [
        { wave: "noise", freq: 0, filter: { type: "bandpass", freq: 1800, sweepTo: 220, q: 4 }, drive: 2, space: 0.3, attack: 0.002, hold: 0.06, release: 0.3, volume: 0.42 },
        { wave: "sine", freq: 180, slideTo: 45, slideTime: 0.12, drive: 2, attack: 0.002, hold: 0.04, release: 0.25, volume: 0.32 },
        { wave: "sine", freq: 900, steps: [1, 0.7, 1.2], stepTime: 0.06, space: 0.4, delay: 0.14, attack: 0.002, hold: 0.12, release: 0.12, volume: 0.06 },
    ],
    // A grainy driven burst, a second crackle a beat later as the pieces fly, and a low tail.
    explosion: [
        { wave: "noise", freq: 3000, slideTo: 200, jitter: 0.15, drive: 3, space: 0.35, attack: 0.001, hold: 0.04, release: 0.6, volume: 0.25 },
        { wave: "noise", freq: 0, jitter: 0.2, filter: { type: "lowpass", freq: 3000, sweepTo: 250 }, space: 0.3, delay: 0.09, attack: 0.003, hold: 0.04, release: 0.45, volume: 0.22 },
        { wave: "sine", freq: 80, slideTo: 30, attack: 0.003, hold: 0.04, release: 0.4, volume: 0.35 },
    ],
    bigExplosion: [
        { wave: "noise", freq: 0, filter: { type: "highpass", freq: 1800 }, attack: 0.001, hold: 0.02, release: 0.09, volume: 0.35 },
        { wave: "noise", freq: 0, filter: { type: "lowpass", freq: 3800, sweepTo: 70, q: 1 }, drive: 4, space: 0.7, attack: 0.003, hold: 0.2, release: 1.5, volume: 0.42 },
        { wave: "sine", freq: 150, slideTo: 32, slideTime: 0.18, drive: 3, attack: 0.002, hold: 0.08, release: 0.9, volume: 0.55 },
        { wave: "sine", freq: 52, slideTo: 26, attack: 0.01, hold: 0.25, release: 1.4, volume: 0.4 },
        { wave: "noise", freq: 0, filter: { type: "lowpass", freq: 1200, sweepTo: 60 }, drive: 5, space: 0.6, delay: 0.22, attack: 0.005, hold: 0.1, release: 1.2, volume: 0.3 },
    ],
    // Harsh and distorted over a body blow, so a hit on the ship can't be mistaken for anything else.
    playerHit: [
        { wave: "square", freq: 300, slideTo: 90, slideTime: 0.12, detune: 30, crush: 2, space: 0.3, attack: 0.001, hold: 0.08, release: 0.16, volume: 0.24 },
        { wave: "noise", freq: 0, filter: { type: "highpass", freq: 1800 }, attack: 0.001, hold: 0.02, release: 0.1, volume: 0.2 },
        { wave: "sine", freq: 180, slideTo: 50, slideTime: 0.06, drive: 3, attack: 0.001, hold: 0.02, release: 0.18, volume: 0.4 },
    ],
    // The ship winding down under its explosion.
    death: [{ wave: "sawtooth", freq: 880, slideTo: 40, detune: 25, vibrato: { rate: 9, depth: 30 }, filter: { type: "lowpass", freq: 3500, sweepTo: 200, q: 4 }, space: 0.5, attack: 0.002, hold: 0.15, release: 1, volume: 0.2 }],
    // A filter opening on a rising sweep, then a sparkle as the ship arrives.
    respawn: [
        { wave: "sawtooth", freq: 110, slideTo: 880, detune: 18, filter: { type: "lowpass", freq: 500, sweepTo: 6000, q: 5 }, space: 0.5, attack: 0.05, hold: 0.3, release: 0.25, volume: 0.14 },
        { wave: "triangle", freq: noteD6, steps: [1, 1.5, 2], stepTime: 0.05, space: 0.6, delay: 0.38, attack: 0.002, hold: 0.12, release: 0.3, volume: 0.1 },
    ],
    // A crate taken: a bright arpeggio up the D major chord, over a soft rising blip.
    pickup: [
        { wave: "square", freq: noteD6 / 2, steps: [1, 1.26, 1.5, 2], stepTime: 0.045, detune: 8, filter: { type: "lowpass", freq: 5000 }, space: 0.4, attack: 0.002, hold: 0.17, release: 0.25, volume: 0.1 },
        { wave: "triangle", freq: 440, slideTo: 1760, slideTime: 0.12, attack: 0.002, hold: 0.06, release: 0.1, volume: 0.1 },
    ],
    // A soft bell just after the kill's crack.
    chime: [{ wave: "triangle", freq: noteD6, steps: [1, 1.5], stepTime: 0.07, space: 0.5, delay: 0.05, attack: 0.002, hold: 0.09, release: 0.35, volume: 0.07 }],
    confirm: [{ wave: "square", freq: noteD6 / 2, steps: [1, 1.5, 2], stepTime: 0.055, detune: 8, filter: { type: "lowpass", freq: 3500 }, space: 0.4, attack: 0.002, hold: 0.13, release: 0.22, volume: 0.12 }],
    // A stage begins: a bright two-note call up a fifth, doubled an octave down.
    stageStart: [
        { wave: "square", freq: noteD6 / 2, steps: [1, 1.5, 1.5, 2], stepTime: 0.12, detune: 10, filter: { type: "lowpass", freq: 4000 }, space: 0.5, attack: 0.004, hold: 0.42, release: 0.4, volume: 0.12 },
        { wave: "triangle", freq: noteD6 / 4, steps: [1, 1.5, 1.5, 2], stepTime: 0.12, attack: 0.004, hold: 0.42, release: 0.4, volume: 0.14 },
    ],
    // A boss is coming: a two-tone siren wailing under the blinking WARNING, about 2 s.
    warning: [
        { wave: "square", freq: 660, steps: [1, 0.75, 1, 0.75, 1, 0.75, 1, 0.75], stepTime: 0.24, detune: 12, vibrato: { rate: 6, depth: 25 }, filter: { type: "lowpass", freq: 2400 }, space: 0.4, attack: 0.01, hold: 1.85, release: 0.25, volume: 0.1 },
        { wave: "sawtooth", freq: 330, steps: [1, 0.75, 1, 0.75, 1, 0.75, 1, 0.75], stepTime: 0.24, filter: { type: "lowpass", freq: 900 }, attack: 0.01, hold: 1.85, release: 0.25, volume: 0.1 },
    ],
    // A boss down: a jingle up the D major chord, with a sparkle on top.
    stageClear: [
        { wave: "square", freq: noteD6 / 2, steps: [1, 1.26, 1.5, 2, 1.5, 2], stepTime: 0.1, detune: 8, filter: { type: "lowpass", freq: 4500 }, space: 0.5, attack: 0.003, hold: 0.6, release: 0.5, volume: 0.12 },
        { wave: "triangle", freq: noteD6 / 4, steps: [1, 1.26, 1.5, 2], stepTime: 0.15, attack: 0.003, hold: 0.6, release: 0.5, volume: 0.14 },
        { wave: "triangle", freq: noteD6 * 2, steps: [1, 1.5, 2], stepTime: 0.05, space: 0.7, delay: 0.62, attack: 0.002, hold: 0.12, release: 0.5, volume: 0.07 },
    ],
    // Dry: the context suspends right after it, which would freeze a reverb tail until resume.
    pause: [{ wave: "triangle", freq: noteD6 * 0.75, steps: [1, 2 / 3], stepTime: 0.07, attack: 0.002, hold: 0.1, release: 0.08, volume: 0.16 }],
} satisfies Record<string, Voice[]>;

// Voices sounding at once; at the cap the oldest is cut. An effect doesn't start again within
// `retrigger` seconds, so 10 shots a second and explosion chains don't pile up.
const voiceCap = 24;
const retrigger = 0.03;
// After a pause the context suspends once the pause blip has played.
const suspendDelay = 300;
// The music sits under the effects, and a big explosion pushes it down about 3 dB for a moment.
const musicLevel = 0.35;
const duckLevel = 0.7;
const duckHold = 0.35;
const duckEffect: Effect = "bigExplosion";
const storageKey = "starwake.muted";
// The reverb: seconds until its tail is 60 dB down, how dark it is and how loud it comes back.
const spaceLength = 1.1;
const spaceTone = 3200;
const spaceLevel = 0.5;
// Grainy noise holds each random value this many samples; playback rate then sets the grain.
const grainHold = 32;

interface Playing {
    end: number;
    sources: AudioScheduledSourceNode[];
    amp: GainNode;
}

let context: AudioContext | null = null;
let master: GainNode | null = null;
let sfxBus: GainNode | null = null;
let musicBus: GainNode | null = null;
let noise: AudioBuffer | null = null;
let grainy: AudioBuffer | null = null;
let space: AudioNode | null = null;
const playing: Playing[] = [];
const lastStart = new Map<Effect, number>();
const crushCurves = new Map<number, Float32Array<ArrayBuffer>>();
const driveCurves = new Map<number, Float32Array<ArrayBuffer>>();
let muted = loadMuted();
let effectsOff = false;
let quiet = false;
let suspendTimer = 0;

function loadMuted(): boolean
{
    try
    {
        return localStorage.getItem(storageKey) === "1";
    }
    catch
    {
        return false;
    }
}

function saveMuted(): void
{
    try
    {
        localStorage.setItem(storageKey, muted ? "1" : "0");
    }
    catch
    {
        // Session only.
    }
}

// A small dark room made from a decaying burst of noise; returns the node to send into.
function buildSpace(audio: AudioContext, out: AudioNode): AudioNode
{
    const length = Math.floor(audio.sampleRate * spaceLength);
    const impulse = new AudioBuffer({ numberOfChannels: 2, length, sampleRate: audio.sampleRate });
    for (let channel = 0; channel < 2; channel++)
    {
        const data = impulse.getChannelData(channel);
        for (let i = 0; i < length; i++) {data[i] = (Math.random() * 2 - 1) * Math.exp(-6.9 * i / length);}
    }
    const input = new BiquadFilterNode(audio, { type: "lowpass", frequency: spaceTone });
    input.connect(new ConvolverNode(audio, { buffer: impulse })).connect(new GainNode(audio, { gain: spaceLevel })).connect(out);
    return input;
}

// One second of noise that holds each value for `grainHold` samples, like an 8-bit noise channel.
function buildGrainy(audio: AudioContext): AudioBuffer
{
    const buffer = new AudioBuffer({ length: audio.sampleRate, sampleRate: audio.sampleRate });
    const data = buffer.getChannelData(0);
    let value = 0;
    for (let i = 0; i < data.length; i++)
    {
        if (i % grainHold === 0) {value = Math.random() * 2 - 1;}
        data[i] = value;
    }
    return buffer;
}

/** Builds the audio buses on the first gesture and resumes the context on later ones. */
export function unlock(): void
{
    if (!context)
    {
        context = new AudioContext();
        const limiter = new DynamicsCompressorNode(context, { threshold: -10, knee: 6, ratio: 10, attack: 0.003, release: 0.25 });
        master = new GainNode(context, { gain: muted ? 0 : 1 });
        sfxBus = new GainNode(context, { gain: 0.8 });
        musicBus = new GainNode(context, { gain: musicLevel });
        sfxBus.connect(master);
        musicBus.connect(master);
        master.connect(limiter).connect(context.destination);
        noise = new AudioBuffer({ length: context.sampleRate, sampleRate: context.sampleRate });
        const data = noise.getChannelData(0);
        for (let i = 0; i < data.length; i++) {data[i] = Math.random() * 2 - 1;}
        grainy = buildGrainy(context);
        space = buildSpace(context, sfxBus);
    }
    // Safari can also report an interrupted context after a phone call.
    if (!quiet && context.state !== "running" && context.state !== "closed") {void context.resume();}
}

window.addEventListener("keydown", unlock);
window.addEventListener("pointerdown", unlock);

/** Where the soundtrack plays: the context, its music bus and the shared noise; null before the first key press. */
export function musicOutput(): { context: AudioContext; bus: GainNode; noise: AudioBuffer } | null
{
    return context && musicBus && noise ? { context, bus: musicBus, noise } : null;
}

export function isMuted(): boolean
{
    return muted;
}

/** Mutes or unmutes everything; the choice is kept across reloads where storage allows. */
export function toggleMute(): void
{
    muted = !muted;
    saveMuted();
    if (context && master) {master.gain.setTargetAtTime(muted ? 0 : 1, context.currentTime, 0.02);}
}

/** Suspends the audio while the game is paused or hidden, and resumes it after. */
export function setAudioQuiet(on: boolean): void
{
    if (on === quiet) {return;}
    quiet = on;
    clearTimeout(suspendTimer);
    if (!context) {return;}
    const audio = context;
    if (on) {suspendTimer = window.setTimeout(() => { void audio.suspend(); }, document.hidden ? 0 : suspendDelay);}
    else {void audio.resume();}
}

/** Leaves out every effect played until it's turned back, for what happens unheard behind the title; the music goes on. */
export function setEffectsOff(on: boolean): void
{
    effectsOff = on;
}

/** The context's state ("none" before the first key press), voices sounding and whether muted. */
export function audioState(): { state: AudioContextState | "none"; voices: number; muted: boolean }
{
    prune();
    return { state: context?.state ?? "none", voices: playing.length, muted };
}

function prune(): void
{
    if (!context) {return;}
    const now = context.currentTime;
    for (let i = playing.length - 1; i >= 0; i--)
    {
        if ((playing[i]?.end ?? 0) <= now) {playing.splice(i, 1);}
    }
}

// A staircase that keeps only `bits` bits of amplitude.
function crushCurve(bits: number): Float32Array<ArrayBuffer>
{
    let curve = crushCurves.get(bits);
    if (curve) {return curve;}
    const levels = 2 ** (bits - 1);
    curve = new Float32Array(256);
    for (let i = 0; i < curve.length; i++) {curve[i] = Math.round(((i / 255) * 2 - 1) * levels) / levels;}
    crushCurves.set(bits, curve);
    return curve;
}

// A soft clip that fattens what goes through it; unity at full scale.
function driveCurve(drive: number): Float32Array<ArrayBuffer>
{
    let curve = driveCurves.get(drive);
    if (curve) {return curve;}
    curve = new Float32Array(1024);
    for (let i = 0; i < curve.length; i++) {curve[i] = Math.tanh(((i / 1023) * 2 - 1) * drive) / Math.tanh(drive);}
    driveCurves.set(drive, curve);
    return curve;
}

function steal(): void
{
    const oldest = playing.shift();
    if (!oldest || !context) {return;}
    const now = context.currentTime;
    oldest.amp.gain.cancelScheduledValues(now);
    oldest.amp.gain.setTargetAtTime(0, now, 0.005);
    for (const source of oldest.sources) {source.stop(now + 0.03);}
}

// The dry signal plus a copy whose delay sweeps over the voice: a moving comb filter.
function flange(audio: AudioContext, input: AudioNode, sweep: { from: number; to: number; mix: number }, from: number, end: number): AudioNode
{
    const sum = new GainNode(audio, { gain: 1 / (1 + sweep.mix) });
    const delay = new DelayNode(audio, { maxDelayTime: 0.02, delayTime: sweep.from / 1000 });
    delay.delayTime.setValueAtTime(sweep.from / 1000, from);
    delay.delayTime.linearRampToValueAtTime(sweep.to / 1000, end);
    input.connect(sum);
    input.connect(delay).connect(new GainNode(audio, { gain: sweep.mix })).connect(sum);
    return sum;
}

// Makes the voice's oscillators or noise, started and with their pitch scheduled; adds them to `sources`.
function buildSource(audio: AudioContext, voice: Voice, from: number, end: number, bend: number, sources: AudioScheduledSourceNode[]): AudioNode
{
    if (voice.wave === "noise")
    {
        const source = new AudioBufferSourceNode(audio, { buffer: voice.freq > 0 ? grainy : noise, loop: true });
        if (voice.freq > 0)
        {
            const base = audio.sampleRate / grainHold;
            source.playbackRate.setValueAtTime(voice.freq * bend / base, from);
            if (voice.slideTo) {source.playbackRate.exponentialRampToValueAtTime(voice.slideTo * bend / base, voice.slideTime ? from + voice.slideTime : end);}
        }
        source.start(from, Math.random());
        sources.push(source);
        return source;
    }
    const pitch = voice.freq * bend;
    const spread = voice.detune ? [voice.detune, -voice.detune] : [0];
    const mix = new GainNode(audio, { gain: 1 / spread.length });
    let wobble: AudioNode | null = null;
    if (voice.vibrato)
    {
        const lfo = new OscillatorNode(audio, { frequency: voice.vibrato.rate });
        wobble = lfo.connect(new GainNode(audio, { gain: voice.vibrato.depth }));
        lfo.start(from);
        sources.push(lfo);
    }
    for (const detune of spread)
    {
        const osc = new OscillatorNode(audio, { type: voice.wave, frequency: pitch, detune });
        if (voice.slideTo)
        {
            osc.frequency.setValueAtTime(pitch, from);
            osc.frequency.exponentialRampToValueAtTime(voice.slideTo * bend, voice.slideTime ? from + voice.slideTime : end);
        }
        voice.steps?.forEach((step, i) => { osc.frequency.setValueAtTime(pitch * step, from + i * (voice.stepTime ?? 0)); });
        wobble?.connect(osc.frequency);
        osc.connect(mix);
        osc.start(from);
        sources.push(osc);
    }
    return mix;
}

function start(voice: Voice, pan: number, gain: number): void
{
    if (!context || !sfxBus || !space) {return;}
    const from = context.currentTime + (voice.delay ?? 0);
    const end = from + voice.attack + voice.hold + voice.release;
    const bend = 1 + (Math.random() * 2 - 1) * (voice.jitter ?? 0);
    const sources: AudioScheduledSourceNode[] = [];
    let tail = buildSource(context, voice, from, end, bend, sources);
    for (const source of sources) {source.stop(end + 0.02);}
    if (voice.crush) {tail = tail.connect(new WaveShaperNode(context, { curve: crushCurve(voice.crush) }));}
    if (voice.filter)
    {
        const filter = new BiquadFilterNode(context, { type: voice.filter.type, frequency: voice.filter.freq * bend, Q: voice.filter.q ?? 0.7 });
        if (voice.filter.sweepTo)
        {
            filter.frequency.setValueAtTime(voice.filter.freq * bend, from);
            filter.frequency.exponentialRampToValueAtTime(voice.filter.sweepTo * bend, end);
        }
        tail = tail.connect(filter);
    }
    if (voice.drive) {tail = tail.connect(new WaveShaperNode(context, { curve: driveCurve(voice.drive) }));}
    if (voice.flange) {tail = flange(context, tail, voice.flange, from, end);}
    const amp = new GainNode(context, { gain: 0 });
    const peak = voice.volume * gain;
    amp.gain.setValueAtTime(0, from);
    amp.gain.linearRampToValueAtTime(peak, from + voice.attack);
    amp.gain.setValueAtTime(peak, from + voice.attack + voice.hold);
    amp.gain.exponentialRampToValueAtTime(0.0001, end);
    const panned = tail.connect(amp).connect(new StereoPannerNode(context, { pan }));
    panned.connect(sfxBus);
    if (voice.space) {panned.connect(new GainNode(context, { gain: voice.space })).connect(space);}
    playing.push({ end: end + 0.02, sources, amp });
}

/**
 * Plays an effect from a world point, panned slightly by where it shows across the view and
 * fading with distance once it's outside; without a point it plays from the middle (menus).
 * Silent before the first key press and while quiet; muted, it plays under the muted master.
 */
export function play(effect: Effect, at?: { x: number; y: number; z?: number }): void
{
    if (!context || quiet || effectsOff) {return;}
    const now = context.currentTime;
    if (now - (lastStart.get(effect) ?? -1) < retrigger) {return;}
    lastStart.set(effect, now);
    const { x, y } = at ? worldToScreen(at.x, at.y, at.z) : { x: viewWidth / 2, y: viewHeight / 2 };
    const pan = Math.max(-1, Math.min(1, (x / viewWidth) * 2 - 1)) * 0.5;
    const outside = Math.max(0, -x, x - viewWidth, -y, y - viewHeight);
    const gain = Math.max(0, 1 - outside / 240);
    if (gain === 0) {return;}
    if (effect === duckEffect && musicBus)
    {
        musicBus.gain.setTargetAtTime(musicLevel * duckLevel, now, 0.02);
        musicBus.gain.setTargetAtTime(musicLevel, now + duckHold, 0.3);
    }
    prune();
    const voices: Voice[] = effects[effect];
    for (const voice of voices)
    {
        if (playing.length >= voiceCap) {steal();}
        start(voice, pan, gain);
    }
}
