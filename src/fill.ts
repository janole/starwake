import { CanvasTexture, LinearFilter, ShaderMaterial } from "three";
import { ShaderPass } from "three/examples/jsm/postprocessing/ShaderPass.js";

import { hudCanvas } from "./hud.ts";
import { frameHeight, frameWidth } from "./iso.ts";

// The fill mode's last pass: when whole pixels would leave the window's limiting side short, the
// canvas is the stage's size in device pixels and this pass draws the frame into it, stretched the
// rest of the way. It samples sharp-bilinear: each texel stays a solid, even block and only its
// edge blends, across one device pixel, with its neighbour. The camera snap's leftover is applied
// here, to the sub-pixel, instead of by shifting the canvas, and the HUD is composited on top the
// same way, so the page's HUD canvas stays hidden while it runs.

const hud = new CanvasTexture(hudCanvas);
hud.minFilter = LinearFilter;
hud.magFilter = LinearFilter;
hud.generateMipmaps = false;
hud.premultiplyAlpha = true;

const uniforms = {
    tDiffuse: { value: null },
    tHud: { value: hud },
    // The composer's frame in its own pixels, and how many of them a texel spans.
    source: { value: [1, 1] },
    texel: { value: 1 },
    // Where the stage's corner lies in the frame, in texels from its bottom left.
    offset: { value: [0, 0] },
    // Device pixels per texel.
    sharpness: { value: 1 },
};

/** The fill pass; the renderer adds it last and turns it on only while the frame fills the window past whole pixels. */
export const fillPass = new ShaderPass(new ShaderMaterial({
    uniforms,
    vertexShader: [
        "varying vec2 vUv;",
        "void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }",
    ].join("\n"),
    fragmentShader: [
        "varying vec2 vUv;",
        "uniform sampler2D tDiffuse;",
        "uniform sampler2D tHud;",
        "uniform vec2 source;",
        "uniform float texel;",
        "uniform vec2 offset;",
        "uniform float sharpness;",
        // Sharp-bilinear: hold each pixel's colour and blend to the next only within `k` of the
        // edge between them, so the linear filter softens nothing but the edge.
        "vec4 sharp(sampler2D map, vec2 at, vec2 size, float k) {",
        "    vec2 t = at - 0.5;",
        "    vec2 f = clamp((fract(t) - 0.5) * k + 0.5, 0.0, 1.0);",
        "    return texture2D(map, (floor(t) + f + 0.5) / size);",
        "}",
        "void main() {",
        `    vec2 frame = vUv * vec2(${String(frameWidth)}.0, ${String(frameHeight)}.0);`,
        "    vec4 scene = sharp(tDiffuse, (frame + offset) * texel, source, sharpness / texel);",
        `    vec4 hud = sharp(tHud, frame, vec2(${String(frameWidth)}.0, ${String(frameHeight)}.0), sharpness);`,
        "    gl_FragColor = vec4(scene.rgb * (1.0 - hud.a) + hud.rgb, 1.0);",
        "}",
    ].join("\n"),
}));
fillPass.enabled = false;

/** Aims the fill pass: the composer's frame size and pixels per texel, the snap's leftover offset into it in texels, and the device pixels per texel on screen. Takes the HUD as last drawn. */
export function aimFill(width: number, height: number, factor: number, offsetX: number, offsetY: number, devicePerTexel: number): void
{
    uniforms.source.value = [width, height];
    uniforms.texel.value = factor;
    uniforms.offset.value = [offsetX, offsetY];
    uniforms.sharpness.value = devicePerTexel;
    hud.needsUpdate = true;
}
