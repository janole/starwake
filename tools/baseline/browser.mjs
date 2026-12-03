import { chromium } from "playwright";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));
// The built single-file game, so the checks see what players open. Run `vite build` first.
export const gamePage = pathToFileURL(root + "dist/index.html").href;

// Opens the game from a file with networking off, the way a player double-clicks it, and
// freezes the frame loop so only the harness advances the scene. `errors` collects page errors
// and console errors for the caller to fail on.
export async function openGame() {
    const browser = await chromium.launch();
    const context = await browser.newContext({ offline: true, viewport: { width: 960, height: 540 } });
    await context.route(url => !url.href.startsWith("file:"), route => route.abort());
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", error => errors.push(error));
    page.on("console", message => { if (message.type() === "error") errors.push(new Error(message.text())); });
    await page.addInitScript(() => {
        window.requestAnimationFrame = () => 0;
        window.cancelAnimationFrame = () => {};
    });
    await page.goto(gamePage);
    await page.waitForFunction(() => typeof window.starwake?.step === "function");
    if (errors.length) throw errors[0];
    return { browser, page, errors };
}

// Poses the clock and ship (the camera centres on the ship) and returns the canvas buffer as PNG
// bytes: its own 480 × 270 pixels, unscaled.
export async function capture(page, scene) {
    const dataUrl = await page.evaluate(scene => {
        const game = window.starwake;
        game.setClock({ play: scene.time });
        game.setShip(scene.ship);
        game.draw();
        return game.canvas.toDataURL("image/png");
    }, scene);
    return Buffer.from(dataUrl.split(",")[1], "base64");
}

// Counts differing pixels between two PNGs in the browser, and paints a diff image that
// dims matching pixels and marks differing ones in magenta. A pixel differs when any channel is
// off by more than 1: Chromium blends the ship's translucent shadow with a rounding that differs by
// 1 between x86 and ARM builds of Skia, and every real change moves a pixel much further.
export async function comparePngs(page, expected, actual) {
    const result = await page.evaluate(async ([a, b]) => {
        const load = async src => {
            const image = new Image();
            image.src = "data:image/png;base64," + src;
            await image.decode();
            const c = document.createElement("canvas");
            c.width = image.width;
            c.height = image.height;
            const g = c.getContext("2d");
            g.drawImage(image, 0, 0);
            return g.getImageData(0, 0, c.width, c.height);
        };
        const [x, y] = [await load(a), await load(b)];
        if (x.width !== y.width || x.height !== y.height) {
            return { size: `${x.width}×${x.height} vs ${y.width}×${y.height}`, differing: x.width * x.height };
        }
        const out = new ImageData(x.width, x.height);
        let differing = 0;
        for (let i = 0; i < x.data.length; i += 4) {
            const same = [0, 1, 2, 3].every(c => Math.abs(x.data[i + c] - y.data[i + c]) <= 1);
            if (!same) differing++;
            const grey = (x.data[i] + x.data[i + 1] + x.data[i + 2]) / 12;
            out.data.set(same ? [grey, grey, grey, 255] : [255, 0, 255, 255], i);
        }
        if (!differing) return { differing, total: x.width * x.height };
        const c = document.createElement("canvas");
        c.width = x.width;
        c.height = x.height;
        c.getContext("2d").putImageData(out, 0, 0);
        return { differing, total: x.width * x.height, diff: c.toDataURL("image/png").split(",")[1] };
    }, [expected.toString("base64"), actual.toString("base64")]);
    if (result.diff) result.diff = Buffer.from(result.diff, "base64");
    return result;
}
