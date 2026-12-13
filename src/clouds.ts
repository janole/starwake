import type { Camera, Object3D, WebGLProgramParametersWithUniforms } from "three";
import { AdditiveBlending, Color, DataTexture, LinearFilter, MeshBasicMaterial, NearestFilter, RGBAFormat, ShaderMaterial, Vector2, Vector3, Vector4, WebGLRenderTarget } from "three";
import { ShaderPass } from "three/examples/jsm/postprocessing/ShaderPass.js";

import { effects } from "./effects.ts";
import { frameHeight, frameWidth, margin, pixelHeight, tileHeight, tileWidth, viewWidth } from "./iso.ts";
import type { Role } from "./palette.ts";
import { color } from "./palette.ts";
import type { Zone } from "./world.ts";
import { airAltitude, settlementAt, zoneAt } from "./world.ts";

// A sparse layer of smog banks high over everything, drawn as one full-screen pass after the
// pixel pass: each texel is traced back onto the cloud plane, where drifting noise says how thick
// the smog is and a small zone map round the camera says what light it picks up from below.
// Visual only, on the scene clock; the simulation never reads it.
//
// Nothing in the air may be lost under it. Two ways, each behind its own switch: the porthole
// cuts a wake through the smog for the ship, every drone and every orb, like a hull through
// liquid: a bow ahead, a churning trail behind that closes up again; the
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

/** The wind that moves the smog, in tiles a second. */
export const wind = new Vector2(0.32, -0.14);
// How far towards the moon (which shines from (-9, 12, -2)) the cloud that shades a point lies,
// per scene unit of height between them.
const shadowSlant = new Vector2(-9 / 12, -2 / 12);

// The porthole's wakes: up to `trailCap` air things, each a head (where it is and which way it
// moves, scaled by how fast) and up to `pointsPerTrail` points it passed, sharing `pointCap`.
const trailCap = 48;
const pointsPerTrail = 20;
const pointCap = 320;
const trailHeads = Array.from({ length: trailCap }, () => new Vector4());
const trailMeta = Array.from({ length: trailCap }, () => new Vector4());
const trailPoints = Array.from({ length: pointCap }, () => new Vector4());

const shared = {
    cloudTime: { value: 0 },
    cloudOn: { value: 1 },
    cloudZones: { value: zoneMap },
    cloudZoneOrigin: { value: zoneOrigin },
    cloudZoneSpan: { value: zoneTexels * zoneStep },
    cloudWind: { value: wind },
    porthole: { value: 1 },
    trailHeads: { value: trailHeads },
    trailMeta: { value: trailMeta },
    trailPoints: { value: trailPoints },
    trailCount: { value: 0 },
};

// How far into the smog a point of the cloud plane lies, in tiles: positive inside a bank, the
// first step past 0 and the thick core past `cloudCore`. Broad noise stretched along the wind says
// where banks drift, finer noise shapes them, and they need more of it to form over settlements.
// The broad noise only counts inside a window round a point near the middle of each cell, its rim
// frayed by the finest noise, with a gap between neighbours, so no bank grows past about half the
// view; even inside one, only the upper part of the finer noise makes smog, so its edges stay frayed.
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
    // Cells are 12 tiles across the wind and about 15.6 along it (12 / 1.385 in the wind-squashed
    // frame); only the four nearest can reach a point.
    "float cloudWindow(vec2 q, float fray)",
    "{",
    "    vec2 m = vec2(q.x * 1.385, q.y) / 12.0;",
    "    vec2 corner = floor(m + 0.5) - 1.0;",
    "    float window = 0.0;",
    "    for (int j = 0; j < 2; j++)",
    "    {",
    "        for (int i = 0; i < 2; i++)",
    "        {",
    "            vec2 g = corner + vec2(float(i), float(j));",
    "            float h = cloudHash(g);",
    "            vec2 centre = g + 0.5 + (vec2(fract(h * 31.0), fract(h * 57.0)) - 0.5) * 0.2;",
    "            window = max(window, smoothstep(0.0, 0.4, 1.0 - (length(m - centre) + fray) / 0.5));",
    "        }",
    "    }",
    "    return window;",
    "}",
    "float cloudThickness(vec2 p)",
    "{",
    "    float settled = cloudZone(p).a;",
    "    vec2 q = p - cloudWind * cloudTime;",
    "    vec2 w = normalize(cloudWind);",
    "    q = vec2(dot(q, w) / 1.8, dot(q, vec2(-w.y, w.x)));",
    "    float fine = cloudNoise(q / 3.5 + 5.0) * 0.3 + cloudNoise(q / 1.6 + 9.0) * 0.2;",
    "    float puff = cloudNoise(q / 7.0) * 0.5 + fine;",
    "    float bank = min(smoothstep(0.15, 0.55, cloudNoise(q / 30.0 + 17.0)), cloudWindow(q, (fine - 0.25) * 0.8));",
    "    float n = bank * 0.45 + puff * 0.45;",
    "    return cloudOn > 0.5 ? n - mix(0.7, 0.81, settled) : -1.0;",
    "}",
].join("\n");

// The porthole: the smog left once the wakes are cut out of it. The pass draws it, and the ground's
// shadows read it too, so a wake opens the shadow under it as well.
const wakeChunk = [
    `uniform vec4 trailHeads[${String(trailCap)}];`,
    `uniform vec4 trailMeta[${String(trailCap)}];`,
    `uniform vec4 trailPoints[${String(pointCap)}];`,
    "uniform int trailCount;",
    "uniform float porthole;",
    // How far a point lies outside every wake, in head radii (below 0 inside one). Ahead of a
    // moving air thing the cut stretches into a rounded nose; behind it a trail through the
    // points it passed narrows as they age until the smog closes, its edge churned by noise.
    "float wake(vec2 p, float churn)",
    "{",
    "    float m = 1e3;",
    `    for (int i = 0; i < ${String(trailCap)}; i++)`,
    "    {",
    "        if (i >= trailCount) break;",
    "        vec4 head = trailHeads[i];",
    "        vec4 meta = trailMeta[i];",
    "        vec2 d = p - head.xy;",
    "        if (dot(d, d) > meta.w * meta.w) continue;",
    "        float r = meta.z;",
    "        float moving = length(head.zw);",
    "        vec2 dir = moving > 0.0 ? head.zw / moving : vec2(1.0, 0.0);",
    "        float along = dot(d, dir);",
    "        float side = dot(d, vec2(-dir.y, dir.x));",
    "        float round = length(d) - r;",
    "        float bow = along > 0.0 ? length(vec2(side, along / 1.35)) - r : round;",
    "        m = min(m, mix(round, bow, moving) / r);",
    "        vec2 a = head.xy;",
    "        float ra = r;",
    "        float agea = 0.0;",
    "        int start = int(meta.x);",
    "        int count = int(meta.y);",
    `        for (int j = 0; j < ${String(pointsPerTrail)}; j++)`,
    "        {",
    "            if (j >= count) break;",
    "            vec4 b = trailPoints[start + j];",
    "            vec2 ab = b.xy - a;",
    "            float h = clamp(dot(p - a, ab) / max(dot(ab, ab), 1e-4), 0.0, 1.0);",
    "            float rr = mix(ra, b.z, h) * (1.0 + churn * 2.4 * mix(agea, b.w, h));",
    "            m = min(m, (length(p - a - ab * h) - rr) / r);",
    "            a = b.xy;",
    "            ra = b.z;",
    "            agea = b.w;",
    "        }",
    "    }",
    "    return m;",
    "}",
    // The smog left at a point once the wakes are cut out of it, plus `dither`. Near a wake the
    // dither stays off the smog's outer edge, where it would leave stray texels of the bank's
    // fray standing round the hole as a dotted outline.
    "float cloudAt(vec2 p, float dither)",
    "{",
    "    float t = cloudThickness(p);",
    "    if (t <= -0.02 || porthole < 0.5) return t + dither;",
    "    float churn = cloudNoise(p * 2.6 + vec2(cloudTime * 1.3, -cloudTime * 0.9)) * 0.65 + cloudNoise(p * 6.0 - vec2(cloudTime * 2.1, cloudTime * 1.7)) * 0.35 - 0.5;",
    "    float w = wake(p, churn);",
    "    t -= (1.0 - smoothstep(-0.35, 0.1, w)) * 0.5;",
    "    return t + dither * max(smoothstep(0.5, 2.0, w), smoothstep(0.02, 0.04, t));",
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
        wakeChunk,
        shader.fragmentShader.replace("#include <normal_fragment_begin>", [
            "float cloudShade = cloudAt(vCloudWorld.xz + cloudSlant * (cloudReach - vCloudWorld.y), 0.0);",
            // The smog's two steps, like the toon light.
            "diffuseColor.rgb *= mix(vec3(1.0), cloudShadowTint, step(0.0, cloudShade) * (0.6 + 0.4 * step(cloudCore, cloudShade)));",
            "#include <normal_fragment_begin>",
        ].join("\n")),
    ].join("\n");
}

// The air mask at the pixel pass's resolution: the ship's side in red, the enemies' in green, on black.
const airMask = new WebGLRenderTarget(frameWidth + 2 * margin, frameHeight + 2 * margin, { minFilter: NearestFilter, magFilter: NearestFilter, depthBuffer: false });
const flat = (mask: number): MeshBasicMaterial => new MeshBasicMaterial({ color: mask, blending: AdditiveBlending, depthTest: false, depthWrite: false });

/** The target the renderer draws the air mask into, and each layer with the flat material it is drawn in. */
export const airMaskSetup = {
    target: airMask,
    passes: [{ layer: airLayers.ship, material: flat(0xff0000) }, { layer: airLayers.enemy, material: flat(0x00ff00) }],
};

// Game pixels per texel of the frame.
const texelPixels = viewWidth / frameWidth;

const passUniforms = {
    ...shared,
    tDiffuse: { value: null },
    airMask: { value: airMask.texture },
    // The frame plus its margin in texels; it follows the frame's height.
    frame: { value: new Vector2(frameWidth + 2 * margin, frameHeight + 2 * margin) },
    // A world point on the camera's central ray, in tiles and game pixels.
    eye: { value: new Vector3() },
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
        "uniform vec2 moonward;",
        "uniform float xray;",
        "uniform vec3 cloudShade;",
        "uniform vec3 xrayShip;",
        "uniform vec3 xrayEnemy;",
        densityChunk,
        wakeChunk,
        // An ordered 4 × 4 dither, so the smog's few opacity steps blend on the pixel grid.
        "float bayer(vec2 c)",
        "{",
        "    int i = int(mod(c.x, 4.0)) + 4 * int(mod(c.y, 4.0));",
        "    int m[16] = int[16](0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5);",
        "    return (float(m[i]) + 0.5) / 16.0;",
        "}",
        "float masked(vec2 c, int channel) { return texture2D(airMask, c / frame)[channel]; }",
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
        "    float t = cloudAt(p, (bayer(texel) - 0.5) * 0.025);",
        "    if (t <= 0.0) { gl_FragColor = scene; return; }",
        "    float alpha = 0.4 + 0.2 * step(cloudCore, t);",
        // A crisp lit edge where the bank ends towards the moon (up-left on screen), a dark one
        // opposite. Only the bank's own edge: a wake's rim gets none, so it leaves no outline.
        "    vec3 lit = cloudZone(p).rgb;",
        "    vec3 tone = cloudThickness(p + moonward) <= 0.0 ? lit * 1.7 : cloudThickness(p - moonward) <= 0.0 ? lit * cloudShade * 2.2 : lit;",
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

/** Something in the air the cloud opens round: where it is and how big, in tiles, and what it is, so its wake can follow its path. */
export interface AirSpot {
    x: number;
    y: number;
    radius: number;
    key: object;
}

// The head of a wake: this many times the air thing's size plus a fixed margin.
const holeScale = 1.6;
const holeMargin = 0.45;
// A wake keeps a point each `spacing` tiles along the path and closes over `closeSeconds`; a
// jump further than `jump` tiles (a respawn) starts it afresh. Below `cruise` tiles a second
// the bow rounds off into a plain halo.
const spacing = 0.4;
const closeSeconds = 0.45;
const jump = 3;
const cruise = 2;

interface TrailPoint {
    x: number;
    y: number;
    time: number;
}

interface Trail {
    points: TrailPoint[];
    /** The air thing this frame, while it is still in the air: where, its head radius and which way it moves (scaled by how fast). */
    head: { x: number; y: number; r: number; dx: number; dy: number } | null;
}

const trails = new Map<object, Trail>();
let lastTime = 0;

// A point's radius once it has aged `age` of the way to closing: it widens a little as it spreads, then closes.
function closing(r: number, age: number): number
{
    return r * (1 + 0.3 * age) * Math.pow(1 - age, 1.3);
}

// Follows one air thing: keeps a point each `spacing` tiles along its path and works out its head.
function follow(spot: AirSpot, seconds: number, dt: number): void
{
    let trail = trails.get(spot.key);
    const newest = trail?.points[0];
    if (!trail || (newest && Math.hypot(spot.x - newest.x, spot.y - newest.y) > jump))
    {
        trail = { points: [], head: null };
        trails.set(spot.key, trail);
    }
    if (!newest || Math.hypot(spot.x - newest.x, spot.y - newest.y) >= spacing) {trail.points.unshift({ x: spot.x, y: spot.y, time: seconds });}
    // Which way it moves, from the newest point it left behind.
    const behind = trail.points.find(point => point.x !== spot.x || point.y !== spot.y);
    let [dx, dy] = [0, 0];
    if (behind)
    {
        const length = Math.hypot(spot.x - behind.x, spot.y - behind.y);
        const moving = Math.min(1, length / Math.max(seconds - behind.time, dt, 1e-3) / cruise);
        [dx, dy] = [(spot.x - behind.x) / length * moving, (spot.y - behind.y) / length * moving];
    }
    trail.head = { x: spot.x, y: spot.y, r: spot.radius * holeScale + holeMargin, dx, dy };
}

// The head radius each wake had while its air thing was in the air, for it to close from.
const lastRadius = new WeakMap<Trail, number>();

// Writes one wake into the uniforms from `used` on and returns the points used after it. A wake
// whose air thing is gone keeps closing from its newest point.
function writeTrail(trail: Trail, slot: number, used: number, seconds: number, shift: number): number
{
    const base = lastRadius.get(trail) ?? 0;
    const age = (point: TrailPoint): number => Math.min(1, (seconds - point.time) / closeSeconds);
    const newest = trail.points[0];
    const head = trail.head ?? (newest ? { x: newest.x, y: newest.y, r: closing(base, age(newest)), dx: 0, dy: 0 } : null);
    if (!head) {return used;}
    const r = Math.max(head.r, 0.05);
    trailHeads[slot]?.set(head.x + shift, head.y + shift, head.dx, head.dy);
    let reach = r * 2.4;
    let next = used;
    for (const point of trail.points.slice(0, pointCap - used))
    {
        trailPoints[next++]?.set(point.x + shift, point.y + shift, closing(base, age(point)), age(point));
        reach = Math.max(reach, Math.hypot(point.x - head.x, point.y - head.y) + base * 2);
    }
    trailMeta[slot]?.set(used, next - used, r, reach);
    return next;
}

// Drops a wake's closed points and says whether anything of it is left.
function keep(trail: Trail, seconds: number): boolean
{
    while (trail.points.length > pointsPerTrail || (trail.points.at(-1)?.time ?? seconds) < seconds - closeSeconds) {trail.points.pop();}
    if (trail.head) {lastRadius.set(trail, trail.head.r);}
    return trail.head !== null || trail.points.length > 0;
}

/** Moves the clouds to a time on the scene clock and cuts a wake through them for each given air thing. */
export function updateClouds(seconds: number, spots: readonly AirSpot[]): void
{
    cloudPass.enabled = effects.clouds;
    shared.cloudOn.value = effects.clouds ? 1 : 0;
    shared.cloudTime.value = seconds;
    shared.porthole.value = effects.porthole ? 1 : 0;
    passUniforms.xray.value = effects.xray ? 1 : 0;
    // The clock posed back (the checks do) leaves every remembered path in the future.
    if (seconds < lastTime) {trails.clear();}
    const dt = seconds - lastTime;
    lastTime = seconds;
    for (const trail of trails.values()) {trail.head = null;}
    for (const spot of spots) {follow(spot, seconds, dt);}
    // Air things are at the air layer; the cloud plane point over one lies this far along both axes.
    const shift = (cloudHeight - airAltitude) / tileHeight;
    let slot = 0;
    let used = 0;
    for (const [key, trail] of trails)
    {
        if (!keep(trail, seconds))
        {
            trails.delete(key);
            continue;
        }
        if (slot < trailCap) {used = writeTrail(trail, slot++, used, seconds, shift);}
    }
    shared.trailCount.value = slot;
}

/** Traces the view back onto the cloud plane from the placed camera, re-centres the zone map when the view has moved, and sizes the pass and the air mask to the frame. */
export function aimClouds(camera: Camera): void
{
    const frame = passUniforms.frame.value.set(frameWidth + 2 * margin, frameHeight + 2 * margin);
    if (airMask.width !== frame.x || airMask.height !== frame.y) {airMask.setSize(frame.x, frame.y);}
    const at = camera.position;
    const eye = passUniforms.eye.value.set(at.x, at.z, at.y / pixelHeight);
    // The cloud plane point at the centre of the view; the zone map is centred on it.
    const down = (cloudHeight - eye.z) / (tileHeight / 2) + eye.x + eye.y;
    const across = eye.x - eye.y;
    const originX = (Math.floor((across + down) / 2 / zoneStep) - zoneTexels / 2) * zoneStep;
    const originY = (Math.floor((down - across) / 2 / zoneStep) - zoneTexels / 2) * zoneStep;
    if (originX !== zoneOrigin.x || originY !== zoneOrigin.y) {fillZones(originX, originY);}
}

/** Whether the air mask needs drawing this frame: for the x-ray and the silhouettes, to keep air things sharp under the tilt-shift pass, or to keep smoke and haze off them. */
export function needsAirMask(): boolean
{
    return effects.xray || effects.tilt || effects.smoke || effects.haze;
}
