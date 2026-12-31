import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { gunzipSync, gzipSync } from "node:zlib";
import { build } from "vite";

import { launchBrowser } from "./launch-browser.mjs";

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
// - a score in the top 10 is followed once by the run's recording, packed, with the run's token and
//   its version, and by nothing when the score fails or the player skips;
// - on a second device T opens the top 10, where the arrows choose only among the runs this version
//   can play and Enter plays one to its game over, paused, sped up and through a resized window in
//   between; Escape goes back; a changed recording stops, a broken or missing one never starts, and
//   the viewer's high score, storage, settings and frame stay as they were; on touch a tap on a run
//   plays it, with pause, speed and Back;
// - behind the title plays the best run recorded in its format, round and round, passing over one that
//   differs, with no recording loaded while data is saved and none played with reduced motion; a run
//   started in the middle of it replays exactly on a page where nothing played behind the title;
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

const browser = await launchBrowser();
const out = await mkdtemp(join(tmpdir(), "starwake-scores-"));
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

    // The recording follows its score once, in the background.
    await page.waitForFunction(() => window.uploads.length > 0, null, { timeout: 5000, polling: 50 });
    const [upload, extra] = await page.evaluate(() => window.uploads);
    const recorded = await page.evaluate(() => [...window.starwake.recording()]);
    if (extra || upload.path !== "/v1/recordings?version=2-landscape" || upload.headers["Topten-Token"] !== "token-1" || Buffer.compare(gunzipSync(Buffer.from(upload.bytes)), Buffer.from(recorded)) !== 0) {
        throw new Error(`recording sent: ${upload.path}, ${upload.bytes.length} bytes for a run of ${recorded.length}, sent again: ${Boolean(extra)}.`);
    }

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
    const uploadsBefore = await page.evaluate(() => window.uploads.length);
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
    await page.waitForTimeout(100);
    const uploadsAfter = await page.evaluate(() => window.uploads.length);
    if (uploadsAfter !== uploadsBefore) throw new Error("A skipped run or a failed score sent its recording.");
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

    // Another device: a top 10 of runs that can and can't be watched.
    const changed = Buffer.from(recorded);
    changed.writeDoubleLE(0.7, 17);
    const runs = { whole: upload.bytes, changed: [...gzipSync(changed)], broken: [1, 2, 3] };
    const versions = [null, ["whole", "2-landscape"], ["older", "1-landscape"], ["changed", "2-landscape"], ["broken", "2-portrait"], ["gone", "2-landscape"]];
    const shared = { runs, top: versions.map((entry, i) => ({ rank: i + 1, name: `RUN${i + 1}`, score: 900 - i, at: 1, recording: entry && { id: entry[0], version: entry[1] } })) };
    const viewer = await openGame(pathToFileURL(join(out, "index.html")).href);
    await share(viewer.page, shared);
    const own = () => viewer.page.evaluate(() => JSON.stringify({ best: window.starwake.highScore(), kept: { ...localStorage }, explore: window.starwake.explore(), strafe: window.starwake.strafe(), frame: [window.starwake.canvas.width, window.starwake.canvas.height] }));
    const watching = () => viewer.page.evaluate(() => ({ phase: window.starwake.phase(), board: window.starwake.scores().titleBoard, notice: window.starwake.scores().titleNotice, ...window.starwake.watching() }));
    // Presses Enter on the chosen run and waits until it plays or the board says why not.
    const watch = async () => {
        await pressKey(viewer.page, "Enter");
        await viewer.page.waitForFunction(() => window.starwake.scores().titleNotice !== "LOADING...", null, { timeout: 5000, polling: 50 });
        return watching();
    };
    await pressKey(viewer.page, "KeyX");
    const ownBefore = await own();
    await pressKey(viewer.page, "KeyT");
    await viewer.page.waitForTimeout(100);
    const first = await watch();
    if (first.who !== "#2 RUN2" || first.phase !== "playing") throw new Error(`watching the first run that can be: ${JSON.stringify(first)}.`);
    await runFrames(viewer.page, 20);
    const normalSpeed = seconds((await watching()).time);
    for (let i = 0; i < 4; i++) await pressKey(viewer.page, "ArrowRight");
    await runFrames(viewer.page, 20);
    const fast = await watching();
    await pressKey(viewer.page, "KeyP");
    await runFrames(viewer.page, 5);
    await stepGame(viewer.page, 120);
    const paused = await watching();
    if (normalSpeed > 2 || fast.speed !== "8X" || seconds(fast.time) - normalSpeed < 10 || paused.phase !== "paused" || paused.time !== fast.time) {
        throw new Error(`watching: ${normalSpeed} s after 2 s, then ${fast.time} at ${fast.speed}, ${paused.phase} at ${paused.time}.`);
    }
    await pressKey(viewer.page, "KeyP");
    await viewer.page.setViewportSize({ width: 700, height: 800 });
    await viewer.page.waitForTimeout(100);
    const watched = await watchToEnd(viewer.page);
    await viewer.page.setViewportSize({ width: 960, height: 540 });
    await viewer.page.waitForTimeout(100);
    if (watched.phase !== "over" || watched.score !== played.score || !watched.over) throw new Error(`watched run: ${JSON.stringify(watched)}; it was played to ${played.score} points.`);
    await pressKey(viewer.page, "Escape");
    const back = await watching();
    if (back.phase !== "title" || !back.board || back.who) throw new Error(`Escape from the watched run: ${JSON.stringify(back)}.`);

    // Down skips the older version's run to the changed one, then the broken and the missing one.
    await pressKey(viewer.page, "ArrowDown");
    const differing = await watch();
    const stopped = await watchToEnd(viewer.page);
    if (differing.who !== "#4 RUN4" || stopped.phase !== "title" || !stopped.board || stopped.notice !== "REPLAY STOPPED: IT DIFFERS FROM THE RUN") throw new Error(`a changed recording: ${JSON.stringify(differing)}, then ${JSON.stringify(stopped)}.`);
    for (const kind of ["broken", "missing"]) {
        await pressKey(viewer.page, "ArrowDown");
        const refused = await watch();
        if (refused.phase !== "title" || !refused.board || refused.notice !== "THIS RUN CAN'T BE LOADED") throw new Error(`a ${kind} recording: ${JSON.stringify(refused)}.`);
    }
    await pressKey(viewer.page, "Escape");
    const ownAfter = await own();
    const asked = await viewer.page.evaluate(() => window.calls.filter(call => call.path.startsWith("/v1/recordings/")).map(call => call.path.split("/").at(-1)).join());
    const posted = await viewer.page.evaluate(() => window.uploads.length + window.calls.filter(call => call.method === "POST").length);
    if (ownAfter !== ownBefore) throw new Error(`Watching changed the viewer's own things: ${ownBefore} became ${ownAfter}.`);
    if (asked !== "whole,changed,broken,gone" || posted) throw new Error(`watching asked for ${asked} and sent ${posted} requests.`);
    const left = await watching();
    if (left.phase !== "title" || left.board) throw new Error(`Escape on the top 10: ${JSON.stringify(left)}.`);
    if (viewer.errors.length) throw viewer.errors[0];
    if (viewer.network.length) throw new Error(`Real network requests while watching: ${viewer.network.join(", ")}.`);

    // The title plays the best run recorded in its own format, over and over, and leaves nothing behind.
    const title = await openGame(pathToFileURL(join(out, "index.html")).href);
    await share(title.page, { runs: { ...runs, upright: upload.bytes }, top: [["upright", "2-portrait"], ["changed", "2-landscape"], ["whole", "2-landscape"]].map(([id, version], i) => ({ rank: i + 1, name: `RUN${i + 1}`, score: 900 - i, at: 1, recording: { id, version } })) });
    const behind = () => title.page.evaluate(() => ({ phase: window.starwake.phase(), best: window.starwake.highScore(), popups: window.starwake.popupCount(), run: window.starwake.titleRun() }));
    const reloadTitle = async () => {
        for (const key of ["Enter", "Escape", "Escape"]) await pressKey(title.page, key);
        await title.page.waitForTimeout(100);
        await stepGame(title.page, 60);
        await title.page.waitForTimeout(100);
        await stepGame(title.page, 60);
    };
    await title.page.evaluate(() => { Object.defineProperty(navigator, "connection", { value: { saveData: true }, configurable: true }); });
    await reloadTitle();
    const saving = await title.page.evaluate(() => window.calls.filter(call => call.path.startsWith("/v1/recordings/")).length);
    if (saving || (await behind()).run) throw new Error(`The title loaded ${saving} recordings with data saving on.`);
    await title.page.evaluate(() => { Object.defineProperty(navigator, "connection", { value: { saveData: false }, configurable: true }); });
    await stepGame(title.page, 1);
    await title.page.waitForTimeout(100);
    // The changed run stops where it differs, and the next one takes its place once it has loaded.
    const refusing = await title.page.evaluate(limit => {
        const game = window.starwake;
        for (let i = 0; i < 60; i++) game.step(0, 0);
        const { who } = game.titleRun() ?? {};
        for (let i = 0; game.titleRun()?.who === "RUN2" && i < limit; i++) game.step(0, 0);
        return { before: who, after: game.titleRun()?.who };
    }, maxSeconds * 60);
    if (refusing.before !== "RUN2" || refusing.after) throw new Error(`a changed run behind the title: ${JSON.stringify(refusing)}.`);
    await stepGame(title.page, 1);
    await title.page.waitForTimeout(100);
    await stepGame(title.page, 60 * 5);
    const playing = await behind();
    if (playing.run?.who !== "RUN3" || playing.run.steps < 60 || playing.phase !== "title" || playing.popups) throw new Error(`behind the title: ${JSON.stringify(playing)}.`);
    const round = await title.page.evaluate(limit => {
        const game = window.starwake;
        let last = game.titleRun();
        for (let i = 0; i < limit; i++) {
            game.step(0, 0);
            const now = game.titleRun();
            if (!now || now.steps < last.steps) return { last, now };
            last = now;
        }
        return { last, now: null };
    }, maxSeconds * 60);
    if (round.last.differsAt !== null || round.last.checksums < Math.floor(played.seconds) || round.now?.who !== "RUN3") throw new Error(`the title's run to its end and round again: ${JSON.stringify(round)}.`);
    // Reduced motion brings the title flight back.
    await title.page.emulateMedia({ reducedMotion: "reduce" });
    await stepGame(title.page, 1);
    if ((await behind()).run) throw new Error("A run plays behind the title with reduced motion.");
    await title.page.emulateMedia({ reducedMotion: "no-preference" });
    await stepGame(title.page, 60 * 40);
    const middle = await behind();
    await startRun(title.page);
    const begun = await behind();
    if (!middle.run || begun.phase !== "playing" || begun.run || middle.best) throw new Error(`a run started over the title's: ${JSON.stringify(middle)}, then ${JSON.stringify(begun)}.`);
    // Its recording replays exactly where nothing ever played behind the title.
    await playToGameOver(title.page);
    const over = await title.page.evaluate(() => [...window.starwake.recording()]);
    const clean = await openGame(pathToFileURL(root + "dist/index.html").href);
    const exact = await clean.page.evaluate(bytes => window.starwake.replay(new Uint8Array(bytes)), over);
    if (exact.differsAt !== null || exact.checksums < 10) throw new Error(`A run started over the title's replays differently: ${JSON.stringify(exact)}.`);
    if (title.errors.length) throw title.errors[0];

    // Touch: a tap on a run plays it.
    await touched.page.setViewportSize({ width: 844, height: 390 });
    await share(touched.page, { ...shared, top: shared.top.slice(0, 3) });
    await touched.page.waitForTimeout(100);
    await touched.page.evaluate(() => window.nextFrame?.(performance.now()));
    await tap(".top-10");
    await touched.page.waitForTimeout(100);
    await touched.page.evaluate(() => window.nextFrame?.(performance.now()));
    const tapped = await tapRun(touched.page);
    if (tapped !== "#2 RUN2") throw new Error(`Taps down the touch top 10 played ${tapped}.`);
    await touched.page.evaluate(() => window.nextFrame?.(performance.now()));
    await tap(".speed");
    await tap(".pause-replay");
    const touchWatch = await touched.page.evaluate(() => ({ phase: window.starwake.phase(), ...window.starwake.watching() }));
    await tap(".back");
    const touchBack = await touched.page.evaluate(() => ({ phase: window.starwake.phase(), board: window.starwake.scores().titleBoard, watching: window.starwake.watching() }));
    if (touchWatch.phase !== "paused" || touchWatch.speed !== "2X" || touchBack.phase !== "title" || !touchBack.board || touchBack.watching) throw new Error(`watching on touch: ${JSON.stringify(touchWatch)}, then ${JSON.stringify(touchBack)}.`);
    if (touched.errors.length) throw touched.errors[0];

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

    console.log(`scores: ok, the title loaded the board without a player id, showed its top 10 in turn and Enter there started the run, it loaded again after the run and an empty board or a dead service kept the title lines; a player's run got its token and played to game over in ${played.seconds.toFixed(0)} s (${played.score} points, ${played.kills} kills), sent with its whole seconds, sent again and refused for a bad name; the board asked with the player id; a name picked on the keyboard went out after a refused one, Escape skipped, a late board changed nothing and a failed send was tried twice; typed names of 9 characters and of one went out without their keys' usual jobs; Escape while sending left for the title; touch Play on the title's top 10 started a run, touch picked and sent a name, the phone's keyboard field took one in landscape and portrait, and Title while sending left; the run's recording followed its score once (${upload.bytes.length} bytes for ${recorded.length}) and played to the same game over on another device, paused, sped up and resized, with the viewer's own things unchanged; an older run was passed over, a changed one stopped, a broken and a missing one never started, and touch played one with a tap; the title played the best run of its format round and round, and a run started over it replayed exactly; a late token after quitting ignored; explore and hook runs asked nothing; ${Object.keys(dropped).join(", ")} dropped the token; a dead service changed nothing; the normal build made no request`);
} finally {
    await browser.close();
    await rm(out, { recursive: true, force: true });
}

// Opens a build from a file with networking off and its frame loop frozen, fetch answered inside
// the page: tokens token-1, token-2…, a one-entry board (empty with `window.emptyBoard`), "XXX"
// refused as a name (and kept as the last one sent). `window.hold` keeps answers back until `window.release()`, and
// `window.holdScores` only the scores sent; `window.dead` makes every request fail and
// `window.failScores` every score sent. Recordings sent land in `window.uploads`, not among the calls;
// `window.shared` (see `share`) is another board, with the recordings to load from it.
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
        window.uploads = [];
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
            if (path.startsWith("/v1/recordings?")) {
                window.uploads.push({ path, headers: init.headers, bytes: [...init.body] });
                return json(201, {});
            }
            window.calls.push({ path, method: init.method ?? "GET", headers: init.headers ?? {}, body: init.body ? JSON.parse(init.body) : null });
            if (window.hold || (window.holdScores && path === "/v1/scores")) await new Promise(resolve => held.push(resolve));
            if (window.dead || (window.failScores && path === "/v1/scores")) throw new TypeError("Failed to fetch");
            const body = init.body ? JSON.parse(init.body) : null;
            if (path === "/v1/runs") return json(201, { token: `token-${++tokens}` });
            if (path === "/v1/scores") {
                if (body.name === "XXX") return json(422, { error: "bad_name" });
                return json(201, { you: { rank: 1, name: body.name, score: body.score, at: 1 } });
            }
            if (path.startsWith("/v1/boards/starwake")) return json(200, { game: "starwake", season: 1, top: window.shared?.top ?? (window.emptyBoard ? [] : [{ rank: 1, name: "ABC", score: 100, at: 1 }]), you: null });
            const run = window.shared?.runs[path.split("/v1/recordings/")[1]];
            if (run) return new Response(new Uint8Array(run));
            return json(404, { error: "not_found" });
        };
    }, scoresUrl);
    // The intro would take the first key or tap.
    await page.goto(url + (url.includes("?") ? "&" : "?") + "intro=0");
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

// Puts another board and its recordings up for the page's next requests.
async function share(page, shared) {
    await page.evaluate(shared => { window.shared = shared; }, shared);
}

// Runs frames 0.1 s apart, as the browser's clock would, so the watched run's speed counts.
async function runFrames(page, count) {
    await page.evaluate(count => {
        window.frameTime = Math.max(window.frameTime ?? 0, performance.now());
        for (let i = 0; i < count; i++) window.nextFrame?.(window.frameTime += 100);
    }, count);
}

// Steps a watched run until it is over or stopped.
async function watchToEnd(page) {
    return page.evaluate(limit => {
        const game = window.starwake;
        for (let i = 0; game.phase() === "playing" && i < limit; i++) game.step(0, 0);
        return { phase: game.phase(), score: game.score(), board: game.scores().titleBoard, notice: game.scores().titleNotice, ...game.watching() };
    }, maxSeconds * 60);
}

// The seconds in "1:05 / 2:10" before the slash.
function seconds(time) {
    const [minutes, rest] = time.split(" / ")[0].split(":").map(Number);
    return minutes * 60 + rest;
}

// Taps down the open top 10's left column until a run plays; returns whose.
async function tapRun(page) {
    const box = await page.evaluate(() => { const { x, y, width, height } = document.querySelector(".stage").getBoundingClientRect(); return { x, y, width, height }; });
    for (let at = 0.1; at < 0.8; at += 0.03) {
        await page.touchscreen.tap(box.x + box.width / 4, box.y + box.height * at);
        await page.waitForTimeout(100);
        const who = await page.evaluate(() => window.starwake.watching()?.who);
        if (who) return who;
    }
    return "none";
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
