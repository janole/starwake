// Every sound is synthesized here with the Web Audio API: no audio files. One context, made on
// the first key press (browsers block audio until a gesture), feeds a master gain (mute) through
// a gentle limiter; an SFX bus and a music bus sit under it. Each effect is a short list of
// sfxr-style voices: an oscillator or noise, a pitch envelope (slide or note steps), an optional
// filter sweep, vibrato and bit-crush, and an amplitude envelope. The soundtrack (music.ts) builds
// its own voices on the music bus.

import { viewHeight, viewWidth, worldToScreen } from "./iso.ts";

type Wave = "square" | "sawtooth" | "triangle" | "sine" | "noise";

interface Voice {
    wave: Wave;
    /** Start pitch in Hz; noise ignores it. */
    freq: number;
    /** Pitch it slides to (exponentially) over the whole voice. */
    slideTo?: number;
    /** Pitch multipliers, each held for `stepTime` seconds: chimes and jingles. */
    steps?: number[];
    stepTime?: number;
    /** A random pitch spread, as a fraction either way. */
    jitter?: number;
    filter?: { type: BiquadFilterType; freq: number; sweepTo?: number; q?: number };
    vibrato?: { rate: number; depth: number };
    /** Bits left after crushing: fewer is harsher. */
    crush?: number;
    attack: number;
    hold: number;
    release: number;
    volume: number;
}

/** The sound effects the game plays. */
export type Effect = keyof typeof effects;

const effects = {
    // Plays ten times a second, so short, quiet and filtered soft.
    shot: [{ wave: "square", freq: 1500, slideTo: 520, jitter: 0.06, filter: { type: "lowpass", freq: 5200, sweepTo: 1400 }, attack: 0.001, hold: 0, release: 0.07, volume: 0.05 }],
    // Lower than the player's, but it warns, so it wobbles and cuts through.
    enemyShot: [{ wave: "triangle", freq: 560, slideTo: 240, vibrato: { rate: 28, depth: 50 }, attack: 0.004, hold: 0.04, release: 0.2, volume: 0.2 }],
    hit: [{ wave: "square", freq: 1100, slideTo: 380, crush: 4, attack: 0.001, hold: 0, release: 0.035, volume: 0.07 }],
    explosion: [
        { wave: "noise", freq: 0, filter: { type: "lowpass", freq: 3200, sweepTo: 180, q: 1 }, attack: 0.002, hold: 0.05, release: 0.45, volume: 0.45 },
        { wave: "sine", freq: 160, slideTo: 38, attack: 0.002, hold: 0.02, release: 0.32, volume: 0.55 },
    ],
    bigExplosion: [
        { wave: "noise", freq: 0, filter: { type: "lowpass", freq: 2600, sweepTo: 90, q: 1 }, attack: 0.003, hold: 0.15, release: 1.3, volume: 0.55 },
        { wave: "sine", freq: 110, slideTo: 30, attack: 0.003, hold: 0.06, release: 0.9, volume: 0.6 },
        { wave: "sine", freq: 55, slideTo: 28, attack: 0.01, hold: 0.2, release: 1.4, volume: 0.45 },
    ],
    // Harsh and distorted, so a hit on the ship can't be mistaken for anything else.
    playerHit: [
        { wave: "square", freq: 320, slideTo: 110, crush: 2, attack: 0.001, hold: 0.08, release: 0.14, volume: 0.22 },
        { wave: "noise", freq: 0, filter: { type: "highpass", freq: 1800 }, attack: 0.001, hold: 0.02, release: 0.08, volume: 0.18 },
    ],
    death: [{ wave: "sawtooth", freq: 700, slideTo: 45, filter: { type: "lowpass", freq: 3000, sweepTo: 220 }, attack: 0.002, hold: 0.1, release: 0.9, volume: 0.22 }],
    respawn: [{ wave: "triangle", freq: 180, slideTo: 1300, vibrato: { rate: 12, depth: 20 }, attack: 0.04, hold: 0.32, release: 0.18, volume: 0.18 }],
    chime: [{ wave: "square", freq: 1320, steps: [1, 1.5], stepTime: 0.06, filter: { type: "lowpass", freq: 4000 }, attack: 0.002, hold: 0.08, release: 0.2, volume: 0.04 }],
    confirm: [{ wave: "square", freq: 660, steps: [1, 2], stepTime: 0.06, filter: { type: "lowpass", freq: 3500 }, attack: 0.002, hold: 0.08, release: 0.12, volume: 0.1 }],
    pause: [{ wave: "triangle", freq: 880, steps: [1, 0.75], stepTime: 0.07, attack: 0.002, hold: 0.1, release: 0.08, volume: 0.16 }],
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

interface Playing {
    end: number;
    source: AudioScheduledSourceNode;
    amp: GainNode;
}

let context: AudioContext | null = null;
let master: GainNode | null = null;
let sfxBus: GainNode | null = null;
let musicBus: GainNode | null = null;
let noise: AudioBuffer | null = null;
const playing: Playing[] = [];
const lastStart = new Map<Effect, number>();
const crushCurves = new Map<number, Float32Array<ArrayBuffer>>();
let muted = loadMuted();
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

// Builds the context and its buses on the first gesture, and resumes it on later ones.
function unlock(): void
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
    }
    if (!quiet && context.state === "suspended") {void context.resume();}
}

window.addEventListener("keydown", unlock);
window.addEventListener("pointerdown", unlock);

/** Where the soundtrack plays: the context, its music bus and the shared noise; null before the first key press. */
export function musicOutput(): { context: AudioContext; bus: GainNode; noise: AudioBuffer } | null
{
    return context && musicBus && noise ? { context, bus: musicBus, noise } : null;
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

function steal(): void
{
    const oldest = playing.shift();
    if (!oldest || !context) {return;}
    const now = context.currentTime;
    oldest.amp.gain.cancelScheduledValues(now);
    oldest.amp.gain.setTargetAtTime(0, now, 0.005);
    oldest.source.stop(now + 0.03);
}

function start(voice: Voice, pan: number, gain: number): void
{
    if (!context || !sfxBus || !noise) {return;}
    const now = context.currentTime;
    const end = now + voice.attack + voice.hold + voice.release;
    let source: AudioScheduledSourceNode;
    if (voice.wave === "noise")
    {
        const buffer = new AudioBufferSourceNode(context, { buffer: noise, loop: true });
        buffer.start(now, Math.random());
        source = buffer;
    }
    else
    {
        const pitch = voice.freq * (1 + (Math.random() * 2 - 1) * (voice.jitter ?? 0));
        const osc = new OscillatorNode(context, { type: voice.wave, frequency: pitch });
        if (voice.slideTo) {osc.frequency.exponentialRampToValueAtTime(voice.slideTo * pitch / voice.freq, end);}
        voice.steps?.forEach((step, i) => { osc.frequency.setValueAtTime(pitch * step, now + i * (voice.stepTime ?? 0)); });
        if (voice.vibrato)
        {
            const lfo = new OscillatorNode(context, { frequency: voice.vibrato.rate });
            lfo.connect(new GainNode(context, { gain: voice.vibrato.depth })).connect(osc.frequency);
            lfo.start(now);
            lfo.stop(end);
        }
        osc.start(now);
        source = osc;
    }
    source.stop(end + 0.02);
    let tail: AudioNode = source;
    if (voice.crush) {tail = tail.connect(new WaveShaperNode(context, { curve: crushCurve(voice.crush) }));}
    if (voice.filter)
    {
        const filter = new BiquadFilterNode(context, { type: voice.filter.type, frequency: voice.filter.freq, Q: voice.filter.q ?? 0.7 });
        if (voice.filter.sweepTo) {filter.frequency.exponentialRampToValueAtTime(voice.filter.sweepTo, end);}
        tail = tail.connect(filter);
    }
    const amp = new GainNode(context, { gain: 0 });
    const peak = voice.volume * gain;
    amp.gain.setValueAtTime(0, now);
    amp.gain.linearRampToValueAtTime(peak, now + voice.attack);
    amp.gain.setValueAtTime(peak, now + voice.attack + voice.hold);
    amp.gain.exponentialRampToValueAtTime(0.0001, end);
    tail.connect(amp).connect(new StereoPannerNode(context, { pan })).connect(sfxBus);
    playing.push({ end: end + 0.02, source, amp });
}

/**
 * Plays an effect from a world point, panned slightly by where it shows across the view and
 * fading with distance once it's outside; without a point it plays from the middle (menus).
 * Silent before the first key press and while quiet; muted, it plays under the muted master.
 */
export function play(effect: Effect, at?: { x: number; y: number; z?: number }): void
{
    if (!context || quiet) {return;}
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
