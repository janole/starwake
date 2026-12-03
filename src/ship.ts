import { context2d, offscreen } from "./canvas.ts";
import { worldToScreen } from "./iso.ts";
import type { Role } from "./palette.ts";
import { color } from "./palette.ts";

// The ship is sprite-stacked: a pile of thin horizontal slices, each rotated to the heading,
// squashed to half height for the 2:1 ground and drawn one pixel above the last. Rotating pixel
// art every frame shimmers, so every heading, bank and engine frame is painted once at startup.

/** How many headings are cached; the nearest one is drawn. */
export const headings = 32;

// One character per pixel, nose towards +x. Slice 0 is the belly (its silhouette is also the
// shadow), the last slice is the top of the canopy. Tail fins rise at the back on rows 5 and 10; the
// canopy sits forward and the engines glow at the back, so the nose reads from every side.
const slices = [
    [
        "................",
        "................",
        "....s...........",
        "....ss..........",
        "....sss.........",
        ".....sss........",
        "..ssssssssssss..",
        ".sssssssssssssss",
        ".sssssssssssssss",
        "..ssssssssssss..",
        ".....sss........",
        "....sss.........",
        "....ss..........",
        "....s...........",
        "................",
        "................",
    ],
    [
        "...w............",
        "...ww...........",
        "...whh..........",
        "....hhh.........",
        "....shhh........",
        ".....shhh.......",
        ".eshhhhhhhhhhh..",
        ".esshhhhhhhhhhhw",
        ".esshhhhhhhhhhhw",
        ".eshhhhhhhhhhh..",
        ".....shhh.......",
        "....shhh........",
        "....hhh.........",
        "...whh..........",
        "...ww...........",
        "...w............",
    ],
    [
        "................",
        "...w............",
        "...wh...........",
        "....hh..........",
        "....hhh.........",
        ".....hhh........",
        ".ehhhhhhhhhhhw..",
        ".ehhhhhhhhhhhhw.",
        ".ehhhhhhhhhhhhw.",
        ".ehhhhhhhhhhhw..",
        ".....hhh........",
        "....hhh.........",
        "....hh..........",
        "...wh...........",
        "...w............",
        "................",
    ],
    [
        "................",
        "................",
        "................",
        "................",
        "................",
        "..hh............",
        "..hhhhhhhhhhh...",
        ".ehhhhhhhhhhhh..",
        ".ehhhhhhhhhhhh..",
        "..hhhhhhhhhhh...",
        "..hh............",
        "................",
        "................",
        "................",
        "................",
        "................",
    ],
    [
        "................",
        "................",
        "................",
        "................",
        "................",
        "..hh............",
        "..hhhhhhhhhh....",
        "..hhhhhhcccc....",
        "..hhhhhhcccc....",
        "..hhhhhhhhhh....",
        "..hh............",
        "................",
        "................",
        "................",
        "................",
        "................",
    ],
    [
        "................",
        "................",
        "................",
        "................",
        "................",
        "..h.............",
        "...hhhhhhh......",
        "...hhhhccccc....",
        "...hhhhccccc....",
        "...hhhhhhh......",
        "..h.............",
        "................",
        "................",
        "................",
        "................",
        "................",
    ],
    [
        "................",
        "................",
        "................",
        "................",
        "................",
        "..h.............",
        "................",
        ".....hhcccc.....",
        ".....hhcccc.....",
        "................",
        "..h.............",
        "................",
        "................",
        "................",
        "................",
        "................",
    ],
    [
        "................",
        "................",
        "................",
        "................",
        "................",
        "..w.............",
        "................",
        ".......cck......",
        ".......cck......",
        "................",
        "..w.............",
        "................",
        "................",
        "................",
        "................",
        "................",
    ],
    [
        "................",
        "................",
        "................",
        "................",
        "................",
        "................",
        "................",
        "........k.......",
        "........k.......",
        "................",
        "................",
        "................",
        "................",
        "................",
        "................",
        "................",
    ],
];

const sliceSize = 16;
const glowRoles = ["engine", "engineHot"] as const;
const roles: Record<string, Role> = {
    s: "hullShadow",
    h: "hull",
    c: "canopy",
    k: "canopyGlint",
    w: "wingTrim",
};

// A rotated 16 px slice fits in 24 px; squashed, 12 rows. The stack adds a row per slice above it.
const spanWidth = 24;
const spanHeight = 12;
// The bank leans the top slice this many pixels sideways, the ones below proportionally less.
const maxShear = 2;
const margin = maxShear;
const cellWidth = spanWidth + margin * 2;
const cellHeight = spanHeight + slices.length - 1 + margin * 2;
// Where the belly's centre sits inside a cell; the ship's world position is drawn there.
const anchorX = margin + spanWidth / 2;
const anchorY = cellHeight - margin - spanHeight / 2;

/** Which way the ship leans: -1 left, 0 level, 1 right. */
export type Bank = -1 | 0 | 1;

// One atlas holds every look: a row per (bank, engine frame), a column per heading, and a last
// row of shadows. Chrome re-uploads small canvases on every draw, so one atlas is far cheaper.
const variantRows = 3 * glowRoles.length;
const atlas = offscreen(cellWidth * headings, cellHeight * (variantRows + 1));
const atlasContext = context2d(atlas);

function sliceCode(slice: number, x: number, y: number): string
{
    return slices[slice]?.[y]?.[x] ?? ".";
}

// The code of the pixel a squashed, rotated slice shows at (column, row). Each squashed row covers
// two rows of the unsquashed slice; the first opaque one wins, so 1 px lines never drop out.
function rotatedCode(slice: number, angle: number, column: number, row: number): string
{
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const ux = column + 0.5 - spanWidth / 2;
    for (const half of [0.5, 1.5])
    {
        const uy = (row - spanHeight / 2) * 2 + half;
        const sx = Math.floor(cos * ux + sin * uy + sliceSize / 2);
        const sy = Math.floor(-sin * ux + cos * uy + sliceSize / 2);
        const code = sliceCode(slice, sx, sy);
        if (code !== ".") {return code;}
    }
    return ".";
}

function roleFor(code: string, glow: Role): Role
{
    return code === "e" ? glow : roles[code] ?? "hull";
}

function paintShip(heading: number, bank: Bank, glow: Role, left: number, top: number): void
{
    const angle = (heading / headings) * Math.PI * 2;
    // The ship's right side on screen: its top-down right vector, squashed to half height.
    const rightX = -Math.sin(angle);
    const rightY = Math.cos(angle) / 2;
    for (let slice = 0; slice < slices.length; slice++)
    {
        const lean = (bank * maxShear * slice) / (slices.length - 1);
        const dx = Math.round(rightX * lean);
        const dy = Math.round(rightY * lean) - slice;
        for (let row = 0; row < spanHeight; row++)
        {
            for (let column = 0; column < spanWidth; column++)
            {
                const code = rotatedCode(slice, angle, column, row);
                if (code === ".") {continue;}
                atlasContext.fillStyle = color(roleFor(code, glow));
                atlasContext.fillRect(left + anchorX - spanWidth / 2 + column + dx, top + anchorY - spanHeight / 2 + row + dy, 1, 1);
            }
        }
    }
}

function paintShadow(heading: number, left: number, top: number): void
{
    const angle = (heading / headings) * Math.PI * 2;
    atlasContext.fillStyle = color("shipShadow");
    for (let row = 0; row < spanHeight; row++)
    {
        for (let column = 0; column < spanWidth; column++)
        {
            if (rotatedCode(0, angle, column, row) === ".") {continue;}
            atlasContext.fillRect(left + anchorX - spanWidth / 2 + column, top + anchorY - spanHeight / 2 + row, 1, 1);
        }
    }
}

function variantRow(bank: Bank, glow: number): number
{
    return (bank + 1) * glowRoles.length + glow;
}

for (let heading = 0; heading < headings; heading++)
{
    for (const bank of [-1, 0, 1] as const)
    {
        for (let glow = 0; glow < glowRoles.length; glow++)
        {
            paintShip(heading, bank, glowRoles[glow] ?? "engine", heading * cellWidth, variantRow(bank, glow) * cellHeight);
        }
    }
    paintShadow(heading, heading * cellWidth, variantRows * cellHeight);
}

/** The cached heading nearest an angle in radians (0 = nose to screen-right, clockwise). */
export function headingIndex(angle: number): number
{
    const index = Math.round((angle / (Math.PI * 2)) * headings) % headings;
    return index < 0 ? index + headings : index;
}

/** The engine-glow frame at a clock time; a flicker between the glow roles. */
export function glowFrame(time: number): number
{
    return Math.floor(time * 15) % 5 === 0 ? 0 : 1;
}

/** The hover bob at a clock time: 0 or 1 px up. */
export function hoverBob(time: number): number
{
    return Math.round((Math.sin(time * 2.5) + 1) / 2);
}

/** Draws the cached ship with its belly centre at a screen point. */
export function drawShipSprite(ctx: CanvasRenderingContext2D, heading: number, bank: Bank, glow: number, x: number, y: number): void
{
    const sx = heading * cellWidth;
    const sy = variantRow(bank, glow) * cellHeight;
    ctx.drawImage(atlas, sx, sy, cellWidth, cellHeight, x - anchorX, y - anchorY, cellWidth, cellHeight);
}

/** Draws the ship's belly silhouette as a shadow centred on a screen point on the ground. */
export function drawShipShadow(ctx: CanvasRenderingContext2D, heading: number, x: number, y: number): void
{
    const sx = heading * cellWidth;
    const sy = variantRows * cellHeight;
    ctx.drawImage(atlas, sx, sy, cellWidth, cellHeight, x - anchorX, y - anchorY, cellWidth, cellHeight);
}

/** The ship in the world: its belly centre in tile units, altitude in pixels, facing and lean. */
export interface Ship {
    x: number;
    y: number;
    altitude: number;
    /** Radians, 0 = nose to screen-right, growing clockwise on screen. */
    angle: number;
    bank: Bank;
}

/** The ship's shadow, straight below it on the ground. */
export function drawShadow(ctx: CanvasRenderingContext2D, ship: Ship): void
{
    const spot = worldToScreen(ship.x, ship.y);
    drawShipShadow(ctx, headingIndex(ship.angle), spot.x, spot.y);
}

/** The ship at its altitude, with the hover bob and engine flicker of the clock time. */
export function drawShip(ctx: CanvasRenderingContext2D, ship: Ship, time: number): void
{
    const spot = worldToScreen(ship.x, ship.y, ship.altitude + hoverBob(time));
    drawShipSprite(ctx, headingIndex(ship.angle), ship.bank, glowFrame(time), spot.x, spot.y);
}
