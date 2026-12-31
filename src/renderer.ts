import type { DepthTexture } from "three";
import { BasicShadowMap, Color, DirectionalLight, HemisphereLight, Matrix4, NoToneMapping, Scene, Vector2, Vector3, WebGLRenderer } from "three";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { RenderPixelatedPass } from "three/examples/jsm/postprocessing/RenderPixelatedPass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";

import { aimAtmosphere, atmosphere } from "./atmosphere.ts";
import { bossShadowShown } from "./boss-shadow.ts";
import { aimClouds, airMaskSetup, cloudPass, needsAirMask } from "./clouds.ts";
import { effects } from "./effects.ts";
import { aimFill, fillPass, setGlass } from "./fill.ts";
import type { FrameShape, ScreenPoint } from "./iso.ts";
import { applyFrame, camera, frameHeight, frameWidth, margin, placeCamera, sceneCamera, setFrame, toScene } from "./iso.ts";
import { color } from "./palette.ts";
import { aimTilt, tiltPass } from "./tilt.ts";

// The one place that talks to WebGL: the scene is rendered at the live frame size plus a one-texel margin
// with banded toon light and edge outlines, and the canvas is scaled up by whole pixels inside a
// clipping stage. Each frame the canvas shifts by what the camera's texel snap left out, so
// scrolling moves in screen pixels while the art stays on its grid. When whole pixels would leave
// the window's limiting side short, the fill pass stretches the frame the rest of the way instead
// (see fill.ts); `?fit=whole` keeps whole pixels only. The CRT glass look is drawn by the fill pass
// too, so while it is on the fill pass runs at whole pixels as well.

const view = document.querySelector("canvas");
const stage = view?.parentElement;
if (!view || !stage) {throw new Error("Starwake needs its <canvas> inside a stage in the page.");}
/** The page's game canvas: the frame plus its margin. */
export const canvas: HTMLCanvasElement = view;

const renderer = new WebGLRenderer({ canvas, antialias: false, powerPreference: "high-performance" });
renderer.setPixelRatio(1);
renderer.setSize(frameWidth + 2 * margin, frameHeight + 2 * margin, false);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = BasicShadowMap;
renderer.toneMapping = NoToneMapping;
// The pixel pass renders the scene more than once a frame; count the whole frame.
renderer.info.autoReset = false;

/** The scene everything is added to. */
export const scene = new Scene();
scene.background = new Color(color("sky"));

// A cold moon with shadows and a dim purple sky fill.
scene.add(new HemisphereLight(color("skyLight"), color("groundLight"), 1.6));
const moon = new DirectionalLight(color("moonlight"), 2.4);
const shadowReach = 16;
const shadowMapSize = 2048;
moon.castShadow = true;
moon.shadow.mapSize.set(shadowMapSize, shadowMapSize);
Object.assign(moon.shadow.camera, { left: -shadowReach, right: shadowReach, top: shadowReach, bottom: -shadowReach, near: 0.5, far: 60 });
moon.shadow.bias = -0.0008;
scene.add(moon, moon.target);

// The moon shines from this offset; its shadow map moves in whole shadow texels so edges hold still.
const moonOffset = new Vector3(-9, 12, -2);
const moonRight = new Vector3();
const moonUp = new Vector3();
new Matrix4().lookAt(moonOffset, new Vector3(), new Vector3(0, 1, 0)).extractBasis(moonRight, moonUp, new Vector3());
const shadowTexel = (2 * shadowReach) / shadowMapSize;
const target = new Vector3();

function placeMoon(): void
{
    toScene(camera.x, camera.y, 0, target);
    const r = Math.round(target.dot(moonRight) / shadowTexel) * shadowTexel - target.dot(moonRight);
    const u = Math.round(target.dot(moonUp) / shadowTexel) * shadowTexel - target.dot(moonUp);
    target.addScaledVector(moonRight, r).addScaledVector(moonUp, u);
    moon.target.position.copy(target);
    moon.position.copy(target).add(moonOffset);
}

// The air things alone, flat on black, for the clouds' x-ray; the moon's shadow map is left as
// the frame drew it.
function drawAirMask(): void
{
    const background = scene.background;
    scene.background = null;
    renderer.shadowMap.autoUpdate = false;
    renderer.autoClear = false;
    renderer.setRenderTarget(airMaskSetup.target);
    renderer.clear();
    for (const pass of airMaskSetup.passes)
    {
        scene.overrideMaterial = pass.material;
        sceneCamera.layers.set(pass.layer);
        renderer.render(scene, sceneCamera);
    }
    renderer.setRenderTarget(null);
    renderer.autoClear = true;
    renderer.shadowMap.autoUpdate = true;
    sceneCamera.layers.set(0);
    scene.overrideMaterial = null;
    scene.background = background;
}

const composer = new EffectComposer(renderer);
composer.setPixelRatio(1);
composer.setSize(frameWidth + 2 * margin, frameHeight + 2 * margin);
const pixelPass = new RenderPixelatedPass(1, scene, sceneCamera, { normalEdgeStrength: 0.35, depthEdgeStrength: 0.5 });
composer.addPass(pixelPass);
// Smoke, haze and the silhouettes of hidden air things, drawn onto that frame as it is.
const atmospherePass = new RenderPass(atmosphere, sceneCamera);
atmospherePass.clear = false;
composer.addPass(atmospherePass);
// Bloom over whatever is brighter than lit surfaces get: windows, lamps, the reactor, orbs and bolts.
const bloom = new UnrealBloomPass(new Vector2(frameWidth + 2 * margin, frameHeight + 2 * margin), 0.55, 0.35, 0.8);
composer.addPass(cloudPass);
composer.addPass(bloom);
composer.addPass(tiltPass);
composer.addPass(new OutputPass());
composer.addPass(fillPass);

// The scene's own depth, which the pixel pass renders anyway; three.js keeps the target private.
const sceneDepth = (pixelPass as unknown as { _beautyRenderTarget: { depthTexture: DepthTexture } })._beautyRenderTarget.depthTexture;

let scale = 1;

/** How the stage fits the window: past whole pixels to fill its limiting side, or by whole pixels only. */
export type Fit = "fill" | "whole";
let fit: Fit = new URLSearchParams(location.search).get("fit") === "whole" ? "whole" : "fill";
// Fill only when whole pixels leave more than this share of the limiting side short.
const fillSlack = 0.02;
// Whether the fill pass draws the frame (past whole pixels, or under the glass), and the canvas's
// size in device pixels while it does.
let filling = false;
const filled = { width: 0, height: 0 };

/** How many canvas pixels the passes after the pixel pass get per texel: the frame's own, twice it, or the display's. The scene itself stays one pixel per texel. */
export type RenderScale = "1" | "2" | "native";
const renderScales: readonly RenderScale[] = ["1", "2", "native"];
const asked = new URLSearchParams(location.search).get("res");
let renderScale: RenderScale = renderScales.find(mode => mode === asked) ?? "1";
let applied = 0;
let appliedWidth = 0;
let appliedHeight = 0;

// Resizes the canvas and every pass to the render scale and the frame dimensions; the pixel pass
// keeps rendering one pixel per texel.
function applyScale(): void
{
    const factor = renderScale === "native" ? Math.max(1, Math.round(scale * devicePixelRatio)) : Number(renderScale);
    if (factor === applied && frameWidth === appliedWidth && frameHeight === appliedHeight) {return;}
    applied = factor;
    appliedWidth = frameWidth;
    appliedHeight = frameHeight;
    const width = (frameWidth + 2 * margin) * factor;
    const height = (frameHeight + 2 * margin) * factor;
    pixelPass.setPixelSize(factor);
    composer.setSize(width, height);
    sizeCanvas();
}

// The canvas holds the composer's frame as is, or, filling, the stage in device pixels.
function sizeCanvas(): void
{
    const width = filling ? filled.width : (frameWidth + 2 * margin) * applied;
    const height = filling ? filled.height : (frameHeight + 2 * margin) * applied;
    if (canvas.width !== width || canvas.height !== height) {renderer.setSize(width, height, false);}
}

/** Sets the render scale. */
export function setRenderScale(mode: RenderScale): void
{
    renderScale = mode;
    applyScale();
}

/** Moves to the next render scale and returns it. */
export function nextRenderScale(): RenderScale
{
    setRenderScale(renderScales[(renderScales.indexOf(renderScale) + 1) % renderScales.length] ?? "1");
    return renderScale;
}

/** The render scale in use, and the canvas pixels per texel it gives. */
export function renderScaleState(): { mode: RenderScale; factor: number }
{
    return { mode: renderScale, factor: applied };
}

interface Viewport {
    width: number;
    height: number;
    portrait: boolean;
    safeTop: number;
    controls: number;
}

let lastViewport: Viewport | undefined;
let lastFrame: FrameShape | undefined;

function needsStretch(room: number, whole: number, touch: boolean): boolean
{
    return fit === "fill" && (Math.abs(room / whole - 1) > fillSlack || touch && room < 1);
}

// Gives the frame a replay's own shape or the window's; true if it fills a portrait screen to its edges.
function shapeFrame(width: number, height: number, viewport?: Viewport, frame?: FrameShape): boolean
{
    if (frame)
    {
        applyFrame(frame);
        return false;
    }
    const portrait = fit === "fill" && viewport?.portrait === true;
    setFrame(fit === "fill" ? height / width : 9 / 16, portrait, viewport?.safeTop, viewport?.controls);
    return portrait;
}

/** Fits the stage and returns its CSS pixels per texel. A replay's `frame` keeps its own shape, whole inside the window with bars round it. */
export function resize(viewport?: Viewport, frame?: FrameShape): number
{
    lastViewport = viewport;
    lastFrame = frame;
    const { width, height } = viewport ?? { width: innerWidth, height: innerHeight };
    const portrait = shapeFrame(width, height, viewport, frame);
    const room = portrait ? width / frameWidth : Math.min(width / frameWidth, height / frameHeight);
    const whole = Math.max(1, Math.floor(room));
    const stretch = portrait || frame !== undefined && room < 1 || needsStretch(room, whole, viewport !== undefined);
    filling = stretch || effects.glass;
    if (filling)
    {
        const across = stretch ? room : whole;
        filled.width = Math.round(frameWidth * across * devicePixelRatio);
        filled.height = Math.round(frameHeight * across * devicePixelRatio);
        scale = filled.width / devicePixelRatio / frameWidth;
    }
    else {scale = whole;}
    fillPass.enabled = filling;
    setGlass(effects.glass);
    stage?.classList.toggle("fill", filling);
    stage?.style.setProperty("width", frameWidth * scale + "px");
    stage?.style.setProperty("height", frameHeight * scale + "px");
    const border = filling ? 0 : 2 * margin;
    canvas.style.width = (frameWidth + border) * scale + "px";
    canvas.style.height = (frameHeight + border) * scale + "px";
    if (filling) {canvas.style.transform = "none";}
    applyScale();
    sizeCanvas();
    return scale;
}

/** Sets how the stage fits the window and fits it again. */
export function setFit(mode: Fit): void
{
    fit = mode;
    resize(lastViewport, lastFrame);
}

/** How the stage fits the window, whether the fill pass draws it now (past whole pixels or under the glass), and its CSS pixels per texel. */
export function fitState(): { mode: Fit; filling: boolean; scale: number }
{
    return { mode: fit, filling, scale };
}

// Shifts the scaled-up canvas by the snap's leftover (camera right → world left, up → down),
// rounded to device pixels.
function shift(rest: ScreenPoint): void
{
    const device = (value: number): number => Math.round(value * devicePixelRatio) / devicePixelRatio;
    const x = device(-(margin + rest.x) * scale);
    const y = device(-(margin - rest.y) * scale);
    canvas.style.transform = `translate(${String(x)}px, ${String(y)}px)`;
}

// The camera snap's leftover in the last frame, in texels.
let lastRest: ScreenPoint = { x: 0, y: 0 };

/** The camera snap's leftover in the last frame (right, up), in texels: what the canvas is shifted by. */
export function frameRest(): ScreenPoint
{
    return lastRest;
}

/** Renders one frame through the snapped camera and shifts the canvas to match. */
export function render(): void
{
    renderer.info.reset();
    const rest = placeCamera();
    lastRest = rest;
    placeMoon();
    aimClouds(sceneCamera);
    bloom.enabled = effects.bloom;
    atmospherePass.enabled = effects.smoke || effects.haze || effects.xray || bossShadowShown();
    aimAtmosphere(sceneCamera, sceneDepth, applied);
    aimTilt(sceneCamera, sceneDepth);
    if (needsAirMask()) {drawAirMask();}
    if (filling)
    {
        const factor = applied;
        aimFill((frameWidth + 2 * margin) * factor, (frameHeight + 2 * margin) * factor, factor, margin + rest.x, margin + rest.y, filled.width / frameWidth);
    }
    composer.render();
    if (!filling) {shift(rest);}
}

/** What the last frame cost the GPU, and how many geometries and textures it holds. */
export interface FrameStats {
    calls: number;
    triangles: number;
    geometries: number;
    textures: number;
}

/** Counts from the last rendered frame. */
export function frameStats(): FrameStats
{
    const { render: drawn, memory } = renderer.info;
    return { calls: drawn.calls, triangles: drawn.triangles, geometries: memory.geometries, textures: memory.textures };
}

const gl = renderer.getContext();
const lastPixel = new Uint8Array(4);

/** Waits until the GPU has finished the frame just rendered, by reading one pixel of it back. */
export function finishFrame(): void
{
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, lastPixel);
}

/** What draws the game: its name, whether that is the CPU, whether the context is lost, and how many shaders failed to compile or link. */
export function gpuState(): { name: string; software: boolean; lost: boolean; brokenShaders: number }
{
    const info = gl.getExtension("WEBGL_debug_renderer_info");
    const name = String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
    const broken = (renderer.info.programs ?? []).filter(program => (program as { diagnostics?: { runnable: boolean } }).diagnostics?.runnable === false);
    return { name, software: /swiftshader|llvmpipe|softpipe|software|basic render/i.test(name), lost: gl.isContextLost(), brokenShaders: broken.length };
}
