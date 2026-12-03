import { openGame } from "./baseline/browser.mjs";

// Steers the ship headlessly through a long run in every direction on the built game, one fixed
// 60 Hz step and one drawn frame at a time, and times each frame (the step plus drawing, which
// paints a ground chunk when one comes into reach). Fails on page errors, a NaN position, more
// cached ground chunks than the budget, or a 95th-percentile frame over the budget.

// Each leg flies one of the 8 directions, then coasts; legs alternate so the nose swings round fully.
const directions = [[1, 0], [-1, 1], [0, -1], [1, 1], [-1, 0], [1, -1], [0, 1], [-1, -1]];
const legSeconds = 20;
const coastSeconds = 1;
const chunkBudget = 32;
const frameBudget = 8; // milliseconds at the 95th percentile, half a 60 Hz frame

const { browser, page, errors } = await openGame();
try {
    const outcome = await page.evaluate(({ directions, legSeconds, coastSeconds }) => {
        const game = window.starwake;
        const { camera, ship } = game;
        game.setClock({ play: 0 });
        game.setShip({ x: 0, y: 0, angle: -Math.PI / 2, bank: 0 });
        game.draw();
        const frames = [];
        let chunks = 0;
        let bad = null;
        let travelled = 0;
        const run = (dx, dy, steps) => {
            for (let i = 0; i < steps && !bad; i++) {
                const { x, y } = ship;
                const start = performance.now();
                game.step(dx, dy);
                game.draw();
                frames.push(performance.now() - start);
                chunks = Math.max(chunks, game.chunkCount());
                travelled += Math.hypot(ship.x - x, ship.y - y);
                const values = [ship.x, ship.y, ship.angle, camera.x, camera.y];
                if (!values.every(Number.isFinite)) bad = { frame: frames.length, values };
            }
        };
        for (const [dx, dy] of directions) {
            run(dx, dy, legSeconds * 60);
            run(0, 0, coastSeconds * 60);
        }
        frames.sort((a, b) => a - b);
        const at = q => frames[Math.min(frames.length - 1, Math.floor(q * frames.length))];
        return { frames: frames.length, p50: at(0.5), p95: at(0.95), max: frames.at(-1), chunks, bad, travelled };
    }, { directions, legSeconds, coastSeconds });
    if (errors.length) throw errors[0];
    const { frames, p50, p95, max, chunks, bad, travelled } = outcome;
    if (bad) throw new Error(`Non-finite ship or camera position at frame ${bad.frame}: ${bad.values.join(", ")}`);
    if (chunks > chunkBudget) throw new Error(`Cached ${chunks} ground chunks, budget ${chunkBudget}.`);
    if (p95 > frameBudget) throw new Error(`95th-percentile frame took ${p95.toFixed(2)} ms, budget ${frameBudget} ms.`);
    console.log(`flight: ok, ${frames} frames over ${Math.round(travelled)} tiles, ` +
        `frame p50 ${p50.toFixed(2)} ms, p95 ${p95.toFixed(2)} ms, max ${max.toFixed(2)} ms, ≤${chunks} chunks`);
} finally {
    await browser.close();
}
