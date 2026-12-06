import type { Mesh } from "three";
import { AdditiveBlending, Color, InstancedBufferAttribute, InstancedMesh, Matrix4, PlaneGeometry, ShaderMaterial, Vector3 } from "three";

import { canalDrop, isCanalCut } from "./colony.ts";
import { effects } from "./effects.ts";
import { pixelHeight } from "./iso.ts";
import type { Role } from "./palette.ts";
import { color } from "./palette.ts";
import type { Skin, StructurePart } from "./structures.ts";
import { toon } from "./toon.ts";

// The colony canal's water: one toon-lit material for the plane each canal chunk lays under its
// cut ground, and the fake reflections on it. Both move on the scene clock and never touch the
// simulation.
//
// Seen from the fixed camera, the mirror image of a point `h` game pixels over the water lies on
// the water h / 16 tiles nearer the camera along both tile axes. So a reflection is a flat streak
// on the water plane, pointing at the camera from the foot of what it mirrors. Lying at water
// level, the cut ground hides all of a streak but what falls on open water.

const time = { value: 0 };
const lively = { value: 1 };

// Screen-aligned coordinates on the water, in tiles: `across` runs along the screen, `down` up
// and down it. Cells are two texels wide and one high, so the pattern stays on the pixel grid.
const waterCoords = [
    "float across = vWater.x - vWater.y;",
    "float down = vWater.x + vWater.y;",
    "vec2 cell = floor(vec2(across, down) * 10.6667);",
].join("\n");
const noise = [
    "float canalHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }",
    "float canalNoise(vec2 p)",
    "{",
    "    vec2 i = floor(p);",
    "    vec2 f = fract(p);",
    "    f = f * f * (3.0 - 2.0 * f);",
    "    return mix(mix(canalHash(i), canalHash(i + vec2(1.0, 0.0)), f.x), mix(canalHash(i + vec2(0.0, 1.0)), canalHash(i + vec2(1.0, 1.0)), f.x), f.y);",
    "}",
].join("\n");

/** The material of every canal water plane: oily slicks drifting as contour bands, with glints. */
export const waterMaterial = toon({ color: "untinted", emissive: "colonyCanalGlint" });
waterMaterial.onBeforeCompile = shader =>
{
    Object.assign(shader.uniforms, {
        canalTime: time,
        canalLively: lively,
        canalDeep: { value: new Color(color("colonyCanal")) },
        canalSheen: { value: new Color(color("colonyCanalSheen")) },
    });
    shader.vertexShader = "varying vec2 vWater;\n" + shader.vertexShader.replace("#include <project_vertex>", "#include <project_vertex>\nvWater = (modelMatrix * vec4(transformed, 1.0)).xz;");
    shader.fragmentShader = [
        "varying vec2 vWater;",
        "uniform float canalTime;",
        "uniform float canalLively;",
        "uniform vec3 canalDeep;",
        "uniform vec3 canalSheen;",
        noise,
        shader.fragmentShader
            .replace("#include <map_fragment>", [
                waterCoords,
                "vec2 flow = cell / 10.6667 * vec2(0.55, 1.7) + canalTime * vec2(0.11, -0.05);",
                "float slick = canalNoise(flow) + 0.4 * canalNoise(flow * 2.7 - canalTime * 0.07);",
                "float sheen = step(fract(slick * 3.0), 0.16) * step(0.45, slick);",
                "float glint = canalLively * step(0.992, canalHash(cell + floor(canalTime * 5.0))) * step(0.7, slick);",
                "diffuseColor.rgb = mix(canalDeep, canalSheen, sheen);",
            ].join("\n"))
            .replace("#include <emissivemap_fragment>", "totalEmissiveRadiance *= glint;"),
    ].join("\n");
};

/** Moves the water and its reflections to a time on the scene clock. Switched off, the water shader stands still. */
export function animateWater(seconds: number): void
{
    lively.value = effects.water ? 1 : 0;
    time.value = effects.water ? seconds : 0;
}

/** Places a chunk's water plane at the canal's level. */
export function placeWater(water: Mesh): void
{
    water.position.y = -canalDrop() * pixelHeight;
    water.receiveShadow = true;
}

// A streak breaks up into wavering dashes, one row of texels each; a wide one (a wall of windows)
// also into columns, so it reads as scattered lights rather than a sheet.
const reflectionMaterial = new ShaderMaterial({
    uniforms: { canalTime: time },
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
    vertexShader: [
        "varying vec2 vUv;",
        "varying vec2 vWater;",
        "varying vec3 vTint;",
        "varying float vWide;",
        "void main()",
        "{",
        "    vUv = uv;",
        "    vTint = instanceColor;",
        "    vWide = step(0.6, length(instanceMatrix[0].xyz));",
        "    vec4 world = modelMatrix * instanceMatrix * vec4(position, 1.0);",
        "    vWater = world.xz;",
        "    gl_Position = projectionMatrix * viewMatrix * world;",
        "}",
    ].join("\n"),
    fragmentShader: [
        "varying vec2 vUv;",
        "varying vec2 vWater;",
        "varying vec3 vTint;",
        "varying float vWide;",
        "uniform float canalTime;",
        noise,
        "void main()",
        "{",
        waterCoords,
        "    float wobble = sin(cell.y * 1.9 + canalTime * 2.6) * mix(0.3, 0.04, vWide);",
        "    float side = abs(vUv.x - 0.5 + wobble) * 2.0;",
        "    float row = step(0.3, canalHash(vec2(cell.y, floor(canalTime * 3.0 + canalHash(vec2(cell.y, 7.0)) * 3.0))));",
        "    float column = mix(1.0, step(0.55, canalHash(vec2(floor(cell.x / 2.0 + wobble * 8.0), floor(cell.y / 3.0)))), vWide);",
        "    float ends = smoothstep(0.0, 0.25, vUv.y) * smoothstep(1.0, 0.8, vUv.y);",
        "    float lit = step(side, 0.8) * row * column * ends;",
        "    if (lit < 0.05) {discard;}",
        "    gl_FragColor = vec4(vTint * lit, 1.0);",
        "}",
    ].join("\n"),
});

const quad = new PlaneGeometry(1, 1).rotateX(-Math.PI / 2);

// What each lit skin mirrors as, and how strongly.
const mirrored: Partial<Record<Skin, [Role, number]>> = {
    sign: ["colonyReflectSign", 0.5],
    core: ["colonyReflectCore", 0.6],
    hab: ["colonyReflectWindow", 0.22],
    windows: ["colonyReflectWindow", 0.22],
    windowsDense: ["colonyReflectWindow", 0.28],
    windowsSparse: ["colonyReflectWindow", 0.16],
};
const lampLight: [Role, number] = ["colonyReflectLamp", 0.8];
// A lamp's light smears into a streak this many game pixels longer than the lamp is tall.
const lampSmear = 12;
// Just over the water, so a streak never fights it for depth.
const lift = 0.2;

interface Streak {
    x: number;
    y: number;
    width: number;
    length: number;
    tint: Color;
}

function streakOf(part: StructurePart): Streak | null
{
    if (part.shape !== "box" && part.shape !== "cylinder") {return null;}
    const lamp = part.wall === "glow" && part.colour === "colonyLamp";
    const light = lamp ? lampLight : mirrored[part.wall ?? "plain"];
    if (!light) {return null;}
    const low = part.z + canalDrop();
    const high = low + part.height + (lamp ? lampSmear : 0);
    const mid = (low + high) / 32;
    const reach = (high - low) / 32;
    const half = (part.width + part.depth) / 4;
    // Kept only where its middle line or its flanks fall on open water.
    const spots = [[mid - reach, 0], [mid, 0], [mid + reach, 0], [mid, half], [mid, -half]] as const;
    if (!spots.some(([along, across]) => isCanalCut(Math.floor(part.x + along + across), Math.floor(part.y + along - across)))) {return null;}
    return { x: part.x + mid, y: part.y + mid, width: Math.max(0.3, half * 2 * Math.SQRT2), length: reach * 2 * Math.SQRT2, tint: new Color(color(light[0])).multiplyScalar(light[1]) };
}

const acrossAxis = new Vector3();
const upAxis = new Vector3(0, 1, 0);
const alongAxis = new Vector3();
const matrix = new Matrix4();

/** The reflections a chunk's lamps, signs and lit walls throw on the canal, as one instanced mesh, or null when none reaches water. */
export function reflections(parts: readonly StructurePart[]): InstancedMesh | null
{
    if (!effects.water) {return null;}
    const streaks = parts.flatMap(part => streakOf(part) ?? []);
    if (streaks.length === 0) {return null;}
    const mesh = new InstancedMesh(quad, reflectionMaterial, streaks.length);
    const tints = new Float32Array(streaks.length * 3);
    const level = (lift - canalDrop()) * pixelHeight;
    streaks.forEach((streak, i) =>
    {
        acrossAxis.set(1, 0, -1).multiplyScalar(streak.width / Math.SQRT2);
        alongAxis.set(1, 0, 1).multiplyScalar(streak.length / Math.SQRT2);
        mesh.setMatrixAt(i, matrix.makeBasis(acrossAxis, upAxis, alongAxis).setPosition(streak.x, level, streak.y));
        streak.tint.toArray(tints, i * 3);
    });
    mesh.instanceColor = new InstancedBufferAttribute(tints, 3);
    mesh.computeBoundingSphere();
    return mesh;
}
