import type { DepthTexture } from "three";
import { BasicShadowMap, Color, DirectionalLight, HemisphereLight, Matrix4, NoToneMapping, Scene, Vector2, Vector3, WebGLRenderer } from "three";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { RenderPixelatedPass } from "three/examples/jsm/postprocessing/RenderPixelatedPass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";

import { aimAtmosphere, atmosphere } from "./atmosphere.ts";
import { aimClouds, airMaskSetup, cloudPass, needsAirMask } from "./clouds.ts";
import { effects } from "./effects.ts";
import type { ScreenPoint } from "./iso.ts";
import { camera, frameHeight, frameWidth, margin, placeCamera, sceneCamera, toScene } from "./iso.ts";
import { color } from "./palette.ts";
import { aimTilt, tiltPass } from "./tilt.ts";

// The one place that talks to WebGL: the scene is rendered at 640 × 360 plus a one-texel margin
// with banded toon light and edge outlines, and the canvas is scaled up by whole pixels inside a
// clipping stage. Each frame the canvas shifts by what the camera's texel snap left out, so
// scrolling moves in screen pixels while the art stays on its grid.

const view = document.querySelector("canvas");
const stage = view?.parentElement;
if (!view || !stage) {throw new Error("Starwake needs its <canvas> inside a stage in the page.");}
/** The page's game canvas: the 640 × 360 frame plus its margin. */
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

// The scene's own depth, which the pixel pass renders anyway; three.js keeps the target private.
const sceneDepth = (pixelPass as unknown as { _beautyRenderTarget: { depthTexture: DepthTexture } })._beautyRenderTarget.depthTexture;

let scale = 1;

/** How many canvas pixels the passes after the pixel pass get per texel: the frame's own, twice it, or the display's. The scene itself stays 640 × 360. */
export type RenderScale = "1" | "2" | "native";
const renderScales: readonly RenderScale[] = ["1", "2", "native"];
const asked = new URLSearchParams(location.search).get("res");
let renderScale: RenderScale = renderScales.find(mode => mode === asked) ?? "1";
let applied = 0;

// Resizes the canvas and every pass to the render scale; the pixel pass keeps rendering 640 × 360.
function applyScale(): void
{
    const factor = renderScale === "native" ? Math.max(1, Math.round(scale * devicePixelRatio)) : Number(renderScale);
    if (factor === applied) {return;}
    applied = factor;
    const width = (frameWidth + 2 * margin) * factor;
    const height = (frameHeight + 2 * margin) * factor;
    renderer.setSize(width, height, false);
    pixelPass.setPixelSize(factor);
    composer.setSize(width, height);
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

/** Scales the stage to fit the window by whole pixels and returns that factor. */
export function resize(): number
{
    scale = Math.max(1, Math.floor(Math.min(innerWidth / frameWidth, innerHeight / frameHeight)));
    stage?.style.setProperty("width", frameWidth * scale + "px");
    stage?.style.setProperty("height", frameHeight * scale + "px");
    canvas.style.width = (frameWidth + 2 * margin) * scale + "px";
    canvas.style.height = (frameHeight + 2 * margin) * scale + "px";
    applyScale();
    return scale;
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
    atmospherePass.enabled = effects.smoke || effects.haze || effects.xray;
    aimAtmosphere(sceneCamera, sceneDepth, applied);
    aimTilt(sceneCamera, sceneDepth);
    if (needsAirMask()) {drawAirMask();}
    composer.render();
    shift(rest);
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
