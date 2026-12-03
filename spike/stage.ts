// Smooth pixel camera: the low-res frame is drawn with a one-texel margin, snapped to whole
// texels, and the scaled-up canvas is then shifted by the leftover fraction in screen pixels.
// Art stays on its grid; scrolling moves in screen pixels instead of 4-pixel jumps.

export const margin = 1;

/** Wrap a canvas in a clipping box that shows only the frame without its margin. */
export function stage(view: HTMLCanvasElement): HTMLDivElement
{
    const box = document.createElement("div");
    box.style.cssText = "position:relative;overflow:hidden";
    view.replaceWith(box);
    box.append(view);
    return box;
}

export function place(el: HTMLElement, x: number, y: number): void
{
    const d = devicePixelRatio, q = (v: number) => Math.round(v * d) / d;
    Object.assign(el.style, { position: "absolute", left: "0", top: "0", transform: `translate(${q(x)}px, ${q(y)}px)` });
}

export const isSmooth = (): boolean => window.spikeSmooth === true;

declare global { interface Window { spikeSmooth?: boolean } }
