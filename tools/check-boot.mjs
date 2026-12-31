import { fileURLToPath, pathToFileURL } from "node:url";

import { launchBrowser } from "./launch-browser.mjs";

// Opens the built single-file game from a file with networking off, the way a player
// double-clicks it, and fails on page errors, a missing handle, a canvas of the wrong size (filling
// the window, by whole pixels with `?fit=whole` and the CRT glass off, and with the frame grown to
// 640 × 400 in a 16:10 window), a
// blank frame, or a game that doesn't open on its title (the HUD showing the title text). The WebGL canvas is read back in the same task that draws it, before the browser
// clears it, by copying it into a 2D canvas. The page's own check (src/self-check.ts) must refuse to
// run here, where there is no GPU, and leave the frame loop stopped. All of that opens without the
// intro; a check of its own holds the intro to playing once per visit, to about twelve seconds, and to
// ending on the first key, click or tap, which must do nothing else.
const root = fileURLToPath(new URL("../", import.meta.url));
const plainPage = pathToFileURL(root + "dist/index.html").href;
const gamePage = plainPage + "?intro=0";

const browser = await launchBrowser();
try {
    // A desktop: no touch screen, so a plain link keeps the keyboard game.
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
    if (await page.locator(".touch").count()) throw new Error("Touch controls on a plain link.");
    await page.evaluate(() => window.starwake.selfCheck.start());
    await page.waitForFunction(() => window.starwake.selfCheck.status().state !== "running", null, { polling: 100, timeout: 10_000 });
    const refused = await page.evaluate(async () => {
        const { clock, selfCheck } = window.starwake;
        const { play } = clock;
        await new Promise(resolve => setTimeout(resolve, 500));
        return { ...selfCheck.status(), moved: clock.play !== play };
    });
    if (refused.state !== "failed" || refused.frames.count > 0 || !refused.problems[0]?.includes("No GPU")) throw new Error(`The self-check didn't refuse software WebGL: ${JSON.stringify(refused)}`);
    if (refused.moved) throw new Error("The game went on after the self-check's result.");
    await page.goto(gamePage + "&fit=whole&off=glass");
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
    await checkTouch(browser, errors);
    if (errors.length) throw errors[0];
    const pinches = await checkZoom(browser, errors);
    if (errors.length) throw errors[0];
    const introSeconds = await checkIntro(browser, errors);
    if (errors.length) throw errors[0];
    console.log(`boot: ok, touch on by default on a touch screen (strafe on, portrait framing) and off on a desktop, touch menus, the floating left stick, fire, rocket slides, cancellation, portrait framing, rotation and retry, zoom prevention and recovery (${pinches ? "pinched" : "this Chromium ignores pinches, so no gameplay pinch and zoom reset directly"}), long-press menus, transient size hints, filling 960 × 540 (642 × 362 with ?fit=whole&off=glass) and 1280 × 800 with a 640 × 400 frame, ${result.colours} colours, title with ${result.lit} HUD pixels lit, an intro of ${introSeconds.toFixed(1)} s once per visit that a key, click or tap only skips, no page errors`);
} finally {
    await browser.close();
}

// A phone on a plain link: touch turns itself on. Stop the animation loop so a complete tap fits between steps, even on a slow GPU.
async function checkTouch(browser, errors) {
    const context = await browser.newContext({ offline: true, hasTouch: true, viewport: { width: 844, height: 390 } });
    await context.route(url => !url.href.startsWith("file:"), route => route.abort());
    const page = await context.newPage();
    page.on("pageerror", error => errors.push(error));
    page.on("console", message => { if (message.type() === "error") errors.push(new Error(message.text())); });
    await page.goto(gamePage + "&touch=0");
    await page.waitForFunction(() => typeof window.starwake?.draw === "function");
    if (await page.locator(".touch").count()) throw new Error("?touch=0 kept the touch controls.");
    await page.addInitScript(() => { window.requestAnimationFrame = callback => { window.nextFrame = callback; return 0; }; });
    await page.goto(gamePage);
    await page.waitForFunction(() => typeof window.starwake?.draw === "function");
    if (!await page.locator(".touch").count() || !await page.evaluate(() => window.starwake.strafe())) throw new Error("A touch screen did not turn on touch controls with strafe on.");
    if (await page.getByRole("button", { name: /Joystick|Drag/ }).count()) throw new Error("A touch layout toggle is still offered.");
    const client = await page.context().newCDPSession(page);
    const send = (type, ...touchPoints) => client.send("Input.dispatchTouchEvent", { type, touchPoints });
    const point = async (name, id) => {
        const box = await page.getByRole("button", { name, exact: true }).boundingBox();
        if (!box || box.width < 44 || box.height < 44) throw new Error(name + " is missing or too small.");
        return { id, x: box.x + box.width / 2, y: box.y + box.height / 2 };
    };
    const tap = async name => {
        const { x, y } = await point(name);
        await page.touchscreen.tap(x, y);
    };
    const step = count => page.evaluate(count => {
        const game = window.starwake;
        for (let i = 0; i < count; i++) game.step(0, 0);
        const { velocity, shots } = game.scene();
        return { ...velocity, shots: shots.bolts.length, ammo: game.rocketAmmo(), angle: game.ship.angle, phase: game.phase() };
    }, count);
    // Chromium can coalesce pointer moves until the next display refresh.
    const move = async (...points) => {
        await page.evaluate(() => {
            window.moved = new Promise(resolve => window.addEventListener("pointermove", () => resolve(true), { once: true }));
        });
        await send("touchMove", ...points);
        await page.waitForFunction(() => window.moved, null, { polling: 10, timeout: 5000 });
    };
    // Chromium confirms a cancel before the page has seen it.
    const cancel = async () => {
        await page.evaluate(() => {
            window.cancelled = new Promise(resolve => window.addEventListener("pointercancel", () => resolve(true), { once: true }));
        });
        await send("touchCancel");
        await page.waitForFunction(() => window.cancelled, null, { polling: 10, timeout: 5000 });
    };
    await tap("Guide");
    await step(60);
    await tap("Next");
    await step(60);
    if (await page.evaluate(() => window.starwake.guide().index) !== 1) throw new Error("Next missed or skipped a guide entry.");
    await tap("Previous");
    await step(60);
    if (await page.evaluate(() => window.starwake.guide().index) !== 0) throw new Error("Previous missed.");
    await tap("Replay");
    await tap("Back");
    await tap("Explore");
    await page.touchscreen.tap(155, 250);
    if (!await page.evaluate(() => window.starwake.explore()) || (await step(1)).shots || await page.locator(".fire, .rockets").filter({ visible: true }).count()) throw new Error("Explore must be unarmed.");
    await tap("Pause");
    await tap("Title");
    // No enemies, so no kill leaves a rocket crate that would restock the rack the taps count down.
    await page.evaluate(() => { window.starwake.autoScroll(false); window.starwake.setSpawning(false); });
    await tap("Play");
    await page.evaluate(() => window.starwake.draw());
    const start = await step(1);
    if (start.phase !== "playing" || start.shots || start.x || start.y) throw new Error("Play tap leaked into flight or missed.");
    await tap("Fire");
    if ((await step(1)).shots !== 1) throw new Error("Lost a fire tap between steps.");
    await step(70);
    const base = await page.locator(".stick").boundingBox();
    const dodge = { id: 1, x: base.x + base.width / 2 + 28, y: base.y + base.height / 2 - 28 };
    const fire = await point("Fire", 2);
    const rack = await point("Rockets", 2);
    const pause = await point("Pause", 2);
    await send("touchStart", dodge);
    const thrust = await step(1);
    // Steering is rounded to 1/127 on each axis, which moves the thrust by up to 0.1.
    if (thrust.shots || thrust.x <= 0 || Math.abs(thrust.x + thrust.y) > 0.01 || Math.abs(Math.hypot(thrust.x, thrust.y) - 1000 / 60) > 0.1) throw new Error("Stick fired or missed the diagonal.");
    // A second thumb taps Rockets while the first keeps steering.
    await send("touchStart", dodge, rack);
    await send("touchEnd", rack);
    const tapped = await step(25);
    if (tapped.ammo !== start.ammo - 2 || tapped.shots || tapped.x <= 0 || Math.abs(tapped.angle - Math.atan2(-2, 1)) > 0.01) throw new Error("Rocket tap stopped steering or the heading missed the diagonal.");
    await send("touchStart", dodge, fire);
    await cancel();
    const stopped = await step(70);
    if (stopped.ammo !== tapped.ammo || Math.hypot(stopped.x, stopped.y) > 1) throw new Error("Cancelled input survived.");
    await tap("Pause");
    await page.evaluate(() => window.starwake.draw());
    await tap("Retry");
    const fresh = await step(1);
    if (fresh.phase !== "playing" || fresh.shots || fresh.ammo !== start.ammo || fresh.x || fresh.y) throw new Error("Retry did not start clean.");

    await send("touchStart", dodge);
    await send("touchStart", dodge, fire);
    await step(6);
    await move(dodge, rack);
    const roll = await step(30);
    if (!roll.shots || roll.ammo !== start.ammo - 2 || roll.x <= 0) throw new Error("Fire, rockets and steering did not coexist.");
    await move(dodge, pause);
    await move(dodge, rack);
    const jitter = await step(1);
    if (jitter.phase !== "playing" || jitter.ammo !== roll.ammo) throw new Error("Slide paused or rearmed outside Fire.");
    await move(dodge, fire);
    await move(dodge, rack);
    if ((await step(1)).ammo !== roll.ammo - 2) throw new Error("Return to Fire did not rearm rockets.");
    await send("touchEnd", rack);
    const steering = await step(70);
    if (steering.shots || steering.x <= 1) throw new Error("Lifting Fire left guns on or stopped thrust.");
    await send("touchEnd");
    await tap("Pause");
    await tap("Retry");
    await tap("Rockets");
    const pair = await step(30);
    if (pair.shots || pair.ammo !== start.ammo - 2) throw new Error("Direct tap must launch just one pair.");
    await send("touchStart", dodge, fire);
    await step(6);
    await send("touchEnd", dodge);
    const shooting = await step(70);
    if (!shooting.shots || Math.hypot(shooting.x, shooting.y) > 1) throw new Error("Lifting stick left thrust on or stopped fire.");
    await move(rack);
    await cancel();
    const cancelled = await step(70);
    if (cancelled.shots || cancelled.ammo !== pair.ammo) throw new Error("Cancelled Fire slide survived.");

    // The left stick floats: a touch anywhere in the left half becomes its centre. Restart so the ship has room.
    await tap("Pause");
    await tap("Retry");
    const ready = await step(1);
    const ring = async () => {
        const box = await page.locator(".stick").boundingBox();
        const knob = await page.locator(".stick").evaluate(stick => [stick.style.getPropertyValue("--dx"), stick.style.getPropertyValue("--dy")].map(parseFloat));
        return { x: box.x + box.width / 2, y: box.y + box.height / 2, knob };
    };
    const rest = await ring();
    const speed = state => Math.hypot(state.x, state.y);
    const atRest = async message => {
        const now = await ring();
        if (Math.hypot(now.x - rest.x, now.y - rest.y) > 0.5 || now.knob.some(Boolean)) throw new Error(message + " left the stick away from rest.");
    };
    const land = async (contact, message) => {
        const now = await ring();
        if (Math.hypot(now.x - contact.x, now.y - contact.y) > 0.5 || now.knob.some(Boolean)) throw new Error(message + " did not centre the stick under the thumb.");
    };
    for (const [name, x, y] of [["Near the top", 140, 24], ["Near the left edge", 20, 200], ["Left of the midline", 418, 120]])
    {
        const contact = { id: 1, x, y };
        await send("touchStart", contact);
        await land(contact, name);
        const still = await step(1);
        if (still.shots || Math.hypot(still.x, still.y) > 1) throw new Error(name + " fired or thrust on touch-down.");
        await move({ ...contact, x: x + 20 });
        const knob = (await ring()).knob;
        const dragged = await step(3);
        if (knob[0] <= 0 || speed(dragged) <= 1) throw new Error(name + " did not steer on a drag.");
        await send("touchEnd");
        await atRest(name);
        await step(70);
    }
    await send("touchStart", { id: 1, x: 500, y: 120 });
    const idle = await step(6);
    if (idle.shots || Math.hypot(idle.x, idle.y) > 1) throw new Error("A touch on the right half steered or fired.");
    await send("touchEnd");
    await atRest("A right-half touch");
    const left = { id: 1, x: 200, y: 200 };
    const glide = { id: 1, x: 220, y: 180 };
    const intruder = { id: 3, x: 100, y: 300 };
    await send("touchStart", left);
    await move(glide);
    const alone = await step(30);
    await send("touchStart", glide, intruder);
    await move(glide, { ...intruder, x: 40, y: 340 });
    const crowded = await step(30);
    const turn = Math.atan2(crowded.y, crowded.x) - Math.atan2(alone.y, alone.x);
    if (crowded.shots || Math.abs(turn) > 0.05 || Math.hypot(crowded.x, crowded.y) <= 1) throw new Error("A second left-zone finger took over the stick.");
    await send("touchEnd", intruder);
    await send("touchStart", glide, fire);
    await step(6);
    await move(glide, rack);
    const floatRoll = await step(30);
    if (!floatRoll.shots || floatRoll.ammo !== ready.ammo - 2 || Math.hypot(floatRoll.x, floatRoll.y) <= 1) throw new Error("Floating stick, Fire and a roll to Rockets did not coexist.");
    await send("touchEnd", glide);
    await atRest("Lifting the floating stick");
    const coasting = await step(70);
    if (!coasting.shots || coasting.ammo !== floatRoll.ammo || Math.hypot(coasting.x, coasting.y) > 1) throw new Error("Lifting the floating stick kept thrust or stopped fire.");
    await send("touchEnd");
    await send("touchStart", left);
    await move(glide);
    await cancel();
    await atRest("A cancelled floating stick");
    if (speed(await step(70)) > 1) throw new Error("A cancelled floating stick kept thrust.");
    await tap("Pause");
    await tap("Retry");
    if ((await step(1)).ammo !== fresh.ammo) throw new Error("Retry did not refill the rockets.");

    const resize = async (width, height) => {
        await page.setViewportSize({ width, height });
        await page.waitForFunction(() => document.querySelector("main").offsetWidth === innerWidth && document.querySelector("main").offsetHeight === innerHeight, null, { polling: 20, timeout: 5000 });
    };
    const frame = () => page.evaluate(() => window.nextFrame(performance.now()));
    await resize(640, 360);
    // Pause and Resume overlap at this size. The release must not resume the game.
    await tap("Pause");
    await tap("Mute");
    await tap("Strafe");
    if (!await page.evaluate(() => !window.starwake.strafe() && window.starwake.audioState().muted)) throw new Error("Pause settings missed.");
    await page.keyboard.press("c");
    await frame();
    if (!await page.evaluate(() => window.starwake.strafe())) throw new Error("Keyboard did not toggle strafe back.");
    // By the rules of the `?aim=track` trial there is no strafe lock to switch.
    await page.evaluate(() => window.starwake.aimTrack(true));
    await page.keyboard.press("c");
    await frame();
    if (await page.getByRole("button", { name: "Strafe", exact: true }).isVisible() || !await page.evaluate(() => window.starwake.strafe())) throw new Error("The aim trial still offers strafe.");
    await page.evaluate(() => window.starwake.aimTrack(false));
    await frame();
    await tap("Resume");
    await tap("Rockets");
    // Turning upright plays in portrait, but the turn itself pauses.
    await resize(390, 844);
    if (await page.locator(".rotate").isVisible() || (await step(1)).phase !== "paused") throw new Error("Portrait hid the game or kept flying through the turn.");
    await resize(1024, 768);
    if ((await step(1)).phase !== "paused") throw new Error("Landscape resumed without a press.");
    await tap("Resume");
    const resumed = await step(1);
    if (resumed.phase !== "playing" || resumed.ammo !== fresh.ammo || !await page.evaluate(() => window.starwake.audioState().muted)) throw new Error("Rotation lost mute or leaked a rocket.");

    // Headless Chromium keeps background tabs visible. Exercise the same visibility handler.
    await tap("Rockets");
    await page.evaluate(() => {
        Object.defineProperty(document, "hidden", { configurable: true, value: true });
        document.dispatchEvent(new Event("visibilitychange"));
        delete document.hidden;
        document.dispatchEvent(new Event("visibilitychange"));
    });
    await frame();
    if ((await step(1)).phase !== "paused") throw new Error("Backgrounding did not pause.");
    await page.waitForFunction(() => window.starwake.audioState().state === "suspended", null, { polling: 50, timeout: 5000 });
    await tap("Resume");
    await page.waitForFunction(() => window.starwake.audioState().state === "running", null, { polling: 50, timeout: 5000 });
    if ((await step(1)).ammo !== fresh.ammo || !await page.evaluate(() => window.starwake.audioState().muted)) throw new Error("Backgrounding lost mute or leaked a rocket.");

    await page.evaluate(() => {
        const game = window.starwake;
        const scene = game.scene();
        Object.assign(scene.run, { lives: 0, state: "dead", dead: 0 });
        game.loadScene(scene);
        game.step(0, 0);
        game.draw();
    });
    if (await page.getByRole("button").count()) throw new Error("Game over skipped the lockout.");
    await step(91);
    await page.evaluate(() => window.starwake.draw());
    // Game over's menu drops a press for 400 ms after it changes.
    await page.waitForTimeout(450);
    await tap("Retry");
    if ((await step(1)).phase !== "playing") throw new Error("Game over retry missed.");

    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(gamePage);
    const checkFrame = async (width, height) => {
        const result = await page.evaluate(() => {
            window.starwake.draw();
            const hud = document.querySelector(".hud");
            const box = document.querySelector(".stage").getBoundingClientRect();
            return { width: hud.width, height: hud.height, covers: box.left <= 0 && box.top <= 0 && box.right >= innerWidth && box.bottom >= innerHeight };
        });
        if (result.width !== width || result.height !== height || width === 360 && !result.covers) throw new Error("Wrong touch frame " + JSON.stringify(result));
    };
    await tap("Guide");
    await step(300);
    await checkFrame(360, 780);
    await tap("Next");
    await step(180);
    await resize(844, 390);
    await checkFrame(640, 360);
    await resize(390, 844);
    await checkFrame(360, 780);
    if (!await page.evaluate(() => window.starwake.phase() === "guide" && window.starwake.guide().index === 1)) throw new Error("Rotating lost the guide entry.");
    await tap("Replay");
    await tap("Back");
    await tap("Play");
    await step(360);
    await checkFrame(360, 780);
    const time = () => page.evaluate(() => window.starwake.stageTime());
    const before = await time();
    await tap("Rockets");
    await send("touchStart", { id: 1, x: 90, y: 680 });
    await resize(390, 720);
    await checkFrame(360, 666);
    if ((await step(10)).phase !== "paused" || await time() !== before) throw new Error("Toolbar resize advanced the fight.");
    await cancel();
    await tap("Resume");
    const back = await step(1);
    if (back.phase !== "playing" || back.ammo !== fresh.ammo || back.shots) throw new Error("Toolbar resize leaked input.");
    const rotated = await time();
    await resize(844, 390);
    await checkFrame(640, 360);
    if ((await step(10)).phase !== "paused" || await time() !== rotated) throw new Error("Turning to landscape lost the pause.");
    await tap("Resume");
    await resize(375, 667);
    await checkFrame(360, 642);
    const menu = await page.locator(".touch .menu").boundingBox();
    if (!menu || menu.x < 16 || menu.x + menu.width > 375 - 16 || menu.y + menu.height > 667 - 36) throw new Error("Pause menu reaches into the rounded phone corners.");
    if ((await step(10)).phase !== "paused" || await time() !== rotated) throw new Error("Turning upright advanced the fight.");
    await tap("Resume");
    const uprightBase = await page.locator(".stick").boundingBox();
    const upright = { id: 1, x: 60, y: 260 };
    await send("touchStart", upright);
    await land(upright, "An upright left-zone touch");
    await send("touchEnd");
    const uprightRest = await page.locator(".stick").boundingBox();
    if (Math.abs(uprightRest.x - uprightBase.x) > 0.5 || Math.abs(uprightRest.y - uprightBase.y) > 0.5) throw new Error("Upright stick did not return to rest.");
    const down = { id: 1, x: uprightBase.x + uprightBase.width / 2, y: uprightBase.y + uprightBase.height - 12 };
    const uprightFire = await point("Fire", 2);
    await send("touchStart", down);
    await send("touchStart", down, uprightFire);
    const firing = await step(60);
    const hull = await page.evaluate(() => {
        const { ship, camera } = window.starwake;
        return ((ship.x + ship.y - camera.x - camera.y) * 8 - ship.altitude + 642 * 0.75 / 2) * innerWidth / 270;
    });
    if (!firing.shots || !(hull > 400 && hull + 20 < uprightBase.y)) throw new Error("Portrait stick covered the ship or missed Fire.");
    await move(down, await point("Rockets", 2));
    await resize(844, 390);
    await cancel();
    await tap("Resume");
    const released = await step(70);
    if (released.shots || released.ammo !== firing.ammo) throw new Error("Rotation kept Fire or spent queued rockets.");
    await resize(320, 500);
    if (!await page.locator(".rotate").isVisible() || (await step(1)).phase !== "paused") throw new Error("Small portrait allowed flight.");
    await context.close();
}

// A phone page that can pinch: gameplay must not zoom, and a page that is zoomed anyway (as Safari
// may restore it on reload) must say so, let a pinch zoom back out and leave no input behind.
// Returns whether this browser pinched, as Linux headless Chromium does not.
async function checkZoom(browser, errors) {
    const context = await browser.newContext({ offline: true, hasTouch: true, isMobile: true, deviceScaleFactor: 2, viewport: { width: 844, height: 390 } });
    await context.route(url => !url.href.startsWith("file:"), route => route.abort());
    const page = await context.newPage();
    page.on("pageerror", error => errors.push(error));
    await page.addInitScript(() => { window.requestAnimationFrame = callback => { window.nextFrame = callback; return 0; }; });
    await page.goto(gamePage);
    await page.waitForFunction(() => typeof window.starwake?.draw === "function");
    const client = await context.newCDPSession(page);
    const pinch = (x, y, scaleFactor) => client.send("Input.synthesizePinchGesture", { x, y, scaleFactor, relativeSpeed: 600, gestureSourceType: "touch" });
    const scale = () => page.evaluate(() => window.visualViewport.scale);
    const hint = page.locator(".rotate");
    const tap = async name => {
        const box = await page.getByRole("button", { name, exact: true }).boundingBox();
        await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
    };
    const step = count => page.evaluate(count => {
        const game = window.starwake;
        for (let i = 0; i < count; i++) game.step(0, 0);
        return { shots: game.scene().shots.bolts.length, ammo: game.rocketAmmo(), phase: game.phase() };
    }, count);
    // Headless Chromium on Linux ignores synthesized pinches, so there the page scale is reset directly.
    const zoomOut = async () => {
        for (let i = 0; pinches && i < 4 && await scale() > 1.01; i++) await pinch(100, 100, 0.5);
        if (!pinches) await client.send("Emulation.setPageScaleFactor", { pageScaleFactor: 1 });
        await page.waitForFunction(() => document.querySelector(".rotate").hidden, null, { polling: 20, timeout: 5000 });
    };

    // A zoomed page lets the pinch through, so a pinch-out there shows whether this browser pinches at all.
    await client.send("Emulation.setPageScaleFactor", { pageScaleFactor: 2 });
    await hint.waitFor();
    await pinch(100, 100, 0.5);
    const pinches = await scale() < 1.99;
    await client.send("Emulation.setPageScaleFactor", { pageScaleFactor: 1 });
    await page.waitForFunction(() => document.querySelector(".rotate").hidden, null, { polling: 20, timeout: 5000 });

    await tap("Play");
    const fresh = await step(1);
    if (pinches) await pinch(420, 200, 2);
    await page.touchscreen.tap(420, 200);
    await page.touchscreen.tap(420, 200);
    if (await scale() !== 1 || (await step(1)).phase !== "playing") throw new Error("Gameplay zoomed or stopped on a pinch or double tap.");
    const menus = await page.evaluate(() => ["canvas", ".touch", ".touch .pause"].map(selector => {
        const event = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
        document.querySelector(selector).dispatchEvent(event);
        return event.defaultPrevented;
    }));
    if (menus.includes(false) || await page.evaluate(() => getComputedStyle(document.querySelector("main")).webkitUserSelect) !== "none") throw new Error("Long press can select or open a menu.");

    await step(60);
    await client.send("Emulation.setPageScaleFactor", { pageScaleFactor: 2 });
    await hint.waitFor();
    const zoomed = await hint.textContent();
    if (!zoomed.includes("Pinch out") || !zoomed.includes("pinch zoom") || !await page.getByRole("button", { name: "Reset zoom" }).isVisible() || (await step(10)).phase !== "paused") {
        throw new Error("Zoomed page gave the wrong hint or kept flying: " + zoomed);
    }
    const before = await step(1);
    await zoomOut();
    await step(30);
    const after = await step(1);
    if (after.phase !== "paused" || after.ammo !== before.ammo || after.shots !== before.shots) throw new Error("Zoom recovery steered, fired or resumed.");
    await tap("Resume");
    if ((await step(1)).phase !== "playing") throw new Error("Resume missed after zoom recovery.");

    await client.send("Emulation.setPageScaleFactor", { pageScaleFactor: 2 });
    await page.reload();
    await page.waitForFunction(() => typeof window.starwake?.draw === "function");
    if (!(await hint.textContent()).includes("Pinch out")) throw new Error("Zoomed reload hid the zoom.");
    await zoomOut();
    await tap("Play");
    const replay = await step(1);
    if (replay.phase !== "playing" || replay.shots || replay.ammo !== fresh.ammo) throw new Error("Play missed after a zoomed reload.");

    // A size change that passes within the settle time pauses without advising a rotation.
    // The animation clock is frozen so a slow runner cannot outlast the settle delay before the read.
    await client.send("Animation.enable");
    await client.send("Animation.setPlaybackRate", { playbackRate: 0 });
    await page.setViewportSize({ width: 320, height: 500 });
    await hint.waitFor();
    const settling = await page.evaluate(() => ({ opacity: getComputedStyle(document.querySelector(".rotate")).opacity, text: document.querySelector(".rotate").textContent }));
    if (settling.opacity !== "0" || !settling.text.includes("width 320 < 350")) throw new Error("Size hint showed before the size settled: " + JSON.stringify(settling));
    await client.send("Animation.setPlaybackRate", { playbackRate: 1 });
    await page.setViewportSize({ width: 844, height: 390 });
    await hint.waitFor({ state: "hidden" });
    if ((await step(1)).phase !== "paused") throw new Error("A passing size change kept flying.");
    await context.close();
    return pinches;
}

// The intro on a plain link: its length, once per tab, skipped by a key, a click and a tap that do
// nothing else, and never with motion reduced unless asked for. Frames run only when called for, at
// 60 a second (ten while its length is measured), so a slow runner sees the same
// intro. Returns its length in seconds.
async function checkIntro(browser, errors) {
    const open = async (options, search = "") => {
        const context = await browser.newContext({ offline: true, viewport: { width: 960, height: 540 }, ...options });
        await context.route(url => !url.href.startsWith("file:"), route => route.abort());
        const page = await context.newPage();
        page.on("pageerror", error => errors.push(error));
        page.on("console", message => { if (message.type() === "error") errors.push(new Error(message.text())); });
        await page.addInitScript(() => {
            window.requestAnimationFrame = callback => { window.nextFrame = callback; return 0; };
            window.opened = 0;
            window.open = () => { window.opened++; return null; };
            let now = 0;
            window.run = (count, milliseconds = 1000 / 60) => { for (let i = 0; i < count; i++) window.nextFrame(now += milliseconds); };
        });
        await load(page, plainPage + search);
        return page;
    };
    const load = async (page, url) => {
        await (url ? page.goto(url) : page.reload());
        await page.waitForFunction(() => typeof window.starwake?.draw === "function");
        await page.evaluate(() => window.run(2));
    };
    const state = page => page.evaluate(() => {
        window.run(2);
        return { intro: window.starwake.intro(), phase: window.starwake.phase(), opened: window.opened };
    });
    const expect = async (page, message, intro, phase = "title", opened = 0) => {
        const now = await state(page);
        if (now.intro !== intro || now.phase !== phase || now.opened !== opened) throw new Error(`${message}: ${JSON.stringify(now)}.`);
    };

    const page = await open();
    await expect(page, "The first opening didn't play the intro", true);
    const seconds = await page.evaluate(() => {
        let seconds = 4 / 60;
        for (; window.starwake.intro() && seconds < 30; seconds += 0.1) window.run(1, 100);
        return seconds;
    });
    if (seconds < 11 || seconds > 13) throw new Error(`The intro took ${seconds.toFixed(1)} s, expected about twelve.`);
    await expect(page, "The intro didn't end on the title", false);
    await load(page);
    await expect(page, "A reload played the intro again", false);
    await load(page, plainPage + "?intro=1");
    await expect(page, "?intro=1 didn't play the intro again", true);
    await page.keyboard.press("Enter");
    await expect(page, "Enter did more than skip the intro", false);
    await page.keyboard.press("Enter");
    await expect(page, "Enter after the intro didn't start a run", false, "playing");
    await page.context().close();

    // The GitHub link on the top line, where a click that also reached the title would open it.
    const clicked = await open();
    await clicked.mouse.click(885, 26);
    await expect(clicked, "A click did more than skip the intro", false);
    await clicked.mouse.click(885, 26);
    await expect(clicked, "A click after the intro didn't open GitHub", false, "title", 1);
    await clicked.context().close();

    const phone = await open({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });
    const play = phone.getByRole("button", { name: "Play", exact: true });
    await expect(phone, "The first opening on a phone didn't play the intro", true);
    if (await play.count()) throw new Error("The touch menu shows during the intro.");
    // Where Play comes up once the intro is over.
    await phone.touchscreen.tap(70, 672);
    await expect(phone, "A tap did more than skip the intro", false);
    const box = await play.boundingBox();
    if (!box || box.x > 70 || box.x + box.width < 70 || box.y > 672 || box.y + box.height < 672) throw new Error(`The skipping tap wasn't where Play is: ${JSON.stringify(box)}.`);
    await phone.touchscreen.tap(70, 672);
    await expect(phone, "The second tap didn't start a run", false, "playing");
    await phone.context().close();

    const still = await open({ reducedMotion: "reduce" });
    await expect(still, "Reduced motion didn't skip the intro", false);
    await load(still, plainPage + "?intro=1");
    await expect(still, "?intro=1 didn't play with motion reduced", true);
    await still.context().close();
    const without = await open({}, "?intro=0");
    await expect(without, "?intro=0 played the intro", false);
    await without.context().close();
    return seconds;
}
