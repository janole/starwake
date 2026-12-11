import { OrthographicCamera, Vector3 } from "three";

import { clock } from "./clock.ts";

// World positions are (x, y, z): tile units on the ground, z in game pixels up. This is the only
// module that maps them into the Three.js scene (tile x → X, tile y → Z, height → Y) and it owns
// the camera: orthographic, at the 2:1 isometric angle (30° down, 45° round), snapped to whole
// texels of the frame so the world never shimmers. The frame is 640 texels wide and grows from 360
// to 400 tall with the window's aspect (16:9 to 16:10): a taller window shows more world, not bars.

/** Width of one ground tile on screen, in game pixels. */
export const tileWidth = 32;
/** Height of one ground tile on screen, in game pixels. */
export const tileHeight = 16;

/** The internal resolution the scene is rendered at, before scaling up: always 640 texels wide. */
export const frameWidth = 640;
/** The frame's least height in texels: 16:9. */
export const minFrameHeight = 360;
/** The frame's greatest height in texels: 16:10. */
export const maxFrameHeight = 400;
/** The frame's current height in texels, from 360 to 400 with the window; set by `setFrameHeight`. */
export let frameHeight = minFrameHeight;
/** Texels rendered round the frame on every side, for the smooth camera to shift into. */
export const margin = 1;

/** The view in game pixels: four texels of the frame show three game pixels, so 640 texels show 480. */
export const viewWidth = 480;
/** The view's current height in game pixels: 270 in the 360-texel frame, up to 300 in the 400-texel one. */
export let viewHeight = (minFrameHeight * viewWidth) / frameWidth;

/** Scene units per game pixel across the screen: a tile's 32 px width spans √2 units. */
export const pixelWidth = Math.SQRT2 / tileWidth;
/** Scene units per game pixel of height; heights are foreshortened by cos 30° on screen. */
export const pixelHeight = pixelWidth / Math.cos(Math.PI / 6);

const texel = (viewWidth * pixelWidth) / frameWidth;

/** A point in the world, in tile units; z is height in game pixels. */
export interface WorldPoint {
    x: number;
    y: number;
    z: number;
}

/** A point on screen, in game pixels from the top-left of the view. */
export interface ScreenPoint {
    x: number;
    y: number;
}

/** The world point shown at the centre of the view. */
export const camera: WorldPoint = { x: 0, y: 0, z: 0 };

/** Moves the camera; fields left out keep their value. */
export function setCamera(point: Partial<WorldPoint>): void
{
    Object.assign(camera, point);
}

/** The scene position of a world point. */
export function toScene(x: number, y: number, z = 0, out = new Vector3()): Vector3
{
    return out.set(x, z * pixelHeight, y);
}

/** The camera the scene is rendered through. */
export const sceneCamera = new OrthographicCamera(-1, 1, 1, -1, 1, 200);

/** Sets the frame's height in texels (even, 360 to 400), the view's with it, and the camera's span to match. */
export function setFrameHeight(rows: number): void
{
    frameHeight = Math.max(minFrameHeight, Math.min(maxFrameHeight, 2 * Math.round(rows / 2)));
    viewHeight = (frameHeight * viewWidth) / frameWidth;
    const halfHeight = (viewHeight * pixelWidth) / 2 + texel * margin;
    const halfWidth = (viewWidth * pixelWidth) / 2 + texel * margin;
    Object.assign(sceneCamera, { left: -halfWidth, right: halfWidth, top: halfHeight, bottom: -halfHeight });
    sceneCamera.updateProjectionMatrix();
}
setFrameHeight(minFrameHeight);

// The camera sits this far back from the point it looks at, along the view direction.
const back = new Vector3(1, Math.SQRT2 * Math.tan(Math.PI / 6), 1).normalize().multiplyScalar(60);
const right = new Vector3();
const up = new Vector3();
const forward = new Vector3();
sceneCamera.position.copy(back);
sceneCamera.lookAt(0, 0, 0);
sceneCamera.updateMatrixWorld();
sceneCamera.matrixWorld.extractBasis(right, up, forward);

const across = new Vector3();
const along = new Vector3();

// Moves a scene point onto the texel grid along the camera's own axes and returns what the snap
// left out, in texels to the right and up.
function snap(point: Vector3): ScreenPoint
{
    const r = point.dot(right) / texel;
    const u = point.dot(up) / texel;
    const f = point.dot(forward);
    point.copy(forward).multiplyScalar(f)
        .add(across.copy(right).multiplyScalar(Math.round(r) * texel))
        .add(along.copy(up).multiplyScalar(Math.round(u) * texel));
    return { x: r - Math.round(r), y: u - Math.round(u) };
}

const view = new Vector3();

/**
 * Moves a scene point to whole texels from the unsnapped camera. The canvas shift cancels the
 * camera's snap, so a model placed there holds still on screen while the ground scrolls under it.
 */
export function snapToView(point: Vector3): Vector3
{
    toScene(camera.x, camera.y, camera.z, view);
    point.sub(view);
    snap(point);
    return point.add(view);
}

// Screen shake: a strength in texels that fades out linearly over its time on the scene clock, so
// it holds through a hit-stop (the clock stands still) and is gone when the clock is posed back.
const shakeSeconds = 0.3;
let shakeStrength = 0;
let shakeStart = 0;

function shaking(): number
{
    const t = (clock.play - shakeStart) / shakeSeconds;
    return t < 0 || t >= 1 ? 0 : shakeStrength * (1 - t);
}

/** Shakes the view by up to `strength` texels, fading out on its own; a weaker shake doesn't cut a stronger one short. */
export function shake(strength: number): void
{
    if (strength < shaking()) {return;}
    shakeStrength = strength;
    shakeStart = clock.play;
}

/** Ends any shake at once, so a snapshot holds still. */
export function stopShake(): void
{
    shakeStrength = 0;
}

/**
 * Places the scene camera on the world camera, snapped to whole texels, and returns the leftover
 * fraction in texels (right, up) for the scaled-up frame to shift by. A shake moves it by whole
 * texels along its own axes, so the snap and its leftover stay as they were.
 */
export function placeCamera(): ScreenPoint
{
    const position = toScene(camera.x, camera.y, camera.z, sceneCamera.position).add(back);
    const amount = shaking();
    if (amount > 0)
    {
        // Visual only, so it may jitter freely.
        const jitter = (): number => Math.round((Math.random() * 2 - 1) * amount) * texel;
        position.addScaledVector(right, jitter()).addScaledVector(up, jitter());
    }
    const rest = snap(position);
    sceneCamera.updateMatrixWorld();
    return rest;
}

/** The world offset (tile units, on the ground) that a screen offset in game pixels covers. */
export function screenOffsetToWorld(dx: number, dy: number): { x: number; y: number }
{
    return { x: dx / tileWidth + dy / tileHeight, y: dy / tileHeight - dx / tileWidth };
}

/** The screen offset in game pixels that a world offset (tile units, on the ground) covers. */
export function worldOffsetToScreen(dx: number, dy: number): ScreenPoint
{
    return { x: ((dx - dy) * tileWidth) / 2, y: ((dx + dy) * tileHeight) / 2 };
}

/** Where a world point appears in the view, in game pixels (unsnapped). */
export function worldToScreen(x: number, y: number, z = 0): ScreenPoint
{
    return {
        x: ((x - y - camera.x + camera.y) * tileWidth) / 2 + viewWidth / 2,
        y: ((x + y - camera.x - camera.y) * tileHeight) / 2 - z + camera.z + viewHeight / 2,
    };
}

/** The ground point (z = 0) under a point of the view, in game pixels; floor it to pick the tile. */
export function screenToWorld(sx: number, sy: number): WorldPoint
{
    const offset = screenOffsetToWorld(sx - viewWidth / 2, sy - viewHeight / 2 - camera.z);
    return { x: camera.x + offset.x, y: camera.y + offset.y, z: 0 };
}

/** The box of ground, in tile units, that holds everything within `extra` game pixels of the view. */
export function viewBox(extra: number): { x0: number; y0: number; x1: number; y1: number }
{
    const corners = [screenToWorld(-extra, -extra), screenToWorld(viewWidth + extra, -extra), screenToWorld(-extra, viewHeight + extra), screenToWorld(viewWidth + extra, viewHeight + extra)];
    const xs = corners.map(corner => corner.x);
    const ys = corners.map(corner => corner.y);
    return { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
}
