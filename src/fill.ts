import { CanvasTexture, Color, LinearFilter, ShaderMaterial } from "three";
import { ShaderPass } from "three/examples/jsm/postprocessing/ShaderPass.js";

import { hudCanvas } from "./hud.ts";
import type { Tube } from "./intro.ts";
import { frameHeight, frameWidth } from "./iso.ts";
import { color } from "./palette.ts";

// The fill mode's last pass: when whole pixels would leave the window's limiting side short, the
// canvas is the stage's size in device pixels and this pass draws the frame into it, stretched the
// rest of the way. It samples sharp-bilinear: each texel stays a solid, even block and only its
// edge blends, across one device pixel, with its neighbour. The camera snap's leftover is applied
// here, to the sub-pixel, instead of by shifting the canvas, and the HUD is composited on top the
// same way, so the page's HUD canvas stays hidden while it runs.
//
// The CRT glass look rides on this pass too, fixed to the screen: the picture bulges slightly as
// if under curved tube glass (the middle stays one to one), its corners round off into the dark,
// it darkens towards the rim, red and blue refract apart there, and a faint, static sheen lies on
// the glass towards the moon. It is drawn in the frame's own proportions, so it fits the taller
// frame as it fits 640 × 360. As the page opens the tube warms up (intro.ts says how far): the
// picture is squeezed into a line round the middle, lit by the beam, and opens out from there, in the
// green and the scanlines of an old monochrome tube until it settles.
// Off, the shader is compiled without any of it.

const hud = new CanvasTexture(hudCanvas);
hud.minFilter = LinearFilter;
hud.magFilter = LinearFilter;
hud.generateMipmaps = false;
hud.premultiplyAlpha = true;

// How far the glass bulges: the bend grows with q² (q is 1 at an edge's middle, 2 in a corner).
const bulge = 0.008;

let hudWidth = hudCanvas.width;
let hudHeight = hudCanvas.height;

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
    // The frame in texels; its height follows the window.
    size: { value: [frameWidth, frameHeight] },
    // The dark the glass edge fades into, and the sheen's tint; this pass runs after the output
    // pass, so they stay in sRGB.
    rim: { value: new Color(color("glassRim")).convertLinearToSRGB() },
    sheen: { value: new Color(color("glassSheen")).convertLinearToSRGB() },
    // The beam's tint, how bright it is, and the shares of the tube's width and height the picture has opened to.
    beam: { value: new Color(color("glassBeam")).convertLinearToSRGB() },
    beamLight: { value: 0 },
    opened: { value: [1, 1] },
    // The monochrome's tint, and how far the picture is in it.
    phosphor: { value: new Color(color("phosphor")).convertLinearToSRGB() },
    green: { value: 0 },
};

const material = new ShaderMaterial({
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
        "uniform vec3 rim;",
        "uniform vec3 sheen;",
        "uniform vec2 size;",
        "uniform vec3 beam;",
        "uniform float beamLight;",
        "uniform vec2 opened;",
        "uniform vec3 phosphor;",
        "uniform float green;",
        // Sharp-bilinear: hold each pixel's colour and blend to the next only within `k` of the
        // edge between them, so the linear filter softens nothing but the edge.
        "vec4 sharp(sampler2D map, vec2 at, vec2 size, float k) {",
        "    vec2 t = at - 0.5;",
        "    vec2 f = clamp((fract(t) - 0.5) * k + 0.5, 0.0, 1.0);",
        "    return texture2D(map, (floor(t) + f + 0.5) / size);",
        "}",
        "vec3 overlayHud(vec3 colour, vec2 frame) {",
        "    vec4 hud = sharp(tHud, frame, size, sharpness);",
        "    return colour * (1.0 - hud.a) + hud.rgb;",
        "}",
        "vec3 picture(vec2 frame) {",
        "    vec3 scene = sharp(tDiffuse, (frame + offset) * texel, source, sharpness / texel).rgb;",
        // In portrait the score sits under the strongest reflection. Composite it once above the glass.
        "#ifdef GLASS",
        "    if (size.y > size.x) return scene;",
        "#endif",
        "    return overlayHud(scene, frame);",
        "}",
        "void main() {",
        "#ifdef GLASS",
        // From the screen's middle (0) to its edges (±1); q is 1 at an edge's middle, 2 in a corner.
        "    vec2 c = vUv * 2.0 - 1.0;",
        "    float q = dot(c, c);",
        // The bulge grows with q², so the middle third is one to one and the rim takes the bend.
        `    float bend = 1.0 + ${bulge.toFixed(3)} * q * q;`,
        // Warming up, the whole picture is squeezed into what has opened, with dark glass round it.
        "    vec2 at = c / opened;",
        "    float lit = step(max(abs(at.x), abs(at.y)), 1.0);",
        "    vec2 bent = at * bend;",
        "    vec2 frame = (bent * 0.5 + 0.5) * size;",
        // Red refracts outwards and blue inwards, from nothing in the middle to a device pixel or
        // two at the rim, whatever the scale.
        "    vec2 fringe = bent * 0.6 * q / sharpness;",
        "    vec3 colour = vec3(picture(frame + fringe).r, picture(frame).g, picture(frame - fringe).b);",
        // The tube's falloff: unseen in the middle, strong in the far corners.
        "    colour *= lit * (1.0 - 0.5 * pow(smoothstep(0.4, 2.0, q), 1.4));",
        // A soft glow on the glass in the upper left, towards the moon.
        "    float glow = 1.0 - smoothstep(0.0, 1.25, length((c - vec2(-0.85, 0.9)) * vec2(1.0, 1.4)));",
        "    colour += sheen * 0.1 * glow * glow;",
        "    if (size.y > size.x) colour = mix(colour, overlayHud(colour, frame), lit);",
        // A monochrome tube shows brightness alone, its brightest paler, in lines two texels apart.
        "    float light = max(colour.r, max(colour.g, colour.b));",
        "    float white = min(colour.r, min(colour.g, colour.b));",
        "    vec3 mono = mix(phosphor * light, vec3(light), 0.5 * white);",
        "    mono *= 0.86 + 0.14 * cos(frame.y * 3.14159265);",
        "    colour = mix(colour, mono, green);",
        // The beam lights what has opened, with a soft halo a few texels past it.
        "    vec2 past = max(abs(c) - opened, 0.0) * size;",
        "    colour += beam * beamLight * (exp(-dot(past, past) / 6.0) + 0.25 * exp(-length(past) / 14.0));",
        // The picture's edge, its corners rounded, fading into the dark over a few texels.
        "    vec2 inside = abs(c * bend) * 0.5 * size - (0.5 * size - 7.0);",
        "    float edge = length(max(inside, 0.0)) + min(max(inside.x, inside.y), 0.0) - 7.0;",
        "    gl_FragColor = vec4(mix(rim, colour, 1.0 - smoothstep(-3.5, 0.5, edge)), 1.0);",
        "#else",
        "    gl_FragColor = vec4(picture(vUv * size), 1.0);",
        "#endif",
        "}",
    ].join("\n"),
});

/** The fill pass; the renderer adds it last and turns it on while the frame fills the window past whole pixels or the glass look is on. */
export const fillPass = new ShaderPass(material);
fillPass.enabled = false;

/** Turns the CRT glass look on the fill pass on or off. */
export function setGlass(on: boolean): void
{
    if (("GLASS" in material.defines) === on) {return;}
    if (on) {material.defines.GLASS = "";}
    else {delete material.defines.GLASS;}
    material.needsUpdate = true;
}

/** Opens the glass's picture as far as the tube has warmed up. */
export function setTube(tube: Tube): void
{
    // Never nothing, which the shader divides by.
    uniforms.opened.value = [Math.max(tube.width, 0.001), tube.height];
    uniforms.beamLight.value = tube.beam;
    uniforms.green.value = tube.green;
}

/** The frame point, in texels from the top left, that shows at (u, v) across the stage (0 to 1 from its top left), through the glass when it is on. */
export function stageToFrame(u: number, v: number, glass: boolean): { x: number; y: number }
{
    const cx = 2 * u - 1;
    const cy = 2 * v - 1;
    const q = cx * cx + cy * cy;
    const bend = glass ? 1 + bulge * q * q : 1;
    return { x: (cx * bend * 0.5 + 0.5) * frameWidth, y: (cy * bend * 0.5 + 0.5) * frameHeight };
}

/** Aims the fill pass: the composer's frame size and pixels per texel, the snap's leftover offset into it in texels, and the device pixels per texel on screen. Takes the HUD as last drawn. */
export function aimFill(width: number, height: number, factor: number, offsetX: number, offsetY: number, devicePerTexel: number): void
{
    uniforms.source.value = [width, height];
    uniforms.texel.value = factor;
    uniforms.offset.value = [offsetX, offsetY];
    uniforms.sharpness.value = devicePerTexel;
    uniforms.size.value = [frameWidth, frameHeight];
    // A HUD canvas of a new size needs a new texture, not an upload into the old one.
    if (hudCanvas.width !== hudWidth || hudCanvas.height !== hudHeight)
    {
        hudWidth = hudCanvas.width;
        hudHeight = hudCanvas.height;
        hud.dispose();
    }
    hud.needsUpdate = true;
}
