import type { DepthTexture, OrthographicCamera } from "three";
import { ShaderMaterial, Vector3 } from "three";
import { ShaderPass } from "three/examples/jsm/postprocessing/ShaderPass.js";

import { airMaskSetup } from "./clouds.ts";
import { effects } from "./effects.ts";
import { frameHeight, frameWidth, margin, toScene } from "./iso.ts";

// The tilt-shift experiment: a post pass that blurs each pixel by how far it lies from a focus
// band round the ship, and lifts saturation and contrast, for a miniature look. The band is
// driven by the depth buffer (a tower crossing the band stays sharp, since height moves depth
// a third as fast as ground does per screen pixel) or by plain screen height. Air things stay
// sharp wherever they fly, through the clouds' air mask. Visual only.

/** The pass's strengths: the band's half-width and the ramp to full blur (scene units of screen height), the blur's radius in texels of the frame, and the saturation and contrast lifts. */
export const tilt = { band: 2, ramp: 3.5, blur: 3, saturation: 0.35, contrast: 0.12 };

/** The name of one of the pass's strengths. */
export type TiltSetting = keyof typeof tilt;

// `?tilt=band:1.5,blur:3` in the page's address sets any of the strengths.
for (const pair of new URLSearchParams(location.search).get("tilt")?.split(",") ?? [])
{
    const [name, value] = pair.split(":");
    if (name && name in tilt && Number.isFinite(Number(value))) {tilt[name as TiltSetting] = Number(value);}
}

// Discs of golden-angle taps (Vogel), so a few dozen samples cover the blur evenly.
const taps = 32;

const uniforms = {
    tDiffuse: { value: null },
    tDepth: { value: null as DepthTexture | null },
    airMask: { value: airMaskSetup.target.texture },
    useDepth: { value: 1 },
    // The focus: its depth-buffer value and its height on screen (0 at the bottom).
    focusDepth: { value: 0.5 },
    focusY: { value: 0.5 },
    // Scene units the depth buffer spans, scaled by tan 30° so ground matches screen height.
    depthUnits: { value: 1 },
    // Scene units the frame spans top to bottom.
    screenUnits: { value: 1 },
    band: { value: tilt.band },
    ramp: { value: tilt.ramp },
    blur: { value: tilt.blur },
    saturation: { value: tilt.saturation },
    contrast: { value: tilt.contrast },
    texel: { value: [1 / (frameWidth + 2 * margin), 1 / (frameHeight + 2 * margin)] },
};

/** The tilt-shift pass; the renderer adds it after the outline, cloud and bloom passes. */
export const tiltPass = new ShaderPass(new ShaderMaterial({
    uniforms,
    vertexShader: [
        "varying vec2 vUv;",
        "void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }",
    ].join("\n"),
    fragmentShader: [
        "varying vec2 vUv;",
        "uniform sampler2D tDiffuse;",
        "uniform sampler2D tDepth;",
        "uniform sampler2D airMask;",
        "uniform float useDepth;",
        "uniform float focusDepth;",
        "uniform float focusY;",
        "uniform float depthUnits;",
        "uniform float screenUnits;",
        "uniform float band;",
        "uniform float ramp;",
        "uniform float blur;",
        "uniform float saturation;",
        "uniform float contrast;",
        "uniform vec2 texel;",
        "void main()",
        "{",
        "    float off = useDepth > 0.5",
        "        ? abs(texture2D(tDepth, vUv).r - focusDepth) * depthUnits",
        "        : abs(vUv.y - focusY) * screenUnits;",
        "    vec2 air = texture2D(airMask, vUv).rg;",
        "    float radius = smoothstep(band, band + ramp, off) * blur * (1.0 - max(air.r, air.g));",
        // Taps landing on an air thing are left out, so a sharp ship or boss doesn't bleed a halo
        // of its own colours into the blurred ground round it.
        "    vec4 sum = vec4(0.0);",
        "    float weight = 0.0;",
        "    if (radius > 0.0)",
        "    {",
        `        for (int i = 0; i < ${String(taps)}; i++)`,
        "        {",
        "            float a = float(i) * 2.39996323;",
        `            float r = sqrt((float(i) + 0.5) / ${taps.toFixed(1)}) * radius;`,
        "            vec2 at = vUv + vec2(cos(a), sin(a)) * r * texel;",
        "            vec2 tapAir = texture2D(airMask, at).rg;",
        "            float w = 1.0 - min(1.0, max(tapAir.r, tapAir.g));",
        "            sum += texture2D(tDiffuse, at) * w;",
        "            weight += w;",
        "        }",
        "    }",
        "    vec3 blurred = weight > 0.0 ? sum.rgb / weight : texture2D(tDiffuse, vUv).rgb;",
        "    vec3 c = pow(max(blurred, 0.0), vec3(1.0 / 2.2));",
        "    float luma = dot(c, vec3(0.2126, 0.7152, 0.0722));",
        "    c = mix(vec3(luma), c, 1.0 + saturation);",
        "    c = (c - 0.5) * (1.0 + contrast) + 0.5;",
        "    gl_FragColor = vec4(pow(max(c, 0.0), vec3(2.2)), 1.0);",
        "}",
    ].join("\n"),
}));

const focus = new Vector3();
const ground = new Vector3();

/** Sets the world point the band centres on: halfway between the ship and the ground under it. */
export function focusTilt(x: number, y: number, altitude: number): void
{
    toScene(x, y, altitude / 2, focus);
}

/** Aims the pass through the placed camera and hands it the scene's depth; called once a frame. */
export function aimTilt(camera: OrthographicCamera, depth: DepthTexture): void
{
    tiltPass.enabled = effects.tilt;
    if (!effects.tilt) {return;}
    uniforms.texel.value[0] = 1 / (frameWidth + 2 * margin);
    uniforms.texel.value[1] = 1 / (frameHeight + 2 * margin);
    ground.copy(focus).project(camera);
    uniforms.band.value = tilt.band;
    uniforms.ramp.value = tilt.ramp;
    uniforms.blur.value = tilt.blur;
    uniforms.saturation.value = tilt.saturation;
    uniforms.contrast.value = tilt.contrast;
    uniforms.tDepth.value = depth;
    uniforms.useDepth.value = effects.tiltDepth ? 1 : 0;
    uniforms.focusDepth.value = ground.z * 0.5 + 0.5;
    uniforms.focusY.value = ground.y * 0.5 + 0.5;
    uniforms.depthUnits.value = (camera.far - camera.near) * Math.tan(Math.PI / 6);
    uniforms.screenUnits.value = (camera.top - camera.bottom) / camera.zoom;
}
