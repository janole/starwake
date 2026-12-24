import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { chromium } from "playwright";
import { build } from "vite";

// The shared high score's client against a scores service the test page plays itself. Builds the
// game with VITE_SCORES_URL set into a temporary folder (removed afterwards, so dist/ keeps the
// normal build), opens it from a file with networking off, and replaces fetch inside the page with
// made-up answers. Fails on page errors, on any real network request, or unless:
// - a run started with Enter asks for a run token (game "starwake", a season), and played to game
//   over its score goes out with that token, a lower-case UUID player id, the initials, its kills
//   and whole seconds close to the steps played; sending it again works, refused initials come
//   back as bad_name, and the board asks with the same player id in the Topten-Player header;
// - a token answered after the player quit from pause is ignored;
// - an explore run and a run from the startRun hook ask for nothing, and the startStage, setShip,
//   setInvulnerable and loadScene hooks drop a run's token;
// - with the service dead the run plays on as usual, with no token and no board;
// - the normal build (dist/index.html, run `vite build` first) makes no request at all.
const root = fileURLToPath(new URL("../", import.meta.url));
const scoresUrl = "https://scores.test";
// A run that ends sooner than this many simulated seconds would be a broken fight.
const maxSeconds = 20 * 60;

const out = await mkdtemp(join(tmpdir(), "starwake-scores-"));
const browser = await chromium.launch({ args: ["--enable-unsafe-swiftshader"] });
try {
    process.env.VITE_SCORES_URL = scoresUrl;
    await build({ root, logLevel: "warn", build: { outDir: out, emptyOutDir: true } });
    delete process.env.VITE_SCORES_URL;

    const { page, errors, network } = await openGame(pathToFileURL(join(out, "index.html")).href);
    const enabled = await page.evaluate(() => window.starwake.scores().enabled);
    if (!enabled) throw new Error("The build with VITE_SCORES_URL doesn't talk to the scores service.");

    // A player's run, played to game over without hooks that change it.
    await pressKey(page, "Enter");
    await page.waitForFunction(() => window.starwake.scores().token, null, { timeout: 5000, polling: 50 });
    const runRequest = await page.evaluate(() => window.calls.find(call => call.path === "/v1/runs"));
    if (runRequest?.method !== "POST" || runRequest.body?.game !== "starwake" || !Number.isInteger(runRequest.body?.season)) {
        throw new Error(`run token request: ${JSON.stringify(runRequest)}.`);
    }
    const played = await page.evaluate(limit => {
        const game = window.starwake;
        let steps = 0;
        while (game.phase() === "playing" && steps < limit) {
            game.setFiring(steps % 120 < 90);
            game.step(0, 0);
            steps++;
        }
        game.setFiring(false);
        return { steps, phase: game.phase(), score: game.score(), kills: game.kills(), ...game.scores() };
    }, maxSeconds * 60);
    if (played.phase !== "over") throw new Error(`player run: still ${played.phase} after ${played.steps / 60} s.`);
    if (played.score <= 0 || !played.canSend) throw new Error(`player run: ended at ${played.score} points, can send: ${played.canSend}.`);
    // Hit-stop freezes steps, so the run is a little shorter than the steps played.
    if (!(played.seconds <= played.steps / 60 && played.seconds > played.steps / 60 * 0.8)) throw new Error(`player run: ${played.seconds.toFixed(1)} s counted over ${(played.steps / 60).toFixed(1)} s of steps.`);
    const sent = await page.evaluate(() => window.starwake.sendScore("ABC"));
    const again = await page.evaluate(() => window.starwake.sendScore("ABC"));
    const refused = await page.evaluate(() => window.starwake.sendScore("XXX"));
    const board = await page.evaluate(() => window.starwake.loadBoard());
    const calls = await page.evaluate(() => window.calls);
    const scoreCalls = calls.filter(call => call.path === "/v1/scores");
    const claim = scoreCalls[0]?.body;
    if (sent.kind !== "sent" || again.kind !== "sent" || refused.kind !== "bad_name") throw new Error(`sending: ${sent.kind}, again ${again.kind}, refused initials ${refused.kind}.`);
    if (claim?.token !== "token-1" || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(claim.player) || claim.name !== "ABC") {
        throw new Error(`sent claim: ${JSON.stringify({ ...claim, player: claim?.player ? "(set)" : claim?.player })}.`);
    }
    if (claim.score !== played.score || claim.kills !== played.kills || claim.seconds !== Math.floor(played.seconds)) throw new Error(`sent ${claim.score} points, ${claim.kills} kills, ${claim.seconds} s; the run had ${played.score}, ${played.kills}, ${played.seconds.toFixed(1)} s.`);
    const boardCall = calls.find(call => call.path.startsWith("/v1/boards/starwake"));
    if (!board || board.top.length !== 1 || boardCall?.headers["Topten-Player"] !== claim.player) throw new Error("The board didn't load, or asked without the player's id.");

    // Quitting from pause before the token arrives: the late answer is ignored. First game over's
    // lockout passes, and Enter leaves it.
    await page.evaluate(() => { for (let i = 0; i < 120; i++) window.starwake.step(0, 0); });
    await pressKey(page, "Enter");
    await page.evaluate(() => { window.hold = true; });
    await pressKey(page, "Enter");
    await pressKey(page, "KeyP");
    await pressKey(page, "Escape");
    const quit = await page.evaluate(async () => {
        const phase = window.starwake.phase();
        window.hold = false;
        await window.release();
        return { phase, ...window.starwake.scores() };
    });
    if (quit.phase !== "title" || quit.token) throw new Error(`quit from pause: on ${quit.phase}, token kept: ${quit.token}.`);

    // Explore runs and hook-driven runs ask for nothing; hooks that change a run drop its token.
    const before = await page.evaluate(() => window.calls.length);
    await page.evaluate(() => window.starwake.explore(true));
    await pressKey(page, "Enter");
    await page.evaluate(() => { window.starwake.step(0, 0); window.starwake.startRun(); window.starwake.explore(false); window.starwake.startRun(); });
    const quiet = await page.evaluate(() => window.calls.length);
    if (quiet !== before) throw new Error(`An explore run or the startRun hook asked the service (${quiet - before} requests).`);
    const dropped = {};
    for (const hook of ["startStage", "setShip", "setInvulnerable", "loadScene"]) {
        await pressKey(page, "Escape");
        await pressKey(page, "Escape");
        await pressKey(page, "Enter");
        await page.waitForFunction(() => window.starwake.scores().token, null, { timeout: 5000, polling: 50 });
        dropped[hook] = await page.evaluate(hook => {
            const game = window.starwake;
            const calls = { startStage: () => game.startStage(2, 0), setShip: () => game.setShip({ x: 3 }), setInvulnerable: () => game.setInvulnerable(true), loadScene: () => game.loadScene(game.scene()) };
            calls[hook]();
            game.setInvulnerable(false);
            return !game.scores().token;
        }, hook);
    }
    const kept = Object.entries(dropped).filter(([, gone]) => !gone).map(([hook]) => hook);
    if (kept.length) throw new Error(`These hooks kept the run's token: ${kept.join(", ")}.`);
    if (errors.length) throw errors[0];

    // A dead service: the run plays on, with no token and no board.
    await page.evaluate(() => { window.dead = true; });
    await pressKey(page, "Escape");
    await pressKey(page, "Escape");
    await pressKey(page, "Enter");
    const deadRun = await page.evaluate(async () => {
        const game = window.starwake;
        await new Promise(resolve => setTimeout(resolve, 100));
        for (let i = 0; i < 600; i++) game.step(0, 0);
        return { phase: game.phase(), board: await game.loadBoard(), ...game.scores() };
    });
    if (deadRun.phase !== "playing" || deadRun.token || deadRun.board !== null) throw new Error(`dead service: ${JSON.stringify(deadRun)}.`);
    if (errors.length) throw errors[0];
    if (network.length) throw new Error(`Real network requests: ${network.join(", ")}.`);

    // The normal build: a played run asks nothing.
    const normal = await openGame(pathToFileURL(root + "dist/index.html").href, browser);
    await pressKey(normal.page, "Enter");
    const offline = await normal.page.evaluate(async () => {
        const game = window.starwake;
        for (let i = 0; i < 600; i++) game.step(0, 0);
        await game.loadBoard();
        return { phase: game.phase(), calls: window.calls.length, ...game.scores() };
    });
    if (offline.enabled || offline.calls || normal.network.length || offline.phase !== "playing") throw new Error(`normal build: ${JSON.stringify(offline)}, ${normal.network.length} network requests.`);
    if (normal.errors.length) throw normal.errors[0];

    console.log(`scores: ok, a player's run got its token and played to game over in ${played.seconds.toFixed(0)} s (${played.score} points, ${played.kills} kills), sent with its whole seconds, sent again and refused for bad initials; the board asked with the player id; a late token after quitting ignored; explore and hook runs asked nothing; ${Object.keys(dropped).join(", ")} dropped the token; a dead service changed nothing; the normal build made no request`);
} finally {
    await browser.close();
    await rm(out, { recursive: true, force: true });
}

// Opens a build from a file with networking off and its frame loop frozen, fetch answered inside
// the page: tokens token-1, token-2…, a one-entry board, "XXX" refused as initials. `window.hold`
// keeps answers back until `window.release()`, and `window.dead` makes every request fail.
async function openGame(url, shared = browser) {
    const context = await shared.newContext({ offline: true, viewport: { width: 960, height: 540 } });
    const network = [];
    await context.route(url => !url.href.startsWith("file:"), route => { network.push(route.request().url()); return route.abort(); });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", error => errors.push(error));
    page.on("console", message => { if (message.type() === "error") errors.push(new Error(message.text())); });
    await page.addInitScript(base => {
        window.requestAnimationFrame = callback => { window.nextFrame = callback; return 0; };
        window.cancelAnimationFrame = () => {};
        window.calls = [];
        let tokens = 0;
        let held = [];
        window.release = async () => {
            const waiting = held;
            held = [];
            for (const resolve of waiting) resolve();
            await new Promise(resolve => setTimeout(resolve, 50));
        };
        const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
        window.fetch = async (input, init = {}) => {
            const path = String(input).startsWith(base) ? String(input).slice(base.length) : String(input);
            window.calls.push({ path, method: init.method ?? "GET", headers: init.headers ?? {}, body: init.body ? JSON.parse(init.body) : null });
            if (window.hold) await new Promise(resolve => held.push(resolve));
            if (window.dead) throw new TypeError("Failed to fetch");
            const body = init.body ? JSON.parse(init.body) : null;
            if (path === "/v1/runs") return json(201, { token: `token-${++tokens}` });
            if (path === "/v1/scores") {
                if (body.name === "XXX") return json(422, { error: "bad_name" });
                return json(201, { you: { rank: 1, name: body.name, score: body.score, at: 1 } });
            }
            if (path.startsWith("/v1/boards/starwake")) return json(200, { game: "starwake", season: 1, top: [{ rank: 1, name: "ABC", score: 100, at: 1 }], you: null });
            return json(404, { error: "unknown_game" });
        };
    }, scoresUrl);
    await page.goto(url);
    await page.waitForFunction(() => typeof window.starwake?.step === "function");
    if (errors.length) throw errors[0];
    return { page, errors, network };
}

// Presses a key and runs one frame, so the game takes the press the way a player's arrives.
async function pressKey(page, key) {
    await page.keyboard.press(key);
    await page.evaluate(() => window.nextFrame?.(performance.now()));
}
