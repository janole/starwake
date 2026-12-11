import type { BufferGeometry, Material } from "three";
import { BoxGeometry, CircleGeometry, Color, Euler, IcosahedronGeometry, InstancedMesh, Matrix4, MeshBasicMaterial, MultiplyBlending, OctahedronGeometry, Quaternion, Vector3 } from "three";

import { pixelHeight, pixelWidth, snapToView, toScene } from "./iso.ts";
import type { Role } from "./palette.ts";
import { color } from "./palette.ts";
import { seeded } from "./random.ts";
import { groundLevel } from "./structures.ts";
import { toon } from "./toon.ts";

// Hit sparks and explosions: a big flash, a burst of particles cooling from white to dark red,
// tumbling debris in the enemy's colours that falls to the ground, and a scorch mark that fades.
// A bug bursts as a splat instead: no flash, a fountain of goo, goo debris and a green stain.
// Everything is simulated in the fixed step from a seeded stream and drawn by one instanced mesh
// per kind, with fixed caps; at a cap the oldest makes room.

const particleCap = 512;
const debrisCap = 64;
const explosionCap = 32;

// Particles move in tiles per second across the ground and game pixels per second up.
const particleDrag = 3;
const particleGravity = 110;
const debrisGravity = 260;
// The flash shows for this many steps, shrinking; the scorch fades out over the rest.
const flashScale = [1, 0.8, 0.5];
const scorchSteps = Math.round(3.5 * 60);
// Debris shrinks away over its last stretch on the ground.
const debrisFade = 0.8;

interface Particle {
    x: number;
    y: number;
    z: number;
    px: number;
    py: number;
    pz: number;
    vx: number;
    vy: number;
    vz: number;
    age: number;
    life: number;
    size: number;
    ramp: Color[];
}

interface Debris {
    x: number;
    y: number;
    z: number;
    px: number;
    py: number;
    pz: number;
    vx: number;
    vy: number;
    vz: number;
    spin: Vector3;
    turn: Vector3;
    pturn: Vector3;
    size: number;
    tone: Color;
    age: number;
    life: number;
}

interface Blast {
    x: number;
    y: number;
    z: number;
    steps: number;
    /** How big the flash and scorch are, 1 for a drone. */
    power: number;
    /** A bug's splat: no flash, and a green stain for the scorch. */
    goo?: boolean;
}

const random = seeded(401);
const between = (low: number, high: number): number => low + (high - low) * random();

const particles: Particle[] = [];
const debris: Debris[] = [];
const blasts: Blast[] = [];

const tones = new Map<Role, Color>();
function tone(role: Role): Color
{
    let found = tones.get(role);
    if (!found)
    {
        found = new Color(color(role));
        tones.set(role, found);
    }
    return found;
}

// Colour bands over a particle's life, for the pixel look.
const fireRamp = (["explosionWhite", "explosionHot", "explosionWarm", "explosionCool"] as const).map(tone);
const sparkRamp = (["spark", "spark", "explosionHot", "explosionWarm"] as const).map(tone);
const smokeRamp = (["explosionWarm", "damageSmoke", "damageSmoke", "damageSmokeDark"] as const).map(tone);
const gooRamp = (["gooBright", "goo", "goo", "gooDark"] as const).map(tone);
const trailRamp = (["rocketExhaust", "rocketSmoke", "rocketSmoke", "rocketSmoke", "rocketSmokeDark"] as const).map(tone);
const white = new Color(1, 1, 1);
const scorchTone = tone("scorch");
const stainTone = tone("gooStain");

function instanced(geometry: BufferGeometry, material: Material, cap: number): InstancedMesh
{
    const mesh = new InstancedMesh(geometry, material, cap);
    mesh.count = 0;
    // Instances move every frame; a bounding sphere cached from old ones would cull new ones.
    mesh.frustumCulled = false;
    // Creates the per-instance colour buffer once, at boot.
    for (let i = 0; i < cap; i++) {mesh.setColorAt(i, white);}
    return mesh;
}

const particleMesh = instanced(new OctahedronGeometry(2 * pixelWidth, 0), new MeshBasicMaterial(), particleCap);
const debrisMesh = instanced(new BoxGeometry(4 * pixelWidth, 3 * pixelHeight, 3.5 * pixelWidth), toon({ color: "untinted" }), debrisCap);
debrisMesh.castShadow = true;
const flashMesh = instanced(new IcosahedronGeometry(13 * pixelWidth, 1), new MeshBasicMaterial({ color: color("explosionFlash") }), explosionCap);
// The scorch darkens the ground under it: multiplied in, fading to white (no change). It writes no
// depth, so the outline pass draws no edge round it.
const scorchMaterial = new MeshBasicMaterial({ transparent: true, premultipliedAlpha: true, blending: MultiplyBlending, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
const scorchMesh = instanced(new CircleGeometry(0.7, 8).rotateX(-Math.PI / 2), scorchMaterial, explosionCap);

/** The meshes that draw sparks and explosions; add them to the scene once. */
export const explosionMeshes = [scorchMesh, debrisMesh, particleMesh, flashMesh];

function addParticle(particle: Particle): void
{
    if (particles.length >= particleCap) {particles.shift();}
    particles.push(particle);
}

// A particle flying off from a point: heading `angle` across the ground at `speed` tiles per second.
function burst(x: number, y: number, z: number, angle: number, speed: number, vz: number, life: number, size: number, ramp: Color[]): void
{
    addParticle({ x, y, z, px: x, py: y, pz: z, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed, vz, age: 0, life, size, ramp });
}

/** A tiny spark burst where a bolt struck, sprayed back against the bolt's ground direction (dx, dy); goo spurts from a bug instead. */
export function sparks(x: number, y: number, z: number, dx: number, dy: number, goo = false): void
{
    const back = Math.atan2(-dy, -dx);
    const count = 4 + Math.floor(random() * 3);
    for (let i = 0; i < count; i++)
    {
        if (goo) {burst(x, y, z, back + between(-1.4, 1.4), between(1, 3), between(40, 90), between(0.25, 0.4), between(0.7, 1), gooRamp);}
        else {burst(x, y, z, back + between(-1.1, 1.1), between(2, 5), between(-30, 50), between(0.12, 0.25), between(0.5, 0.8), sparkRamp);}
    }
}

/** A bug bursting at a point: a fountain of goo, goo-and-shell debris in the given colours and a green stain below. */
export function splat(x: number, y: number, z: number, colours: readonly Role[]): void
{
    if (blasts.length >= explosionCap) {blasts.shift();}
    blasts.push({ x, y, z, steps: 0, power: 1, goo: true });
    const count = 24 + Math.floor(random() * 12);
    for (let i = 0; i < count; i++)
    {
        // Thrown up and out slower than fire, so it arcs and rains back down.
        burst(x, y, z, random() * Math.PI * 2, between(0.6, 3.5), between(60, 160), between(0.5, 0.9), between(0.8, 1.5), gooRamp);
    }
    for (let i = 0; i < 5; i++)
    {
        if (debris.length >= debrisCap) {debris.shift();}
        const angle = random() * Math.PI * 2;
        const speed = between(0.8, 2.4);
        const turn = new Vector3(random() * 6, random() * 6, random() * 6);
        debris.push({
            x, y, z, px: x, py: y, pz: z,
            vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed, vz: between(60, 120),
            spin: new Vector3(between(-10, 10), between(-10, 10), between(-10, 10)),
            turn, pturn: turn.clone(),
            size: between(0.6, 1.1),
            tone: tone(colours[i % colours.length] ?? "goo"),
            age: 0,
            life: between(1.6, 2.4),
        });
    }
}

/** One puff of a rocket's trail: pale smoke that hangs where it was left and fades fast. */
export function trail(x: number, y: number, z: number): void
{
    burst(x, y, z, random() * Math.PI * 2, between(0.05, 0.2), between(4, 12), between(0.35, 0.5), between(1, 1.5), trailRamp);
}

/** One puff of dark smoke from a damaged hull or a wreck, rising slowly from a point. */
export function smoke(x: number, y: number, z: number): void
{
    burst(x + between(-0.2, 0.2), y + between(-0.2, 0.2), z, random() * Math.PI * 2, between(0.1, 0.4), between(150, 190), between(0.9, 1.3), between(2.4, 3.4), smokeRamp);
}

/**
 * Blows something up at a point: flash, fire, debris in the given colours and a scorch below.
 * `power` scales it up from a drone's (1): more and faster fire, more debris, a bigger flash and scorch.
 */
export function explode(x: number, y: number, z: number, colours: readonly Role[], power = 1): void
{
    if (blasts.length >= explosionCap) {blasts.shift();}
    blasts.push({ x, y, z, steps: 0, power });
    const count = Math.round((20 + Math.floor(random() * 21)) * power);
    const reach = Math.sqrt(power);
    for (let i = 0; i < count; i++)
    {
        // Most fly out fast and burn short; a few hang in the middle as the core.
        const core = i < count / 4;
        burst(x, y, z, random() * Math.PI * 2, (core ? between(0.3, 1.2) : between(2, 7)) * reach, between(-50, 110), (core ? between(0.3, 0.55) : between(0.35, 0.8)) * reach, core ? between(1.4, 2) : between(0.6, 1.1), fireRamp);
    }
    const chunks = Math.round((4 + Math.floor(random() * 3)) * power);
    for (let i = 0; i < chunks; i++)
    {
        if (debris.length >= debrisCap) {debris.shift();}
        const angle = random() * Math.PI * 2;
        const speed = between(1.2, 3.5);
        const turn = new Vector3(random() * 6, random() * 6, random() * 6);
        debris.push({
            x, y, z, px: x, py: y, pz: z,
            vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed, vz: between(50, 110),
            spin: new Vector3(between(-12, 12), between(-12, 12), between(-12, 12)),
            turn, pturn: turn.clone(),
            size: between(0.8, 1.5),
            tone: tone(colours[i % colours.length] ?? "untinted"),
            age: 0,
            life: between(2, 2.8),
        });
    }
}

function moveParticles(dt: number): void
{
    const drag = Math.exp(-particleDrag * dt);
    for (let i = particles.length - 1; i >= 0; i--)
    {
        const p = particles[i];
        if (!p) {continue;}
        Object.assign(p, { px: p.x, py: p.y, pz: p.z });
        p.vx *= drag;
        p.vy *= drag;
        p.vz = p.vz * drag - particleGravity * dt;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.z = Math.max(groundLevel(p.x, p.y), p.z + p.vz * dt);
        p.age += dt;
        if (p.age >= p.life) {particles.splice(i, 1);}
    }
}

function moveDebris(dt: number): void
{
    for (let i = debris.length - 1; i >= 0; i--)
    {
        const d = debris[i];
        if (!d) {continue;}
        Object.assign(d, { px: d.x, py: d.y, pz: d.z });
        d.pturn.copy(d.turn);
        d.x += d.vx * dt;
        d.y += d.vy * dt;
        d.turn.addScaledVector(d.spin, dt);
        const floor = groundLevel(d.x, d.y);
        if (d.z > floor || d.vz > 0)
        {
            d.vz -= debrisGravity * dt;
            d.z += d.vz * dt;
        }
        if (d.z <= floor && d.vz <= 0)
        {
            // A hard landing bounces once; then it slides to a stop and lies still.
            d.z = floor;
            const hard = d.vz < -60;
            d.vz = hard ? -d.vz * 0.3 : 0;
            d.vx *= hard ? 0.5 : 0.85;
            d.vy *= hard ? 0.5 : 0.85;
            d.spin.multiplyScalar(hard ? 0.5 : 0.8);
        }
        d.age += dt;
        if (d.age >= d.life) {debris.splice(i, 1);}
    }
}

/** Moves every particle and chunk of debris one step and ages the flashes and scorch marks. */
export function updateExplosions(dt: number): void
{
    moveParticles(dt);
    moveDebris(dt);
    for (let i = blasts.length - 1; i >= 0; i--)
    {
        const blast = blasts[i];
        if (blast && ++blast.steps >= scorchSteps) {blasts.splice(i, 1);}
    }
}

type Triple = [number, number, number];

/** Sparks and explosions for a saved scene, as plain data: ramps by name, vectors and colours as triples. */
export interface SavedExplosions {
    particles: (Omit<Particle, "ramp"> & { ramp: "fire" | "spark" | "goo" | "trail" })[];
    debris: (Omit<Debris, "spin" | "turn" | "pturn" | "tone"> & { spin: Triple; turn: Triple; pturn: Triple; tone: Triple })[];
    blasts: Blast[];
}

/** A copy of every spark, explosion, chunk of debris and scorch mark, for a saved scene. */
export function saveExplosions(): SavedExplosions
{
    const triple = (value: Vector3 | Color): Triple => value.toArray([0, 0, 0]) as Triple;
    return {
        particles: particles.map(p => ({ ...p, ramp: p.ramp === sparkRamp ? "spark" : p.ramp === gooRamp ? "goo" : p.ramp === trailRamp ? "trail" : "fire" })),
        debris: debris.map(d => ({ ...d, spin: triple(d.spin), turn: triple(d.turn), pturn: triple(d.pturn), tone: triple(d.tone) })),
        blasts: structuredClone(blasts),
    };
}

/** Puts back the sparks, explosions, debris and scorch marks of a saved scene. */
export function restoreExplosions(saved: SavedExplosions): void
{
    particles.splice(0, particles.length, ...saved.particles.map(p => ({ ...p, ramp: { spark: sparkRamp, goo: gooRamp, trail: trailRamp, fire: fireRamp }[p.ramp] })));
    debris.splice(0, debris.length, ...saved.debris.map(d => ({
        ...d,
        spin: new Vector3(...d.spin),
        turn: new Vector3(...d.turn),
        pturn: new Vector3(...d.pturn),
        tone: new Color(...d.tone),
    })));
    blasts.splice(0, blasts.length, ...structuredClone(saved.blasts));
}

/** How many explosions are still showing (flash or scorch). */
export function explosionCount(): number
{
    return blasts.length;
}

/** How many fire and spark particles are alive. */
export function particleCount(): number
{
    return particles.length;
}

/** How many chunks of debris are alive. */
export function debrisCount(): number
{
    return debris.length;
}

const matrix = new Matrix4();
const position = new Vector3();
const rotation = new Quaternion();
const euler = new Euler();
const scale = new Vector3();
const none = new Quaternion();
const shade = new Color();

function band(ramp: Color[], t: number): Color
{
    return ramp[Math.min(ramp.length - 1, Math.floor(t * ramp.length))] ?? white;
}

/** Poses everything `blend` of the way through the last step. */
export function drawExplosions(blend: number): void
{
    const mix = (from: number, to: number): number => from + (to - from) * blend;
    particles.forEach((p, i) =>
    {
        const t = p.age / p.life;
        snapToView(toScene(mix(p.px, p.x), mix(p.py, p.y), mix(p.pz, p.z), position));
        particleMesh.setMatrixAt(i, matrix.compose(position, none, scale.setScalar(p.size * (1 - t * 0.5))));
        particleMesh.setColorAt(i, band(p.ramp, t));
    });
    particleMesh.count = particles.length;
    debris.forEach((d, i) =>
    {
        snapToView(toScene(mix(d.px, d.x), mix(d.py, d.y), mix(d.pz, d.z), position));
        rotation.setFromEuler(euler.set(mix(d.pturn.x, d.turn.x), mix(d.pturn.y, d.turn.y), mix(d.pturn.z, d.turn.z)));
        const left = d.life - d.age;
        debrisMesh.setMatrixAt(i, matrix.compose(position, rotation, scale.setScalar(d.size * Math.min(1, left / debrisFade))));
        debrisMesh.setColorAt(i, d.tone);
    });
    debrisMesh.count = debris.length;
    let flashes = 0;
    blasts.forEach((blast, i) =>
    {
        // Scorch on the ground under the blast, fading in four steps.
        toScene(blast.x, blast.y, groundLevel(blast.x, blast.y), position);
        scorchMesh.setMatrixAt(i, matrix.compose(position, none, scale.setScalar(Math.sqrt(blast.power))));
        scorchMesh.setColorAt(i, shade.copy(blast.goo ? stainTone : scorchTone).lerp(white, Math.floor((blast.steps / scorchSteps) * 4) / 4));
        // A bigger blast flashes longer, holding its full size; a splat doesn't flash.
        const size = blast.goo ? undefined : flashScale[Math.max(0, blast.steps - Math.round(blast.power - 1) * 2)];
        if (size === undefined) {return;}
        snapToView(toScene(blast.x, blast.y, blast.z, position));
        flashMesh.setMatrixAt(flashes++, matrix.compose(position, none, scale.setScalar(size * Math.sqrt(blast.power))));
    });
    scorchMesh.count = blasts.length;
    flashMesh.count = flashes;
    for (const mesh of explosionMeshes)
    {
        mesh.instanceMatrix.needsUpdate = true;
        if (mesh.instanceColor) {mesh.instanceColor.needsUpdate = true;}
    }
}
