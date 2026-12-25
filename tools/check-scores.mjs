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
// - the title loads the board once when the page opens, without a Topten-Player header and without
//   making up a player id; past the title lines' turn the top 10 shows, and Enter pressed then
//   brings the title lines back and starts the run with that one press; each return to the title
//   loads the board again; an empty board or a dead service leaves the title lines on;
// - a run started with Enter asks for a run token (game "starwake", a season), and played to game
//   over its score goes out with that token, a lower-case UUID player id, the name, its kills
//   and whole seconds close to the steps played; sending it again works, a refused name comes
//   back as bad_name, and the board asks with the same player id in the Topten-Player header;
// - past game over's lockout, with the board there, the player picks a name on the keyboard (an
//   Enter pressed during the lockout confirms nothing); a refused name goes back to picking, a picked
//   one goes out and is remembered, and Enter then leaves the top 10 for the title; Escape skips
//   to the top 10 without sending; a board answered after the lockout changes nothing; a send that
//   fails is tried once more, then the top 10 shows;
// - typed letters and digits make a name of up to 9 characters (a tenth is dropped), without their
//   usual jobs (W moves nothing, M doesn't mute, C doesn't switch strafe, digits don't switch
//   effects); Backspace deletes, an empty name isn't sent and a one-letter one is;
// - Escape while sending leaves for the title, and the late answer changes nothing there;
// - on touch (landscape, `?touch=1`), Play tapped while the title shows the top 10 starts a run;
//   the menu's arrows and Delete pick a name and Send sends it, with
//   Retry and Title back afterwards; Title while sending leaves, and the late answer is ignored;
//   a tap on the name opens its text field, which takes small letters and drops other characters,
//   with the name and Send in sight and the game's size kept while the viewport shrinks as under
//   a phone's keyboard; its Send sends a 9-character name, in landscape and portrait;
// - a token answered after the player quit from pause is ignored;
// - an explore run and a run from the startRun hook ask for nothing, and the startStage, setShip,
//   setInvulnerable and loadScene hooks drop a run's token;
// - with the service dead the run plays on as usual, with no token and no board;
// - the normal build (dist/index.html, run `vite build` first) makes no request at all and keeps
//   the title lines on.
const root = fileURLToPath(new URL("../", import.meta.url));
const scoresUrl = "https://scores.test";
// A run that ends sooner than this many simulated seconds would be a broken fight.
const maxSeconds = 20 * 60;
// The title lines' turn, in steps, and a little more: past it the top 10 has its turn.
const titleTurn = 12 * 60 + 10;

const out = await mkdtemp(join(tmpdir(), "starwake-scores-"));
const browser = await chromium.launch({ args: ["--enable-unsafe-swiftshader"] });
try {
    process.env.VITE_SCORES_URL = scoresUrl;
    await build({ root, logLevel: "warn", build: { outDir: out, emptyOutDir: true } });
    delete process.env.VITE_SCORES_URL;

    const { page, errors, network } = await openGame(pathToFileURL(join(out, "index.html")).href);
    const enabled = await page.evaluate(() => window.starwake.scores().enabled);
    if (!enabled) throw new Error("The build with VITE_SCORES_URL doesn't talk to the scores service.");

    // The title: the board loads once without a player id, takes its turn, and Enter brings the
    // title lines back while starting the run.
    const titleBoard = await titleBoardTurn(page);
    const opening = await page.evaluate(() => ({ boards: window.calls.filter(call => call.path.startsWith("/v1/boards/starwake")), player: localStorage.getItem("starwake.player") }));
    if (!titleBoard || opening.boards.length !== 1 || "Topten-Player" in opening.boards[0].headers || opening.player !== null) {
        throw new Error(`title board: shown ${titleBoard}, ${opening.boards.length} loads, player header sent: ${opening.boards.some(call => "Topten-Player" in call.headers)}, player id made: ${opening.player !== null}.`);
    }

    // A player's run, played to game over without hooks that change it.
    await pressKey(page, "Enter");
    const woken = await page.evaluate(() => ({ phase: window.starwake.phase(), ...window.starwake.scores() }));
    if (woken.phase !== "playing" || woken.titleBoard) throw new Error(`Enter on the title's top 10: ${woken.phase}, board still shown: ${woken.titleBoard}.`);
    await page.waitForFunction(() => window.starwake.scores().token, null, { timeout: 5000, polling: 50 });
    const runRequest = await page.evaluate(() => window.calls.find(call => call.path === "/v1/runs"));
    if (runRequest?.method !== "POST" || runRequest.body?.game !== "starwake" || !Number.isInteger(runRequest.body?.season)) {
        throw new Error(`run token request: ${JSON.stringify(runRequest)}.`);
    }
    const played = await playToGameOver(page);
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
    if (sent.kind !== "sent" || again.kind !== "sent" || refused.kind !== "bad_name") throw new Error(`sending: ${sent.kind}, again ${again.kind}, refused name ${refused.kind}.`);
    if (claim?.token !== "token-1" || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(claim.player) || claim.name !== "ABC") {
        throw new Error(`sent claim: ${JSON.stringify({ ...claim, player: claim?.player ? "(set)" : claim?.player })}.`);
    }
    if (claim.score !== played.score || claim.kills !== played.kills || claim.seconds !== Math.floor(played.seconds)) throw new Error(`sent ${claim.score} points, ${claim.kills} kills, ${claim.seconds} s; the run had ${played.score}, ${played.kills}, ${played.seconds.toFixed(1)} s.`);
    const boardCall = calls.filter(call => call.path.startsWith("/v1/boards/starwake")).at(-1);
    if (!board || board.top.length !== 1 || boardCall?.headers["Topten-Player"] !== claim.player) throw new Error("The board didn't load, or asked without the player's id.");

    // The board screen: an Enter during the lockout is dropped; past it the remembered name
    // (XXX, refused) comes up, then YWX goes out.
    await stepGame(page, 30);
    await pressKey(page, "Enter");
    await stepGame(page, 90);
    const picking = await page.evaluate(() => ({ calls: window.calls.length, ...window.starwake.scores() }));
    if (picking.screen !== "picking" || picking.name !== "XXX" || picking.calls !== calls.length) throw new Error(`board screen after the lockout: ${JSON.stringify(picking)}, ${picking.calls - calls.length} new requests.`);
    await pressKey(page, "Enter");
    await page.waitForFunction(count => window.calls.length > count && window.starwake.scores().screen === "picking", picking.calls, { timeout: 5000, polling: 50 });
    for (const key of ["ArrowLeft", "ArrowLeft", "ArrowLeft", "ArrowLeft", "ArrowUp", "ArrowRight", "ArrowDown", "ArrowRight", "ArrowRight", "ArrowRight"]) await pressKey(page, key);
    await pressKey(page, "Enter");
    await page.waitForFunction(() => window.starwake.scores().screen === "board", null, { timeout: 5000, polling: 50 });
    const picked = await page.evaluate(() => ({ names: window.calls.filter(call => call.path === "/v1/scores").map(call => call.body.name), kept: localStorage.getItem("starwake.initials") }));
    if (picked.names.slice(-2).join() !== "XXX,YWX" || picked.kept !== "YWX") throw new Error(`picked name: sent ${picked.names.join(", ")}, kept ${picked.kept}.`);
    const boardsBefore = await page.evaluate(() => window.calls.filter(call => call.path.startsWith("/v1/boards/starwake")).length);
    await pressKey(page, "Enter");
    if (await page.evaluate(() => window.starwake.phase()) !== "title") throw new Error("Enter on the top 10 didn't go to the title.");
    const reloaded = await page.evaluate(() => window.calls.filter(call => call.path.startsWith("/v1/boards/starwake")));
    if (reloaded.length !== boardsBefore + 1 || !reloaded.at(-1).headers["Topten-Player"]) throw new Error(`Back on the title the board loaded ${reloaded.length - boardsBefore} times, player header: ${Boolean(reloaded.at(-1)?.headers["Topten-Player"])}.`);
    if (!await titleBoardTurn(page)) throw new Error("The top 10 didn't take its turn on the title after a run.");

    // An empty board leaves the title lines on.
    await page.evaluate(() => { window.emptyBoard = true; });
    await startRun(page);
    await pressKey(page, "Escape");
    await pressKey(page, "Escape");
    const emptyTitle = await titleBoardTurn(page);
    await page.evaluate(() => { window.emptyBoard = false; });
    if (emptyTitle) throw new Error("An empty board took a turn on the title.");

    // Escape skips to the top 10 and sends nothing.
    await startRun(page);
    await playToGameOver(page);
    await stepGame(page, 120);
    const skipFrom = await page.evaluate(() => window.calls.length);
    await pressKey(page, "Escape");
    const skipped = await page.evaluate(() => ({ calls: window.calls.length, ...window.starwake.scores() }));
    if (skipped.screen !== "board" || skipped.calls !== skipFrom) throw new Error(`skipping: ${skipped.screen}, ${skipped.calls - skipFrom} requests.`);
    await pressKey(page, "Enter");

    // A board answered after the lockout: game over stays as it is, then and after the answer.
    await startRun(page);
    await page.evaluate(() => { window.hold = true; });
    await playToGameOver(page);
    await stepGame(page, 120);
    const late = await page.evaluate(async () => {
        const before = window.starwake.scores().screen;
        window.hold = false;
        await window.release();
        return { before, after: window.starwake.scores().screen };
    });
    if (late.before !== "off" || late.after !== "off") throw new Error(`late board: ${late.before}, then ${late.after}.`);
    await pressKey(page, "Enter");

    // A send that fails is tried once more, then the top 10 shows and Enter leaves.
    await startRun(page);
    await playToGameOver(page);
    await stepGame(page, 120);
    const failFrom = await page.evaluate(() => { window.failScores = true; return window.calls.length; });
    await pressKey(page, "Enter");
    await page.waitForFunction(() => window.starwake.scores().screen === "board", null, { timeout: 5000, polling: 50 });
    const failed = await page.evaluate(count => { window.failScores = false; return window.calls.slice(count).filter(call => call.path === "/v1/scores").length; }, failFrom);
    if (failed !== 2) throw new Error(`A failed send was sent ${failed} times.`);
    await pressKey(page, "Enter");
    if (await page.evaluate(() => window.starwake.phase()) !== "title") throw new Error("Enter after a failed send didn't go to the title.");

    // A typed name: letters and digits only type, Backspace deletes, a tenth character is dropped.
    await startRun(page);
    await playToGameOver(page);
    await stepGame(page, 30);
    await stepGame(page, 90);
    const keysBefore = await page.evaluate(() => ({ muted: window.starwake.audioState().muted, strafe: window.starwake.strafe(), effects: { ...window.starwake.effects } }));
    for (const key of ["Backspace", "Backspace", "Backspace", "Backspace"]) await pressKey(page, key);
    const emptied = await page.evaluate(() => ({ calls: window.calls.length, name: window.starwake.scores().name }));
    await pressKey(page, "Enter");
    const notSent = await page.evaluate(() => ({ calls: window.calls.length, screen: window.starwake.scores().screen }));
    if (emptied.name !== "" || notSent.screen !== "picking" || notSent.calls !== emptied.calls) throw new Error(`empty name: "${emptied.name}", ${notSent.screen} after Enter, ${notSent.calls - emptied.calls} requests.`);
    for (const key of ["KeyW", "KeyM", "KeyX", "Backspace", "KeyC", "Digit1", "KeyP", "KeyF", "KeyL", "KeyG", "Digit9", "KeyB"]) await pressKey(page, key);
    const typed = await page.evaluate(() => ({ muted: window.starwake.audioState().muted, strafe: window.starwake.strafe(), effects: { ...window.starwake.effects }, ...window.starwake.scores() }));
    if (typed.screen !== "picking" || typed.name !== "WMC1PFLG9" || typed.muted !== keysBefore.muted || typed.strafe !== keysBefore.strafe || JSON.stringify(typed.effects) !== JSON.stringify(keysBefore.effects)) {
        throw new Error(`typed name: ${typed.screen}, ${typed.name}; muted ${keysBefore.muted} → ${typed.muted}, strafe ${keysBefore.strafe} → ${typed.strafe}, effects changed: ${JSON.stringify(typed.effects) !== JSON.stringify(keysBefore.effects)}.`);
    }
    await pressKey(page, "Enter");
    await page.waitForFunction(() => window.starwake.scores().screen === "board", null, { timeout: 5000, polling: 50 });
    const typedSent = await page.evaluate(() => window.calls.filter(call => call.path === "/v1/scores").at(-1)?.body.name);
    if (typedSent !== "WMC1PFLG9") throw new Error(`typed name sent as ${typedSent}.`);
    await pressKey(page, "Enter");

    // The 9 characters are remembered, and deleted down to one that goes out alone.
    await startRun(page);
    await playToGameOver(page);
    await stepGame(page, 30);
    await stepGame(page, 90);
    const remembered = await page.evaluate(() => window.starwake.scores().name);
    for (let i = 0; i < 8; i++) await pressKey(page, "Backspace");
    await pressKey(page, "Enter");
    await page.waitForFunction(() => window.starwake.scores().screen === "board", null, { timeout: 5000, polling: 50 });
    const shortSent = await page.evaluate(() => window.calls.filter(call => call.path === "/v1/scores").at(-1)?.body.name);
    if (remembered !== "WMC1PFLG9" || shortSent !== "W") throw new Error(`short name: remembered ${remembered}, sent ${shortSent}.`);
    await pressKey(page, "Enter");

    // Escape while sending leaves for the title; the answer arriving later changes nothing.
    await startRun(page);
    await playToGameOver(page);
    await stepGame(page, 30);
    await stepGame(page, 90);
    await page.evaluate(() => { window.holdScores = true; });
    await pressKey(page, "Enter");
    const sending = await page.evaluate(() => window.starwake.scores().screen);
    await pressKey(page, "Escape");
    const leftSending = await page.evaluate(async () => {
        const phase = window.starwake.phase();
        window.holdScores = false;
        await window.release();
        window.nextFrame?.(performance.now());
        return { phase, after: window.starwake.phase(), ...window.starwake.scores() };
    });
    if (sending !== "sending" || leftSending.phase !== "title" || leftSending.after !== "title" || leftSending.screen !== "off") throw new Error(`Escape while sending: ${sending}, then ${JSON.stringify(leftSending)}.`);

    // Quitting from pause before the token arrives: the late answer is ignored.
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
    await pressKey(page, "Escape");
    await pressKey(page, "Escape");
    if (await titleBoardTurn(page)) throw new Error("With the service dead, an old board took a turn on the title.");
    if (errors.length) throw errors[0];
    if (network.length) throw new Error(`Real network requests: ${network.join(", ")}.`);

    // Touch: the menu picks and sends; Title while sending leaves, and the late answer is ignored.
    const touched = await openGame(pathToFileURL(join(out, "index.html")).href + "?touch=1", browser, { viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true });
    const tap = async selector => {
        await touched.page.tap(`.touch .menu ${selector}`);
        await touched.page.evaluate(() => window.nextFrame?.(performance.now()));
    };
    // Game over's menu drops a press for 400 ms after it changes.
    const settleMenu = () => touched.page.waitForTimeout(450);
    if (!await titleBoardTurn(touched.page)) throw new Error("The top 10 didn't take its turn on the touch title.");
    await tap(".play");
    if (await touched.page.evaluate(() => window.starwake.phase()) !== "playing") throw new Error("Play tapped on the title's top 10 didn't start a run.");
    await touched.page.waitForFunction(() => window.starwake.scores().token, null, { timeout: 5000, polling: 50 });
    await playToGameOver(touched.page);
    await stepGame(touched.page, 30);
    await stepGame(touched.page, 90);
    await touched.page.evaluate(() => window.nextFrame?.(performance.now()));
    await settleMenu();
    const touchMenu = async () => touched.page.evaluate(() => [...document.querySelectorAll(".touch .menu button")].filter(key => !key.hidden).map(key => key.className.split(" ")[0]).join());
    const pickMenu = await touchMenu();
    for (const key of [".previous-place", ".previous-place", ".previous-place", ".next-letter", ".next-place", ".previous-letter", ".next-place", ".next-place", ".next-place", ".next-letter", ".next-place", ".delete"]) await tap(key);
    const touchPicked = await touched.page.evaluate(() => window.starwake.scores().name);
    await tap(".send");
    await touched.page.waitForFunction(() => window.starwake.scores().screen === "board", null, { timeout: 5000, polling: 50 });
    await touched.page.evaluate(() => window.nextFrame?.(performance.now()));
    await settleMenu();
    const boardMenu = await touchMenu();
    const touchSent = await touched.page.evaluate(() => window.calls.filter(call => call.path === "/v1/scores").at(-1)?.body.name);
    // From XXX (remembered): the first up to Y, the second down to W, right stops at the empty fourth, up to A there, and Delete takes it back.
    if (touchPicked !== "YWX" || touchSent !== "YWX" || pickMenu !== "previous-place,next-letter,previous-letter,next-place,delete,send,skip" || !boardMenu.startsWith("retry,title")) {
        throw new Error(`touch entry: picked ${touchPicked}, sent ${touchSent}; menu ${pickMenu}, then ${boardMenu}.`);
    }
    await tap(".retry");
    await touched.page.waitForFunction(() => window.starwake.scores().token, null, { timeout: 5000, polling: 50 });
    await playToGameOver(touched.page);
    await stepGame(touched.page, 30);
    await stepGame(touched.page, 90);
    await touched.page.evaluate(() => { window.holdScores = true; window.nextFrame?.(performance.now()); });
    await settleMenu();
    await tap(".send");
    await settleMenu();
    const sendingMenu = await touchMenu();
    await tap(".title");
    const touchLeft = await touched.page.evaluate(async () => {
        const phase = window.starwake.phase();
        window.holdScores = false;
        await window.release();
        window.nextFrame?.(performance.now());
        return { phase, after: window.starwake.phase(), ...window.starwake.scores() };
    });
    if (!sendingMenu.startsWith("title") || touchLeft.phase !== "title" || touchLeft.after !== "title" || touchLeft.screen !== "off") throw new Error(`Title while sending on touch: menu ${sendingMenu}, then ${JSON.stringify(touchLeft)}.`);

    // The phone's keyboard: a tap on the name focuses its field, and a shrunken viewport stands in
    // for the keyboard, which no emulated browser shows.
    for (const [size, covered, typing, name] of [[{ width: 844, height: 390 }, 200, "nova-1 x", "NOVA1X"], [{ width: 390, height: 844 }, 340, "Köln4567890", "KLN456789"]]) {
        await touched.page.setViewportSize(size);
        await touched.page.waitForTimeout(100);
        await tap(".play");
        await touched.page.waitForFunction(() => window.starwake.scores().token, null, { timeout: 5000, polling: 50 });
        await playToGameOver(touched.page);
        await stepGame(touched.page, 30);
        await stepGame(touched.page, 90);
        for (let i = 0; i < 3; i++) await touched.page.evaluate(() => window.nextFrame?.(performance.now()));
        const stageSize = () => touched.page.evaluate(() => { const box = document.querySelector(".stage").getBoundingClientRect(); return `${box.width}x${box.height}`; });
        const stageBefore = await stageSize();
        await touched.page.tap(".touch .entry input");
        await touched.page.setViewportSize({ width: size.width, height: size.height - covered });
        await touched.page.waitForTimeout(100);
        for (let i = 0; i < 9; i++) await touched.page.keyboard.press("Backspace");
        await touched.page.keyboard.type(typing);
        const open = await touched.page.evaluate(() => {
            const inside = selector => { const box = document.querySelector(selector).getBoundingClientRect(); return box.width > 0 && box.left >= 0 && box.top >= 0 && box.right <= innerWidth && box.bottom <= innerHeight; };
            return { name: window.starwake.scores().name, focused: document.activeElement?.tagName, inSight: inside(".entry input") && inside(".entry .send"), hint: !document.querySelector(".rotate").hidden };
        });
        const stageOpen = await stageSize();
        if (open.name !== name || open.focused !== "INPUT" || !open.inSight || open.hint || stageOpen !== stageBefore) throw new Error(`phone keyboard at ${size.width} × ${size.height}: ${JSON.stringify(open)}, stage ${stageBefore} → ${stageOpen}.`);
        await touched.page.tap(".touch .entry .send");
        await touched.page.waitForFunction(() => window.starwake.scores().screen === "board", null, { timeout: 5000, polling: 50 });
        await touched.page.setViewportSize(size);
        await touched.page.waitForTimeout(800);
        await touched.page.evaluate(() => window.nextFrame?.(performance.now()));
        const fieldSent = await touched.page.evaluate(() => window.calls.filter(call => call.path === "/v1/scores").at(-1)?.body.name);
        const stageAfter = await stageSize();
        if (fieldSent !== name || stageAfter !== stageBefore) throw new Error(`phone keyboard closed: sent ${fieldSent}, stage ${stageBefore} → ${stageAfter}.`);
        await tap(".title");
    }
    if (touched.errors.length) throw touched.errors[0];
    if (touched.network.length) throw new Error(`Real network requests on touch: ${touched.network.join(", ")}.`);

    // The normal build: a played run asks nothing.
    const normal = await openGame(pathToFileURL(root + "dist/index.html").href, browser);
    const normalTitle = await titleBoardTurn(normal.page);
    await pressKey(normal.page, "Enter");
    const offline = await normal.page.evaluate(async () => {
        const game = window.starwake;
        for (let i = 0; i < 600; i++) game.step(0, 0);
        await game.loadBoard();
        return { phase: game.phase(), calls: window.calls.length, ...game.scores() };
    });
    if (offline.enabled || offline.calls || normal.network.length || offline.phase !== "playing" || normalTitle) throw new Error(`normal build: ${JSON.stringify(offline)}, ${normal.network.length} network requests, title board ${normalTitle}.`);
    if (normal.errors.length) throw normal.errors[0];

    console.log(`scores: ok, the title loaded the board without a player id, showed its top 10 in turn and Enter there started the run, it loaded again after the run and an empty board or a dead service kept the title lines; a player's run got its token and played to game over in ${played.seconds.toFixed(0)} s (${played.score} points, ${played.kills} kills), sent with its whole seconds, sent again and refused for a bad name; the board asked with the player id; a name picked on the keyboard went out after a refused one, Escape skipped, a late board changed nothing and a failed send was tried twice; typed names of 9 characters and of one went out without their keys' usual jobs; Escape while sending left for the title; touch Play on the title's top 10 started a run, touch picked and sent a name, the phone's keyboard field took one in landscape and portrait, and Title while sending left; a late token after quitting ignored; explore and hook runs asked nothing; ${Object.keys(dropped).join(", ")} dropped the token; a dead service changed nothing; the normal build made no request`);
} finally {
    await browser.close();
    await rm(out, { recursive: true, force: true });
}

// Opens a build from a file with networking off and its frame loop frozen, fetch answered inside
// the page: tokens token-1, token-2…, a one-entry board (empty with `window.emptyBoard`), "XXX"
// refused as a name (and kept as the last one sent). `window.hold` keeps answers back until `window.release()`, and
// `window.holdScores` only the scores sent; `window.dead` makes every request fail and
// `window.failScores` every score sent.
async function openGame(url, shared = browser, options = { viewport: { width: 960, height: 540 } }) {
    const context = await shared.newContext({ offline: true, ...options });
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
        if (!localStorage.getItem("starwake.initials")) localStorage.setItem("starwake.initials", "XXX");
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
            if (window.hold || (window.holdScores && path === "/v1/scores")) await new Promise(resolve => held.push(resolve));
            if (window.dead || (window.failScores && path === "/v1/scores")) throw new TypeError("Failed to fetch");
            const body = init.body ? JSON.parse(init.body) : null;
            if (path === "/v1/runs") return json(201, { token: `token-${++tokens}` });
            if (path === "/v1/scores") {
                if (body.name === "XXX") return json(422, { error: "bad_name" });
                return json(201, { you: { rank: 1, name: body.name, score: body.score, at: 1 } });
            }
            if (path.startsWith("/v1/boards/starwake")) return json(200, { game: "starwake", season: 1, top: window.emptyBoard ? [] : [{ rank: 1, name: "ABC", score: 100, at: 1 }], you: null });
            return json(404, { error: "unknown_game" });
        };
    }, scoresUrl);
    await page.goto(url);
    await page.waitForFunction(() => typeof window.starwake?.step === "function");
    if (errors.length) throw errors[0];
    return { page, errors, network };
}

// Plays a started run to game over, firing in bursts and standing still.
async function playToGameOver(page) {
    return page.evaluate(limit => {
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
}

// Waits for the title's board to load (or fail), steps past the title lines' turn and says whether the top 10 shows.
async function titleBoardTurn(page) {
    await page.waitForTimeout(100);
    await stepGame(page, titleTurn);
    return page.evaluate(() => window.starwake.scores().titleBoard);
}

// Starts a run with Enter from the title and waits for its token.
async function startRun(page) {
    await pressKey(page, "Enter");
    await page.waitForFunction(() => window.starwake.scores().token, null, { timeout: 5000, polling: 50 });
}

async function stepGame(page, steps) {
    await page.evaluate(count => { for (let i = 0; i < count; i++) window.starwake.step(0, 0); }, steps);
}

// Presses a key and runs one frame, so the game takes the press the way a player's arrives.
async function pressKey(page, key) {
    await page.keyboard.press(key);
    await page.evaluate(() => window.nextFrame?.(performance.now()));
}
