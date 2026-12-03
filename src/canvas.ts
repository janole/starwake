/** A 2D context the drawing code can rely on; every browser the game targets provides one. */
export function context2d(
    surface: HTMLCanvasElement,
    options?: CanvasRenderingContext2DSettings,
): CanvasRenderingContext2D
{
    const context = surface.getContext("2d", options);
    if (!context) {throw new Error("Starwake requires Canvas 2D.");}
    return context;
}

/** Creates an offscreen picture to paint a tile, sprite or strip into. */
export function offscreen(width: number, height: number): HTMLCanvasElement
{
    const surface = document.createElement("canvas");
    surface.width = width;
    surface.height = height;
    return surface;
}

const view = document.querySelector("canvas");
if (!view) {throw new Error("Starwake needs its <canvas> in the page.");}
/** The page's game canvas, 480 × 270 pixels. */
export const canvas: HTMLCanvasElement = view;
/** The game canvas's opaque 2D context, which every frame draws into. */
export const ctx = context2d(canvas, { alpha: false });
ctx.imageSmoothingEnabled = false;

/** Scales the canvas to fit the window, by whole pixels when it fits at least once. */
export function resize(): void
{
    const fit = Math.min(innerWidth / canvas.width, innerHeight / canvas.height);
    const scale = fit >= 1 ? Math.floor(fit) : fit;
    canvas.style.width = canvas.width * scale + "px";
    canvas.style.height = canvas.height * scale + "px";
}
