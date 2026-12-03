import { color } from "./palette.ts";
import type { Bank } from "./ship.ts";
import { drawShipShadow, drawShipSprite, glowFrame, headingIndex, headings } from "./ship.ts";

// The ?debug=ship view: every cached heading level in a ring, every fourth heading banked left
// (upper row) and right (lower row) inside it, and a ship turning slowly at the centre.

/** Draws the ship debug view for a clock time. */
export function drawShipDebug(ctx: CanvasRenderingContext2D, time: number): void
{
    const { width, height } = ctx.canvas;
    const cx = width / 2;
    const cy = height / 2;
    ctx.fillStyle = color("skyLow");
    ctx.fillRect(0, 0, width, height);
    const glow = glowFrame(time);
    for (let heading = 0; heading < headings; heading++)
    {
        const angle = (heading / headings) * Math.PI * 2;
        const x = Math.round(cx + Math.cos(angle) * 210);
        const y = Math.round(cy + 4 + Math.sin(angle) * 112);
        drawShipSprite(ctx, heading, 0, glow, x, y);
    }
    const banks: [Bank, number][] = [[-1, cy - 44], [1, cy - 14]];
    for (const [bank, y] of banks)
    {
        for (let step = 0; step < headings / 4; step++)
        {
            drawShipSprite(ctx, step * 4, bank, glow, Math.round(cx + (step - 3.5) * 30), y);
        }
    }
    // One turn every 40 s: each cached heading shows for 1.25 s, slow enough to spot shimmer.
    const turning = headingIndex((time / 40) * Math.PI * 2);
    drawShipShadow(ctx, turning, cx, cy + 50);
    drawShipSprite(ctx, turning, 0, glow, cx, cy + 30);
}
