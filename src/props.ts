import { context2d, offscreen } from "./canvas.ts";
import { screenToWorld, tileHeight, tileWidth, worldToScreen } from "./iso.ts";
import type { Role } from "./palette.ts";
import { color } from "./palette.ts";
import type { Prop, Tower, Tree } from "./world.ts";
import { hash, propAt } from "./world.ts";

// Towers and trees are sprites drawn after the ground in iso depth order (x + y), not baked into
// ground chunks, so something flying can pass behind them. Each look is painted once and cached.

// The tallest sprite rises this far above its tile's centre (a 92 px tower with a 7 px roof).
const tallest = 100;

// Every look is copied once into a slot of one big atlas canvas. Chrome keeps small canvases in
// CPU memory and uploads them again on every draw, which made hundreds of separate sprite canvases
// cost ~40 ms a frame; one large atlas stays on the GPU. A slot fits the widest and tallest tower
// (28 × 106 px), and 36 × 14 slots hold all 480 tower looks plus the trees.
const slotWidth = 28;
const slotHeight = 108;
const slotsAcross = 36;
const atlas = offscreen(slotWidth * slotsAcross, slotHeight * 14);
const atlasContext = context2d(atlas);

interface Sprite {
    sx: number;
    sy: number;
    width: number;
    height: number;
}

const sprites = new Map<string, Sprite>();

function pixel(ctx: CanvasRenderingContext2D, role: Role, x: number, y: number, width = 1, height = 1): void
{
    ctx.fillStyle = color(role);
    ctx.fillRect(x, y, width, height);
}

// An iso box: a roof diamond 2 × halfWidth px wide over a lit left face and a shaded right face,
// with rows of window dots that follow the faces' slant and an optional neon rim on the roof.
function paintTower(tower: Tower): HTMLCanvasElement
{
    const { height, halfWidth, variant, neon } = tower;
    const halfHeight = halfWidth / 2;
    const surface = offscreen(halfWidth * 2, halfHeight * 2 + height);
    const ctx = context2d(surface);
    const rim: Role = variant % 2 === 0 ? "neon" : "neonCyan";
    for (let column = 0; column < halfWidth * 2; column++)
    {
        const left = column < halfWidth;
        const fromEdge = left ? column : halfWidth * 2 - 1 - column;
        const rise = Math.floor(fromEdge / 2);
        const roofTop = halfHeight - 1 - rise;
        const faceTop = halfHeight + rise + 1;
        pixel(ctx, "towerRoof", column, roofTop, 1, faceTop - roofTop);
        if (neon)
        {
            pixel(ctx, rim, column, roofTop);
            pixel(ctx, rim, column, faceTop - 1);
        }
        pixel(ctx, left ? "tower" : "towerShadow", column, faceTop, 1, height);
        // Windows are 2 px wide, on column pairs that share a slant step, clear of the corner.
        if (rise % 2 === 1 && 2 * rise + 1 <= halfWidth - 2)
        {
            for (let row = 0, y = faceTop + 3; y < faceTop + height - 2; row++, y += 4)
            {
                if (hash(rise * (left ? 1 : -1), row, 20 + variant) < 0.4) {pixel(ctx, "window", column, y);}
            }
        }
    }
    return surface;
}

// Trees 0–2 are cones of growing size, 3–4 round blobs; the left side catches the light.
function paintTree(shape: number): HTMLCanvasElement
{
    const cone = shape < 3;
    const radius = cone ? 4 + shape : 4 + (shape - 3) * 2;
    const crown = cone ? 8 + shape * 4 : radius * 2;
    const trunk = cone ? 3 : 4;
    const surface = offscreen(radius * 2, crown + trunk);
    const ctx = context2d(surface);
    pixel(ctx, "trunk", radius - 1, crown, 2, trunk);
    for (let row = 0; row < crown; row++)
    {
        let half: number;
        if (cone)
        {
            half = 1 + Math.floor((row * (radius - 1)) / (crown - 1));
        }
        else
        {
            const dy = row + 0.5 - radius;
            half = Math.round(Math.sqrt(radius * radius - dy * dy));
        }
        for (let column = radius - half; column < radius + half; column++)
        {
            const lit = column - radius + (row - crown / 2) * 0.5 < 0;
            pixel(ctx, lit ? "leaf" : "leafShadow", column, row);
        }
    }
    return surface;
}

function spriteFor(prop: Prop): Sprite
{
    const key = prop.kind === "tower"
        ? ["tower", prop.height, prop.halfWidth, prop.variant, Number(prop.neon)].join(":")
        : "tree:" + String(prop.shape);
    let sprite = sprites.get(key);
    if (!sprite)
    {
        const painted = prop.kind === "tower" ? paintTower(prop) : paintTree(prop.shape);
        const slot = sprites.size;
        sprite = {
            sx: (slot % slotsAcross) * slotWidth,
            sy: Math.floor(slot / slotsAcross) * slotHeight,
            width: painted.width,
            height: painted.height,
        };
        atlasContext.drawImage(painted, sprite.sx, sprite.sy);
        sprites.set(key, sprite);
    }
    return sprite;
}

// Where a sprite's top-left corner goes, given the screen point of its tile's centre.
function spriteSpot(prop: Tower | Tree, sprite: Sprite, cx: number, cy: number): [number, number]
{
    if (prop.kind === "tower")
    {
        return [cx - prop.halfWidth, cy - prop.halfWidth / 2 - prop.height];
    }
    return [cx - sprite.width / 2 + prop.dx, cy - sprite.height + prop.dy];
}

/** Something drawn among the props at an iso depth (x + y), such as the flying ship. */
export interface DepthInsert {
    depth: number;
    draw(): void;
}

/** Draws every tower and tree that reaches into the canvas, back to front by iso depth. */
export function drawProps(ctx: CanvasRenderingContext2D, insert?: DepthInsert): void
{
    let pending = insert;
    const { width, height } = ctx.canvas;
    const corners = [
        screenToWorld(-tileWidth, -tileHeight),
        screenToWorld(width + tileWidth, -tileHeight),
        screenToWorld(-tileWidth, height + tallest + tileHeight),
        screenToWorld(width + tileWidth, height + tallest + tileHeight),
    ];
    // Screen rows run along x + y (depth) and columns along x - y, so the canvas is a box there.
    const depths = corners.map(corner => corner.x + corner.y);
    const acrosses = corners.map(corner => corner.x - corner.y);
    const lastDepth = Math.ceil(Math.max(...depths));
    const firstAcross = Math.floor(Math.min(...acrosses));
    const lastAcross = Math.ceil(Math.max(...acrosses));
    for (let depth = Math.floor(Math.min(...depths)); depth <= lastDepth; depth++)
    {
        // A tile row's centre lies at depth + 1; anything nearer than that is drawn before it.
        if (pending && depth + 1 > pending.depth)
        {
            pending.draw();
            pending = undefined;
        }
        for (let across = firstAcross; across <= lastAcross; across++)
        {
            if ((depth + across) % 2 !== 0) {continue;}
            const x = (depth + across) / 2;
            const y = (depth - across) / 2;
            const prop = propAt(x, y);
            if (!prop) {continue;}
            const sprite = spriteFor(prop);
            const top = worldToScreen(x, y);
            const [left, spriteTop] = spriteSpot(prop, sprite, top.x, top.y + tileHeight / 2);
            ctx.drawImage(atlas, sprite.sx, sprite.sy, sprite.width, sprite.height, left, spriteTop, sprite.width, sprite.height);
        }
    }
    pending?.draw();
}
