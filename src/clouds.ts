import type { Camera, Object3D, WebGLProgramParametersWithUniforms } from "three";
import { AdditiveBlending, Color, DataTexture, LinearFilter, MeshBasicMaterial, NearestFilter, RGBAFormat, ShaderMaterial, Vector2, Vector3, WebGLRenderTarget } from "three";
import { ShaderPass } from "three/examples/jsm/postprocessing/ShaderPass.js";

import { effects } from "./effects.ts";
import { frameHeight, frameWidth, margin, pixelHeight, tileHeight, tileWidth, viewHeight } from "./iso.ts";
import type { Role } from "./palette.ts";
import { color } from "./palette.ts";
import { standingHeight } from "./structures.ts";
import type { Zone } from "./world.ts";
import { airAltitude, settlementAt, zoneAt } from "./world.ts";

// A sparse layer of smog banks high over everything, drawn as one full-screen pass after the
// pixel pass: each texel is traced back onto the cloud plane, where drifting noise says how thick
// the smog is and a small zone map round the camera says what light it picks up from below.
// Visual only, on the scene clock; the simulation never reads it.
//
// Nothing in the air may be lost under it. Two ways, each behind its own switch: the porthole
// opens a tight halo round the ship, every drone and every orb, and over their blob shadows; the
// x-ray outlines every air thing through the cloud, from a mask the air things alone are rendered
// into. Enemies always get what the ship gets.

/** The cloud plane's height in game pixels: well over the tallest spire (110 px). */
export const cloudHeight = 160;

/** The render layers of things in the air, so the x-ray mask sees them: the ship's own (the ship and its bolts) and the enemies' (drones and orbs). */
export const airLayers = { ship: 1, enemy: 2 } as const;

/** Puts objects and all their children on one of the air layers too. */
export function markAir(side: keyof typeof airLayers, objects: readonly Object3D[]): void
{
    for (const object of objects) {object.traverse(child => { child.layers.enable(airLayers[side]); });}
}

const width = frameWidth + 2 * margin;
const height = frameHeight + 2 * margin;

// The zone map: `zoneTexels` square, `zoneStep` tiles each, re-centred on the camera when it
// moves a texel. RGB is the light the smog picks up there, A how settled the land is (smog thins).
const zoneTexels = 32;
const zoneStep = 4;
const zoneData = new Uint8Array(zoneTexels * zoneTexels * 4);
const zoneMap = new DataTexture(zoneData, zoneTexels, zoneTexels, RGBAFormat);
zoneMap.magFilter = LinearFilter;
zoneMap.minFilter = LinearFilter;
const zoneOrigin = new Vector2(Number.NaN, Number.NaN);

const zoneLight: Record<Zone, Role> = {
    colony: "cloudColony",
    refinery: "cloudRefinery",
    mining: "cloudMining",
    outpost: "cloudOutpost",
    woods: "cloudMoon",
    wasteland: "cloudMoon",
};

const moonLit = new Color();
const zoneLit = new Color();

function fillZones(originX: number, originY: number): void
{
    moonLit.set(color("cloudMoon"));
    for (let j = 0; j < zoneTexels; j++)
    {
        for (let i = 0; i < zoneTexels; i++)
        {
            const x = originX + (i + 0.5) * zoneStep;
            const y = originY + (j + 0.5) * zoneStep;
            const spot = settlementAt(x, y);
            const depth = spot?.depth ?? -1;
            // The glow spreads a little past the settlement's edge; the thinning starts at it.
            const glow = Math.min(1, Math.max(0, (depth + 0.2) / 0.45));
            zoneLit.set(color(zoneLight[spot ? spot.kind : zoneAt(x, y)])).lerp(moonLit, 1 - glow);
            const k = (j * zoneTexels + i) * 4;
            zoneData[k] = Math.round(zoneLit.r * 255);
            zoneData[k + 1] = Math.round(zoneLit.g * 255);
            zoneData[k + 2] = Math.round(zoneLit.b * 255);
            zoneData[k + 3] = Math.round(Math.min(1, Math.max(0, depth / 0.3 + 0.3)) * 255);
        }
    }
    zoneOrigin.set(originX, originY);
    zoneMap.needsUpdate = true;
}

// Tiles the wind moves the smog a second, and how far towards the moon (which shines from
// (-9, 12, -2)) the cloud that shades a point lies, per scene unit of height between them.
const wind = new Vector2(0.32, -0.14);
const shadowSlant = new Vector2(-9 / 12, -2 / 12);

const shared = {
    cloudTime: { value: 0 },
    cloudOn: { value: 1 },
    cloudZones: { value: zoneMap },
    cloudZoneOrigin: { value: zoneOrigin },
    cloudZoneSpan: { value: zoneTexels * zoneStep },
    cloudWind: { value: wind },
};

// How far into the smog a point of the cloud plane lies, in tiles: positive inside a bank, the
// first step past 0 and the thick core past `cloudCore`. Large banks stretched along the wind are
// broken up by finer noise, and need more noise to form over settlements.
const densityChunk = [
    "uniform float cloudTime;",
    "uniform float cloudOn;",
    "uniform sampler2D cloudZones;",
    "uniform vec2 cloudZoneOrigin;",
    "uniform float cloudZoneSpan;",
    "uniform vec2 cloudWind;",
    "float cloudHash(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }",
    "float cloudNoise(vec2 p)",
    "{",
    "    vec2 i = floor(p);",
    "    vec2 f = fract(p);",
    "    f = f * f * (3.0 - 2.0 * f);",
    "    return mix(mix(cloudHash(i), cloudHash(i + vec2(1.0, 0.0)), f.x), mix(cloudHash(i + vec2(0.0, 1.0)), cloudHash(i + vec2(1.0, 1.0)), f.x), f.y);",
    "}",
    "vec4 cloudZone(vec2 p) { return texture2D(cloudZones, (p - cloudZoneOrigin) / cloudZoneSpan); }",
    "const float cloudCore = 0.07;",
    "float cloudThickness(vec2 p)",
    "{",
    "    float settled = cloudZone(p).a;",
    "    vec2 q = p - cloudWind * cloudTime;",
    "    vec2 w = normalize(cloudWind);",
    "    q = vec2(dot(q, w) / 1.8, dot(q, vec2(-w.y, w.x)));",
    "    float bank = cloudNoise(q / 30.0 + 17.0);",
    "    float puff = cloudNoise(q / 7.0) * 0.5 + cloudNoise(q / 3.5 + 5.0) * 0.3 + cloudNoise(q / 1.6 + 9.0) * 0.2;",
    "    float n = bank * 0.7 + puff * 0.45;",
    "    return cloudOn > 0.5 ? n - mix(0.7, 0.96, settled) : -1.0;",
    "}",
].join("\n");

/** Darkens a toon material where the clouds' shadows fall; call it from its `onBeforeCompile`. */
export function shadeByClouds(shader: WebGLProgramParametersWithUniforms): void
{
    Object.assign(shader.uniforms, shared, {
        cloudReach: { value: cloudHeight * pixelHeight },
        cloudSlant: { value: shadowSlant },
        cloudShadowTint: { value: new Color(color("cloudShadow")) },
    });
    shader.vertexShader = "varying vec3 vCloudWorld;\n" + shader.vertexShader.replace("#include <project_vertex>", [
        "#include <project_vertex>",
        "vec4 cloudWorld = vec4(transformed, 1.0);",
        "#ifdef USE_INSTANCING",
        "cloudWorld = instanceMatrix * cloudWorld;",
        "#endif",
        "vCloudWorld = (modelMatrix * cloudWorld).xyz;",
    ].join("\n"));
    shader.fragmentShader = [
        "varying vec3 vCloudWorld;",
        "uniform float cloudReach;",
        "uniform vec2 cloudSlant;",
        "uniform vec3 cloudShadowTint;",
        densityChunk,
        shader.fragmentShader.replace("#include <normal_fragment_begin>", [
            "float cloudShade = cloudThickness(vCloudWorld.xz + cloudSlant * (cloudReach - vCloudWorld.y));",
            // The smog's two steps, like the toon light.
            "diffuseColor.rgb *= mix(vec3(1.0), cloudShadowTint, step(0.0, cloudShade) * (0.6 + 0.4 * step(cloudCore, cloudShade)));",
            "#include <normal_fragment_begin>",
        ].join("\n")),
    ].join("\n");
}

// The air mask at the pixel pass's resolution: the ship's side in red, the enemies' in green, on black.
const airMask = new WebGLRenderTarget(width, height, { minFilter: NearestFilter, magFilter: NearestFilter, depthBuffer: false });
const flat = (mask: number): MeshBasicMaterial => new MeshBasicMaterial({ color: mask, blending: AdditiveBlending, depthTest: false, depthWrite: false });

/** The target the renderer draws the air mask into, and each layer with the flat material it is drawn in. */
export const airMaskSetup = {
    target: airMask,
    passes: [{ layer: airLayers.ship, material: flat(0xff0000) }, { layer: airLayers.enemy, material: flat(0x00ff00) }],
};

const holeCap = 64;
const holes = Array.from({ length: holeCap }, () => new Vector3());

// Game pixels per texel of the frame.
const texelPixels = viewHeight / frameHeight;

const passUniforms = {
    ...shared,
    tDiffuse: { value: null },
    airMask: { value: airMask.texture },
    frame: { value: new Vector2(width, height) },
    // A world point on the camera's central ray, in tiles and game pixels.
    eye: { value: new Vector3() },
    holes: { value: holes },
    holeCount: { value: 0 },
    porthole: { value: 1 },
    xray: { value: 1 },
    cloudShade: { value: new Color(color("cloudShade")) },
    xrayShip: { value: new Color(color("airXray")) },
    xrayEnemy: { value: new Color(color("airXrayEnemy")) },
    // A step of about two texels towards the moon on the cloud plane, in tiles.
    moonward: { value: new Vector2(-0.12, -0.03) },
};

/** The cloud pass; the renderer adds it right after the pixel pass. Given a material, the pass keeps its uniforms instead of cloning them, so the shared ones stay shared. */
export const cloudPass = new ShaderPass(new ShaderMaterial({
    uniforms: passUniforms,
    vertexShader: [
        "varying vec2 vUv;",
        "void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }",
    ].join("\n"),
    fragmentShader: [
        "varying vec2 vUv;",
        "uniform sampler2D tDiffuse;",
        "uniform sampler2D airMask;",
        "uniform vec2 frame;",
        "uniform vec3 eye;",
        `uniform vec3 holes[${String(holeCap)}];`,
        "uniform vec2 moonward;",
        "uniform int holeCount;",
        "uniform float porthole;",
        "uniform float xray;",
        "uniform vec3 cloudShade;",
        "uniform vec3 xrayShip;",
        "uniform vec3 xrayEnemy;",
        densityChunk,
        // An ordered 4 × 4 dither, so the smog's few opacity steps blend on the pixel grid.
        "float bayer(vec2 c)",
        "{",
        "    int i = int(mod(c.x, 4.0)) + 4 * int(mod(c.y, 4.0));",
        "    int m[16] = int[16](0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5);",
        "    return (float(m[i]) + 0.5) / 16.0;",
        "}",
        "float masked(vec2 c, int channel) { return texture2D(airMask, c / frame)[channel]; }",
        // The smog left at a point once the holes round air things are cut out of it.
        "float cloudAt(vec2 p)",
        "{",
        "    float t = cloudThickness(p);",
        "    if (t <= 0.0 || porthole < 0.5) return t;",
        "    float clear = 1.0;",
        `    for (int i = 0; i < ${String(holeCap)}; i++)`,
        "    {",
        "        if (i >= holeCount) break;",
        "        float r = holes[i].z;",
        "        clear = min(clear, smoothstep(r * 0.5, r, distance(p, holes[i].xy)));",
        "    }",
        "    return t - (1.0 - clear) * 0.5;",
        "}",
        // The outline of one channel of the air mask: inside it, with a neighbour outside.
        "float outline(vec2 c, int channel)",
        "{",
        "    float around = min(min(masked(c + vec2(1.0, 0.0), channel), masked(c - vec2(1.0, 0.0), channel)), min(masked(c + vec2(0.0, 1.0), channel), masked(c - vec2(0.0, 1.0), channel)));",
        "    return masked(c, channel) * (1.0 - around);",
        "}",
        "void main()",
        "{",
        "    vec4 scene = texture2D(tDiffuse, vUv);",
        "    vec2 texel = floor(vUv * frame);",
        // Screen offset from the centre in game pixels (right, down), then back onto the cloud plane.
        `    vec2 s = (texel + 0.5 - frame * 0.5) * vec2(${texelPixels.toFixed(6)}, -${texelPixels.toFixed(6)});`,
        `    float across = s.x / ${(tileWidth / 2).toFixed(1)} + eye.x - eye.y;`,
        `    float down = (s.y + ${cloudHeight.toFixed(1)} - eye.z) / ${(tileHeight / 2).toFixed(1)} + eye.x + eye.y;`,
        "    vec2 p = vec2(across + down, down - across) * 0.5;",
        // Flat steps, dithered only in a narrow band where one gives way to the next.
        "    float t = cloudAt(p) + (bayer(texel) - 0.5) * 0.025;",
        "    if (t <= 0.0) { gl_FragColor = scene; return; }",
        "    float alpha = 0.4 + 0.2 * step(cloudCore, t);",
        // A crisp lit edge where the smog ends towards the moon (up-left on screen), a dark one opposite.
        "    vec3 lit = cloudZone(p).rgb;",
        "    vec3 tone = cloudAt(p + moonward) <= 0.0 ? lit * 1.7 : cloudAt(p - moonward) <= 0.0 ? lit * cloudShade * 2.2 : lit;",
        "    vec3 colour = mix(scene.rgb, tone, alpha);",
        // The x-ray: air things show through the smog, thinned over them and outlined, the ship
        // (mask red) and the enemies (mask green) each in its own colour.
        "    if (xray > 0.5)",
        "    {",
        "        vec2 c = texel + 0.5;",
        "        colour = mix(colour, scene.rgb, max(masked(c, 0), masked(c, 1)) * 0.6);",
        "        colour = mix(colour, xrayEnemy, outline(c, 1));",
        "        colour = mix(colour, xrayShip, outline(c, 0));",
        "    }",
        "    gl_FragColor = vec4(colour, scene.a);",
        "}",
    ].join("\n"),
}));

/** Something in the air the cloud opens round: where it is in tiles and how big, in tiles. */
export interface AirSpot {
    x: number;
    y: number;
    radius: number;
}

// The halo round an air thing: this many times its size plus a fixed margin; a blob shadow's
// opening is the blob plus a smaller margin.
const holeScale = 1.6;
const holeMargin = 0.45;
const blobMargin = 0.2;

/** Moves the clouds to a time on the scene clock and opens holes round the given air things, and over the blob shadows of the first `blobs` of them. */
export function updateClouds(seconds: number, spots: readonly AirSpot[], blobs: number): void
{
    cloudPass.enabled = effects.clouds;
    shared.cloudOn.value = effects.clouds ? 1 : 0;
    shared.cloudTime.value = seconds;
    let count = 0;
    const open = (x: number, y: number, z: number, radius: number): void =>
    {
        const shift = (cloudHeight - z) / tileHeight;
        if (count < holeCap) {holes[count++]?.set(x + shift, y + shift, radius);}
    };
    for (const spot of spots) {open(spot.x, spot.y, airAltitude, spot.radius * holeScale + holeMargin);}
    for (const spot of spots.slice(0, blobs)) {open(spot.x, spot.y, standingHeight(spot.x, spot.y), spot.radius + blobMargin);}
    passUniforms.holeCount.value = count;
    passUniforms.porthole.value = effects.porthole ? 1 : 0;
    passUniforms.xray.value = effects.xray ? 1 : 0;
}

/** Traces the view back onto the cloud plane from the placed camera, and re-centres the zone map when the view has moved. */
export function aimClouds(camera: Camera): void
{
    const at = camera.position;
    const eye = passUniforms.eye.value.set(at.x, at.z, at.y / pixelHeight);
    // The cloud plane point at the centre of the view; the zone map is centred on it.
    const down = (cloudHeight - eye.z) / (tileHeight / 2) + eye.x + eye.y;
    const across = eye.x - eye.y;
    const originX = (Math.floor((across + down) / 2 / zoneStep) - zoneTexels / 2) * zoneStep;
    const originY = (Math.floor((down - across) / 2 / zoneStep) - zoneTexels / 2) * zoneStep;
    if (originX !== zoneOrigin.x || originY !== zoneOrigin.y) {fillZones(originX, originY);}
}

/** Whether the air mask needs drawing this frame. */
export function needsAirMask(): boolean
{
    return effects.clouds && effects.xray;
}
