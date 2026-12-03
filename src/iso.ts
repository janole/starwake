import { canvas } from "./canvas.ts";

// Classic 2:1 isometric projection. World positions are (x, y, z) in tile units, z = 1 px up;
// this is the only module that turns them into screen pixels.

/** Width of one ground tile on screen, in pixels. */
export const tileWidth = 32;
/** Height of one ground tile on screen, in pixels. */
export const tileHeight = 16;

/** A point in the world, in tile units; z is height in pixels. */
export interface WorldPoint {
    x: number;
    y: number;
    z: number;
}

/** A point on the canvas, in pixels. */
export interface ScreenPoint {
    x: number;
    y: number;
}

/** The world point shown at the centre of the canvas. */
export const camera: WorldPoint = { x: 0, y: 0, z: 0 };

/** Moves the camera; fields left out keep their value. */
export function setCamera(point: Partial<WorldPoint>): void
{
    Object.assign(camera, point);
}

/** The world offset (tile units, on the ground) that a screen-pixel offset covers. */
export function screenOffsetToWorld(dx: number, dy: number): { x: number; y: number }
{
    return { x: dx / tileWidth + dy / tileHeight, y: dy / tileHeight - dx / tileWidth };
}

/** The nearest ground point that projects onto whole screen pixels, so a camera there never shimmers. */
export function snapToPixel(x: number, y: number): { x: number; y: number }
{
    const across = Math.round(((x - y) * tileWidth) / 2) / (tileWidth / 2);
    const down = Math.round(((x + y) * tileHeight) / 2) / (tileHeight / 2);
    return { x: (down + across) / 2, y: (down - across) / 2 };
}

function projectX(x: number, y: number): number
{
    return ((x - y) * tileWidth) / 2;
}

function projectY(x: number, y: number, z: number): number
{
    return ((x + y) * tileHeight) / 2 - z;
}

/** Projects a world point onto the canvas, rounded to whole pixels after the camera offset. */
export function worldToScreen(x: number, y: number, z = 0): ScreenPoint
{
    return {
        x: Math.round(projectX(x, y) - projectX(camera.x, camera.y) + canvas.width / 2),
        y: Math.round(projectY(x, y, z) - projectY(camera.x, camera.y, camera.z) + canvas.height / 2),
    };
}

/** The ground point (z = 0) under a canvas pixel; floor it to pick the tile. */
export function screenToWorld(sx: number, sy: number): WorldPoint
{
    const across = (sx - canvas.width / 2) / (tileWidth / 2) + (camera.x - camera.y);
    const down = (sy - canvas.height / 2 - camera.z) / (tileHeight / 2) + (camera.x + camera.y);
    return { x: (down + across) / 2, y: (down - across) / 2, z: 0 };
}
