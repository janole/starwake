import { chromium } from "playwright";
import { fileURLToPath, pathToFileURL } from "node:url";

// Opens the built single-file game from a file with networking off, the way a player
// double-clicks it, and fails on page errors, a missing handle, a canvas of the wrong size (filling
// the window, by whole pixels with `?fit=whole` and the CRT glass off, and with the frame grown to
// 640 × 400 in a 16:10 window), a
// blank frame, or a game that doesn't open on its title (the HUD showing the title text). The WebGL canvas is read back in the same task that draws it, before the browser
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
        return { width: canvas.width, height: canvas.height, colours: colours.size, phase: window.starwake.phase(), lit, filling: window.starwake.fit().filling };
    });
    if (errors.length) throw errors[0];
    // 960 × 540 is 1.5 times the 640 × 360 frame, so the stage fills it past whole pixels and the
    // canvas is the window in device pixels; by whole pixels only, it is the frame plus a one-texel
    // margin on every side for the smooth camera.
    if (!result.filling || result.width !== 960 || result.height !== 540) throw new Error(`Canvas is ${result.width} × ${result.height}${result.filling ? "" : " by whole pixels"}, expected 960 × 540 filling the window.`);
    if (result.colours < 16) throw new Error(`Canvas looks blank (${result.colours} colours).`);
    if (result.phase !== "title") throw new Error(`Game opened on "${result.phase}", expected the title.`);
    if (result.lit < 500) throw new Error(`Title looks blank (${result.lit} HUD pixels lit).`);
    await page.goto(gamePage + "?fit=whole&off=glass");
    await page.waitForFunction(() => typeof window.starwake?.draw === "function");
    const whole = await page.evaluate(() => ({ width: window.starwake.canvas.width, height: window.starwake.canvas.height }));
    if (whole.width !== 642 || whole.height !== 362) throw new Error(`With ?fit=whole&off=glass the canvas is ${whole.width} × ${whole.height}, expected 642 × 362.`);
    if (errors.length) throw errors[0];
    // A 16:10 window grows the frame to 640 × 400 (the HUD canvas is the frame's size), and the
    // stage fills it with no bars.
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto(gamePage);
    await page.waitForFunction(() => typeof window.starwake?.draw === "function");
    const tall = await page.evaluate(() => {
        window.starwake.draw();
        const stage = document.querySelector(".stage").getBoundingClientRect();
        const hud = document.querySelector("canvas.hud");
        return { width: window.starwake.canvas.width, height: window.starwake.canvas.height, stage: `${stage.width} × ${stage.height}`, frame: `${hud.width} × ${hud.height}` };
    });
    if (tall.frame !== "640 × 400" || tall.stage !== "1280 × 800" || tall.width !== 1280 || tall.height !== 800) {
        throw new Error(`At 1280 × 800 the frame is ${tall.frame}, the stage ${tall.stage} and the canvas ${tall.width} × ${tall.height}, expected 640 × 400 filling 1280 × 800.`);
    }
    if (errors.length) throw errors[0];
    console.log(`boot: ok, filling 960 × 540 (642 × 362 with ?fit=whole&off=glass) and 1280 × 800 with a 640 × 400 frame, ${result.colours} colours, title with ${result.lit} HUD pixels lit, no page errors`);
} finally {
    await browser.close();
}
