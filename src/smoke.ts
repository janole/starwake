import { Color, DynamicDrawUsage, InstancedBufferAttribute, InstancedBufferGeometry, Mesh, PlaneGeometry, ShaderMaterial, Vector4 } from "three";

import { atmosphere, atmosphereChunk, atmosphereUniforms } from "./atmosphere.ts";
import { wind } from "./clouds.ts";
import { effects } from "./effects.ts";
import { pixelHeight } from "./iso.ts";
import type { Role } from "./palette.ts";
import { color } from "./palette.ts";
import type { Smoke, StructurePart } from "./structures.ts";

// Smoke from stacks and flares, steam from vents and fumes off acid. A part that smokes says so in
// its description; each chunk hands its smoking parts over when it is built and takes them back when
// it is disposed. Every puff is a pure function of the scene clock, worked out in the vertex shader
// from its source and its place in the plume, so nothing is simulated and the instance data only
// changes with the chunks. One mesh draws them all.

interface Plume {
    /** The colour at the source, and once the puff has cooled. */
    near: Role;
    far: Role;
    puffs: number;
    /** Seconds a puff lasts. */
    life: number;
    /** Game pixels it rises. */
    rise: number;
    /** How hard the wind takes it, against the smog's speed. */
    drift: number;
    /** Its radius in texels when it leaves the source and when it goes. */
    from: number;
    to: number;
    opacity: number;
    /** Tiles round the source it can start at. */
    spread: number;
}

const plumes: Record<Smoke, Plume> = {
    colony: { near: "smokeColonyNear", far: "smokeColony", puffs: 15, life: 9, rise: 40, drift: 1.6, from: 3, to: 12, opacity: 0.5, spread: 0.04 },
    refinery: { near: "smokeRefineryNear", far: "smokeRefinery", puffs: 16, life: 9, rise: 44, drift: 1.7, from: 3, to: 13, opacity: 0.6, spread: 0.04 },
    mining: { near: "smokeMiningNear", far: "smokeMining", puffs: 15, life: 10, rise: 36, drift: 1.5, from: 3, to: 12, opacity: 0.48, spread: 0.03 },
    flare: { near: "smokeFlareNear", far: "smokeFlare", puffs: 18, life: 7, rise: 26, drift: 2, from: 3, to: 10, opacity: 0.55, spread: 0.05 },
    steam: { near: "smokeSteam", far: "smokeSteam", puffs: 7, life: 3.6, rise: 16, drift: 1.2, from: 1.5, to: 9, opacity: 0.55, spread: 0.06 },
    acid: { near: "smokeAcidNear", far: "smokeAcid", puffs: 6, life: 6, rise: 28, drift: 0.8, from: 2, to: 11, opacity: 0.28, spread: 0.15 },
};
const kinds = Object.keys(plumes) as Smoke[];
const each = (pick: (plume: Plume) => Vector4): Vector4[] => kinds.map(kind => pick(plumes[kind]));
const tones = (pick: (plume: Plume) => Role): Color[] => kinds.map(kind => new Color(color(pick(plumes[kind]))));

const puffCap = 2048;
const geometry = new InstancedBufferGeometry();
{
    const quad = new PlaneGeometry(2, 2);
    geometry.setIndex(quad.index);
    geometry.setAttribute("position", quad.getAttribute("position"));
}
// Each puff's source in scene coordinates with a seed, then its place in the plume (0–1) and its kind.
const sources = new InstancedBufferAttribute(new Float32Array(puffCap * 4), 4).setUsage(DynamicDrawUsage);
const places = new InstancedBufferAttribute(new Float32Array(puffCap * 2), 2).setUsage(DynamicDrawUsage);
geometry.setAttribute("source", sources);
geometry.setAttribute("place", places);
geometry.instanceCount = 0;

const count = String(kinds.length);
const material = new ShaderMaterial({
    uniforms: {
        ...atmosphereUniforms,
        smokeMotion: { value: each(plume => new Vector4(plume.life, plume.rise * pixelHeight, plume.drift, plume.spread)) },
        smokeShape: { value: each(plume => new Vector4(plume.from, plume.to, plume.opacity, 0)) },
        smokeNear: { value: tones(plume => plume.near) },
        smokeFar: { value: tones(plume => plume.far) },
        smokeWind: { value: wind },
    },
    transparent: true,
    depthTest: false,
    depthWrite: false,
    vertexShader: [
        "attribute vec4 source;",
        "attribute vec2 place;",
        "uniform float airTime;",
        "uniform vec2 airFrame;",
        `uniform vec4 smokeMotion[${count}];`,
        `uniform vec4 smokeShape[${count}];`,
        `uniform vec3 smokeNear[${count}];`,
        `uniform vec3 smokeFar[${count}];`,
        "uniform vec2 smokeWind;",
        "flat varying vec4 vPuff;",
        "flat varying vec4 vTone;",
        "flat varying vec2 vFade;",
        "float roll(float n) { return fract(sin(n * 12.9898 + source.w * 78.233) * 43758.5453); }",
        "void main()",
        "{",
        "    int kind = int(place.y + 0.5);",
        "    vec4 motion = smokeMotion[kind];",
        "    vec4 shape = smokeShape[kind];",
        // Which puff of its slot this is, and how far through its life.
        "    float turns = airTime / motion.x + place.x + source.w;",
        "    float n = mod(floor(turns), 512.0) + place.x * 7.0;",
        "    float t = fract(turns);",
        "    vec2 jitter = vec2(roll(n), roll(n + 0.37)) - 0.5;",
        "    vec3 at = source.xyz;",
        // It shoots up and slows down, while the wind takes hold of it.
        "    at.y += motion.y * (1.0 - (1.0 - t) * (1.0 - t)) * (0.85 + 0.3 * roll(n + 0.71));",
        "    at.xz += jitter * (2.0 * motion.w + 0.5 * t) + smokeWind * motion.z * motion.x * t * (0.35 + 0.65 * t);",
        "    vec4 clip = projectionMatrix * viewMatrix * vec4(at, 1.0);",
        "    float radius = mix(shape.x, shape.y, sqrt(t)) * (0.8 + 0.4 * roll(n + 0.13));",
        "    vPuff = vec4((clip.xy * 0.5 + 0.5) * airFrame, radius, clip.z * 0.5 + 0.5);",
        "    vTone = vec4(mix(smokeNear[kind], smokeFar[kind], smoothstep(0.0, 0.35, t)), shape.z);",
        "    vFade = vec2(t, n + source.w * 91.0);",
        "    gl_Position = vec4(clip.xy + position.xy * (radius + 2.0) * 2.0 / airFrame, 0.0, 1.0);",
        "}",
    ].join("\n"),
    fragmentShader: [
        "flat varying vec4 vPuff;",
        "flat varying vec4 vTone;",
        "flat varying vec2 vFade;",
        atmosphereChunk,
        "void main()",
        "{",
        "    vec2 c = airTexel();",
        "    if (vPuff.w > depthAt(c) || inAir(c)) discard;",
        "    vec2 d = (c - vPuff.xy) / vPuff.z;",
        // A ragged ball that dissolves from its edge inwards as it ages.
        "    float body = 1.0 - length(d) + (airNoise(d * 1.7 + vFade.y) - 0.5) * 0.7;",
        "    float left = body - vFade.x * vFade.x * 0.8 + (dither(c) - 0.5) * 0.3;",
        "    if (left <= 0.0) discard;",
        // Lit from the moon's side, up and to the left, in three flat steps.
        "    float side = dot(d, vec2(-0.6, 0.8)) + (dither(c) - 0.5) * 0.2;",
        "    vec3 tone = vTone.rgb * (side > 0.3 ? 1.35 : side < -0.3 ? 0.65 : 1.0);",
        "    gl_FragColor = vec4(tone, vTone.a * (1.0 - 0.7 * vFade.x));",
        "}",
    ].join("\n"),
});
const mesh = new Mesh(geometry, material);
mesh.frustumCulled = false;
mesh.renderOrder = 1;
atmosphere.add(mesh);

// The smoking parts of every built chunk.
const smoking = new Set<readonly StructurePart[]>();
let stale = false;

/** Lets the parts that smoke do so from their tops until the returned function is called. */
export function addSmoke(parts: readonly StructurePart[]): () => void
{
    const list = parts.filter(part => part.smoke);
    if (list.length === 0) {return () => undefined;}
    smoking.add(list);
    stale = true;
    return () =>
    {
        smoking.delete(list);
        stale = true;
    };
}

function refill(): void
{
    let used = 0;
    for (const part of [...smoking].flat())
    {
        const kind = part.smoke;
        if (!kind) {continue;}
        const { puffs } = plumes[kind];
        if (used + puffs > puffCap) {break;}
        const seed = Math.abs(Math.sin(part.x * 12.9898 + part.y * 78.233) * 43758.5453) % 1;
        for (let i = 0; i < puffs; i++)
        {
            sources.setXYZW(used, part.x, (part.z + part.height) * pixelHeight, part.y, seed);
            places.setXY(used++, i / puffs, kinds.indexOf(kind));
        }
    }
    geometry.instanceCount = used;
    sources.needsUpdate = true;
    places.needsUpdate = true;
    stale = false;
}

/** Moves the smoke to the built chunks' sources; the atmosphere's clock moves the puffs. */
export function updateSmoke(): void
{
    mesh.visible = effects.smoke;
    if (stale) {refill();}
}
