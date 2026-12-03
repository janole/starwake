import { chromium } from "playwright";
import { fileURLToPath, pathToFileURL } from "node:url";

// Opens the built single-file game from a file with networking off, the way a player
// double-clicks it, and fails on page errors, a missing handle or a blank canvas.
const root = fileURLToPath(new URL("../", import.meta.url));
const gamePage = pathToFileURL(root + "dist/index.html").href;

const browser = await chromium.launch();
try {
    const context = await browser.newContext({ offline: true, viewport: { width: 960, height: 540 } });
    await context.route(url => !url.href.startsWith("file:"), route => route.abort());
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", error => errors.push(error));
    page.on("console", message => { if (message.type() === "error") errors.push(new Error(message.text())); });
    await page.goto(gamePage);
    await page.waitForFunction(() => typeof window.starwake?.draw === "function");
    const result = await page.evaluate(() => {
        const { canvas, draw } = window.starwake;
        draw();
        const pixels = canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height).data;
        const colours = new Set();
        for (let i = 0; i < pixels.length; i += 4) colours.add(pixels[i] << 16 | pixels[i + 1] << 8 | pixels[i + 2]);
        return { width: canvas.width, height: canvas.height, colours: colours.size };
    });
    if (errors.length) throw errors[0];
    if (result.width !== 480 || result.height !== 270) throw new Error(`Canvas is ${result.width} × ${result.height}, expected 480 × 270.`);
    if (result.colours < 4) throw new Error(`Canvas looks blank (${result.colours} colours).`);
    console.log(`boot: ok, 480 × 270, ${result.colours} colours, no page errors`);
} finally {
    await browser.close();
}
