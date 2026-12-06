import { chromium } from "playwright";
import { fileURLToPath, pathToFileURL } from "node:url";

// Opens the built single-file game from a file with networking off, the way a player
// double-clicks it, and fails on page errors, a missing handle, a canvas of the wrong size, a
// blank frame, a game that doesn't open on its title (the HUD showing the title text), or a
// control mode other than screen by default and ship with `?controls=ship`. The WebGL canvas is read back in the same task that draws it, before the browser
// clears it, by copying it into a 2D canvas.
const root = fileURLToPath(new URL("../", import.meta.url));
const gamePage = pathToFileURL(root + "dist/index.html").href;

// Software WebGL, so the check also runs on machines without a GPU, such as CI.
const browser = await chromium.launch({ args: ["--enable-unsafe-swiftshader"] });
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
        const copy = document.createElement("canvas");
        copy.width = canvas.width;
        copy.height = canvas.height;
        const g = copy.getContext("2d");
        g.drawImage(canvas, 0, 0);
        const pixels = g.getImageData(0, 0, copy.width, copy.height).data;
        const colours = new Set();
        for (let i = 0; i < pixels.length; i += 4) colours.add(pixels[i] << 16 | pixels[i + 1] << 8 | pixels[i + 2]);
        // The title is drawn on the HUD canvas: count its lit pixels.
        const hud = document.querySelector("canvas.hud").getContext("2d");
        const text = hud.getImageData(0, 0, 640, 360).data;
        let lit = 0;
        for (let i = 3; i < text.length; i += 4) if (text[i] > 0) lit++;
        return { width: canvas.width, height: canvas.height, colours: colours.size, phase: window.starwake.phase(), lit, controls: window.starwake.controls() };
    });
    if (errors.length) throw errors[0];
    // The 640 × 360 frame plus a one-texel margin on every side for the smooth camera.
    if (result.width !== 642 || result.height !== 362) throw new Error(`Canvas is ${result.width} × ${result.height}, expected 642 × 362.`);
    if (result.colours < 16) throw new Error(`Canvas looks blank (${result.colours} colours).`);
    if (result.phase !== "title") throw new Error(`Game opened on "${result.phase}", expected the title.`);
    if (result.lit < 500) throw new Error(`Title looks blank (${result.lit} HUD pixels lit).`);
    if (result.controls !== "screen") throw new Error(`Opened in "${result.controls}" controls, expected "screen".`);
    await page.goto(gamePage + "?controls=ship");
    await page.waitForFunction(() => typeof window.starwake?.controls === "function");
    const asked = await page.evaluate(() => window.starwake.controls());
    if (errors.length) throw errors[0];
    if (asked !== "ship") throw new Error(`?controls=ship opened in "${asked}" controls.`);
    console.log(`boot: ok, 642 × 362, ${result.colours} colours, title with ${result.lit} HUD pixels lit, screen controls (ship with ?controls=ship), no page errors`);
} finally {
    await browser.close();
}
