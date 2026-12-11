import type { DepthTexture, OrthographicCamera } from "three";
import { Matrix4, Scene, Vector2 } from "three";

import { airMaskSetup } from "./clouds.ts";
import { frameHeight, frameWidth, margin } from "./iso.ts";

// What the smoke, the haze and the silhouettes (`src/silhouette.ts`) share: a scene of their own, drawn over the frame right after the
// pixel pass (so neither gets outlines nor casts shadows) and under the smog clouds, and a shader
// chunk that tests against the frame's depth and air mask. Nothing here may cover an air thing:
// smoke and haze leave out every texel the mask marks, and one texel round it. Visual only.

/** The scene the smoke, the haze and the silhouettes are drawn from, over the pixel pass's frame. */
export const atmosphere = new Scene();

/** Uniforms every atmosphere material shares; a material takes them by reference. */
export const atmosphereUniforms = {
    airTime: { value: 0 },
    airDepth: { value: null as DepthTexture | null },
    airMask: { value: airMaskSetup.target.texture },
    airFrame: { value: new Vector2(frameWidth + 2 * margin, frameHeight + 2 * margin) },
    // Canvas pixels per texel of the frame.
    airFactor: { value: 1 },
    // From clip space back to the scene.
    airUnproject: { value: new Matrix4() },
};

/** Fragment helpers: the frame's texel, its depth, whether something in the air is there, an ordered dither and smooth noise. */
export const atmosphereChunk = [
    "uniform float airTime;",
    "uniform sampler2D airDepth;",
    "uniform sampler2D airMask;",
    "uniform vec2 airFrame;",
    "uniform float airFactor;",
    "vec2 airTexel() { return floor(gl_FragCoord.xy / airFactor) + 0.5; }",
    "float depthAt(vec2 c) { return texture2D(airDepth, c / airFrame).r; }",
    "float maskAt(vec2 c) { vec2 m = texture2D(airMask, c / airFrame).rg; return max(m.r, m.g); }",
    "bool inAir(vec2 c)",
    "{",
    "    return maskAt(c) + maskAt(c + vec2(1.0, 0.0)) + maskAt(c - vec2(1.0, 0.0)) + maskAt(c + vec2(0.0, 1.0)) + maskAt(c - vec2(0.0, 1.0)) > 0.5;",
    "}",
    "const float airBayer[16] = float[16](0.0, 8.0, 2.0, 10.0, 12.0, 4.0, 14.0, 6.0, 3.0, 11.0, 1.0, 9.0, 15.0, 7.0, 13.0, 5.0);",
    "float dither(vec2 c) { ivec2 i = ivec2(mod(c, 4.0)); return (airBayer[i.y * 4 + i.x] + 0.5) / 16.0; }",
    "float airHash(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }",
    "float airNoise(vec2 p)",
    "{",
    "    vec2 i = floor(p);",
    "    vec2 f = fract(p);",
    "    f = f * f * (3.0 - 2.0 * f);",
    "    return mix(mix(airHash(i), airHash(i + vec2(1.0, 0.0)), f.x), mix(airHash(i + vec2(0.0, 1.0)), airHash(i + vec2(1.0, 1.0)), f.x), f.y);",
    "}",
].join("\n");

/** Moves the smoke and the haze to a time on the scene clock. */
export function moveAtmosphere(seconds: number): void
{
    atmosphereUniforms.airTime.value = seconds;
}

/** Aims the atmosphere through the placed camera at the frame it is drawn over: its depth, and the canvas pixels per texel. */
export function aimAtmosphere(camera: OrthographicCamera, depth: DepthTexture, factor: number): void
{
    atmosphereUniforms.airFrame.value.set(frameWidth + 2 * margin, frameHeight + 2 * margin);
    atmosphereUniforms.airDepth.value = depth;
    atmosphereUniforms.airFactor.value = factor;
    atmosphereUniforms.airUnproject.value.multiplyMatrices(camera.matrixWorld, camera.projectionMatrixInverse);
}
