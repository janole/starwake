import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { deflateRawSync } from "node:zlib";
import { firefox, webkit } from "playwright";

import { gamePage, openGame, useTouch } from "./baseline/browser.mjs";

// Two checks of recorded runs on the built game. The first replays the run kept beside this file in
// Chromium, Firefox and WebKit: every checksum must match, so the browsers compute alike and the
// simulation plays as it did when the run was recorded. After a change that makes runs play on
// differently, raise `simulationVersion` in src/recording.ts and start the "Record replay"
// workflow on the branch. It runs this with --update, which keeps a new run: the longest of a few in
// portrait, each by a bot with a little other habits.
//
// The second records a whole run to game over and replays it in the same browser: every
// checksum of the simulation's state must match. Before the recorded run the title flies, the field
// guide shows, and another run is cut short, so nothing left over from them may matter. A simple
// bot steers with fractional axes, as a touch stick does, fires, launches rockets and dodges. During
// the run the frame changes shape: in landscape the window is resized mid-flight, on a touch phone
// in portrait it turns twice, which pauses the run and moves the view. The strafe lock switches too.
// The replay runs with the player's settings changed (explore mode, no auto-scroll, the strafe lock
// the other way, the `?aim=track` trial on) and must leave them, the frame and the high score alone, ending on a clean title.
// A recording with one value changed must be caught, and one from another version refused.
// A run lost under the trial's rules, before all that, must leave no recording and no high score.
// Prints how large the recordings are. Fails on page errors too.

// Longest run, in simulated seconds; the bot loses its last ship well before.
const limit = 15 * 60;
// Seconds into the run at which its frame changes.
const turnsAt = [20, 40];
const keptRun = fileURLToPath(new URL("replay-run.bin", import.meta.url));
// How near the bot lets orbs and enemies come, how gently it steers away from them, and how far below the view's centre it flies, in pixels.
const usualBot = { reach: 100, ease: 25, below: 110 };
const updating = process.argv.includes("--update");

const { browser, page, errors } = await openGame();

// Flies a bot until it has run `seconds` of simulation or the run is over, drawing every five seconds.
const fly = (seconds, bot = usualBot) => page.evaluate(([seconds, bot]) => {
    const game = window.starwake;
    const onScreen = ({ x, y }) => ({ x: (x - y - game.ship.x + game.ship.y) * 16, y: (x + y - game.ship.x - game.ship.y) * 8 });
    let steer = [0, 0];
    for (let step = 0; step < seconds * 60 && game.phase() === "playing"; step++) {
        if (step % 6 === 0) {
            const { enemies, enemyShots } = game.scene();
            const foes = [...enemies.drones, ...enemies.gunships].map(onScreen);
            const prey = foes.filter(foe => foe.y < 0).sort((a, b) => Math.abs(a.x) - Math.abs(b.x))[0];
            // Lines up with the prey from low in the view, and keeps away from orbs and enemies.
            const centre = onScreen({ x: game.view.scrollX, y: game.view.scrollY });
            let [dx, dy] = [prey ? prey.x / 60 : centre.x / 100, (centre.y + bot.below) / 60];
            for (const threat of [...enemyShots.map(onScreen), ...foes]) {
                const distance = Math.hypot(threat.x, threat.y);
                if (distance > bot.reach || distance === 0) continue;
                dx -= threat.x / distance * (bot.reach - distance) / bot.ease;
                dy -= threat.y / distance * (bot.reach - distance) / bot.ease;
            }
            const reach = Math.max(1, Math.hypot(dx, dy));
            steer = [dx / reach, dy / reach];
            game.setFiring(step % 240 < 200);
            if (step % 300 === 0) game.fireRockets();
        }
        game.step(...steer);
        if (step % 300 === 0) game.draw();
    }
    game.setFiring(false);
    return game.phase();
}, [seconds, bot]);

// Leaves whatever is on for the title, by putting back the title's scene.
const toTitle = () => page.evaluate(() => { window.starwake.loadScene(window.titleScene); });

async function turnPhone(width, height) {
    await page.setViewportSize({ width, height });
    await page.waitForFunction(() => window.starwake.phase() === "paused", null, { polling: 20, timeout: 5000 });
    // Steps of a paused run must leave no trace.
    await page.evaluate(() => { for (let i = 0; i < 30; i++) window.starwake.step(1, 0); window.starwake.draw(); });
    // The menu drops a press for 400 ms after it changes.
    await page.waitForTimeout(450);
    await page.getByRole("button", { name: "Resume", exact: true }).click();
}

async function changeFrame(portrait, turn) {
    if (portrait) return turnPhone(...turn === 0 ? [667, 375] : [375, 667]);
    const rows = await page.evaluate(() => window.starwake.canvas.height);
    await page.setViewportSize({ width: 960, height: turn === 0 ? 600 : 540 });
    await page.waitForFunction(rows => window.starwake.canvas.height !== rows, rows, { polling: 20, timeout: 5000 });
}

// Flies a whole run, its frame changing on the way, and returns it.
async function flyRun(portrait, bot) {
    const name = portrait ? "portrait" : "landscape";
    // Only a run along the stages is recorded.
    await page.evaluate(() => { window.starwake.autoScroll(true); window.starwake.startRun(); });
    let flown = 0;
    for (const [turn, at] of turnsAt.entries()) {
        if (await fly(at - flown, bot) !== "playing") throw new Error(`${name}: the run was over before its frame changed.`);
        flown = at;
        await page.evaluate(() => { window.starwake.strafe(!window.starwake.strafe()); });
        await changeFrame(portrait, turn);
    }
    if (await fly(limit, bot) !== "over") throw new Error(`${name}: the bot's run didn't end within ${limit} s.`);
    const run = await page.evaluate(() => {
        const game = window.starwake;
        const recording = game.recording();
        return { bytes: recording ? [...recording] : null, seconds: game.scores().seconds, score: game.score(), stage: game.stage().level };
    });
    if (!run.bytes) throw new Error(`${name}: the finished run has no recording.`);
    await toTitle();
    return run;
}

// Loses a run flown by the rules of the `?aim=track` trial on a page with no high score yet.
async function checkTrial() {
    await page.evaluate(() => {
        const game = window.starwake;
        window.titleScene = game.scene();
        game.autoScroll(true);
        game.aimTrack(true);
        game.startRun();
    });
    const phase = await fly(limit);
    const { score, best, recorded } = await page.evaluate(() => {
        const game = window.starwake;
        game.aimTrack(false);
        return { score: game.score(), best: game.highScore(), recorded: game.recording() !== null };
    });
    if (phase !== "over" || score === 0) throw new Error(`trial: the bot's run was ${phase} with ${score} points, want it lost with some.`);
    if (recorded || best > 0) throw new Error(`trial: the run left ${recorded ? "a recording" : `a high score of ${best}`}.`);
    await toTitle();
}

async function checkReplay(portrait) {
    const name = portrait ? "portrait" : "landscape";
    // Other things first: the title's tour, two guide entries and a run cut short.
    await page.evaluate(() => {
        const game = window.starwake;
        window.titleScene = game.scene();
        game.autoScroll(true);
        for (let i = 0; i < 400; i++) game.step(0, 0);
        game.openGuide();
        for (let entry = 0; entry < 2; entry++) {
            for (let i = 0; i < 300; i++) game.step(0, 0);
            game.browseGuide(1);
        }
        game.closeGuide();
        for (let i = 0; i < 77; i++) game.step(0, 0);
        game.startRun();
    });
    await fly(35);
    if (await page.evaluate(() => window.starwake.recording())) throw new Error(`${name}: a run that isn't over left a recording.`);
    await toTitle();

    const run = await flyRun(portrait);

    const result = await page.evaluate(bytes => {
        const game = window.starwake;
        game.explore(true);
        game.autoScroll(false);
        game.aimTrack(true);
        const own = () => JSON.stringify({ best: game.highScore(), kept: { ...localStorage }, explore: game.explore(), autoScroll: game.autoScroll(), strafe: game.strafe(), aimTrack: game.aimTrack(), size: [game.canvas.width, game.canvas.height] });
        const before = own();
        const recording = new Uint8Array(bytes);
        const started = performance.now();
        const played = game.replay(recording);
        const took = performance.now() - started;
        // Straight after a run that ended in game over.
        const atOnce = game.replay(recording);
        const after = own();
        const left = { phase: game.phase(), enemies: game.enemyCount(), orbs: game.enemyShotCount(), shots: game.shotCount(), popups: game.popupCount(), explosions: game.explosionCount() };
        // After the header (2 bytes) and the first frame (14) comes how fast the nose turns while firing.
        const changed = recording.slice();
        new DataView(changed.buffer).setFloat64(17, 0.7, true);
        const caught = game.replay(changed).differsAt;
        const older = recording.slice();
        older[1]++;
        let refused = false;
        try { game.replay(older); } catch { refused = game.phase() === "title"; }
        // Once more after all that, from a title that flew on.
        for (let i = 0; i < 100; i++) game.step(0, 0);
        const again = game.replay(recording);
        game.explore(false);
        game.aimTrack(false);
        game.draw();
        return { before, after, left, played, atOnce, again, took, caught, refused };
    }, run.bytes);
    for (const played of [result.played, result.atOnce, result.again]) {
        if (played.differsAt !== null) throw new Error(`${name}: the replay differs from the run by step ${played.differsAt}.`);
        if (played.checksums < Math.floor(run.seconds)) throw new Error(`${name}: only ${played.checksums} checksums for ${run.seconds} s.`);
    }
    if (result.before !== result.after) throw new Error(`${name}: the replay changed the player's own things: ${result.before} became ${result.after}.`);
    if (result.left.phase !== "title" || Object.values(result.left).some(value => typeof value === "number" && value > 0)) throw new Error(`${name}: the replay left something behind: ${JSON.stringify(result.left)}.`);
    if (result.caught === null) throw new Error(`${name}: a changed recording passed.`);
    if (!result.refused) throw new Error(`${name}: a recording from another version was played.`);
    if (errors.length) throw errors[0];

    const minutes = run.seconds / 60;
    const packed = deflateRawSync(Uint8Array.from(run.bytes)).length;
    console.log(
        `replay (${name}): ok, a run of ${run.seconds.toFixed(0)} s to stage ${run.stage} with ${run.score} points replayed three times with all ${result.played.checksums} checksums equal ` +
        `(${(result.took / 1000).toFixed(1)} s), a changed one caught at step ${result.caught}; ` +
        `${run.bytes.length} bytes, ${packed} compressed (${Math.round(run.bytes.length / minutes)} and ${Math.round(packed / minutes)} a minute)`,
    );
}

async function keepNewRun() {
    let best = null;
    for (const reach of [70, 100, 130]) for (const ease of [6, 12, 25]) for (const below of [0, 60, 110]) {
        const run = await flyRun(true, { reach, ease, below });
        if (!best || run.seconds > best.seconds) best = run;
    }
    writeFileSync(keptRun, Uint8Array.from(best.bytes));
    console.log(`replay: kept a new run of ${best.seconds.toFixed(0)} s to stage ${best.stage}, ${best.bytes.length} bytes`);
}

// Replays the kept run in a page; null if it is from another simulation version.
const replayKept = page => page.evaluate(bytes => {
    try { return window.starwake.replay(new Uint8Array(bytes)); } catch { return null; }
}, [...readFileSync(keptRun)]);

async function checkEverywhere() {
    const kept = await replayKept(page);
    if (!kept && updating) return;
    if (!kept) throw new Error("The kept run is from another simulation version: record a new one with the \"Record replay\" workflow on GitHub.");
    if (kept.differsAt !== null) throw new Error(`The kept run plays on differently by step ${kept.differsAt}, so the simulation has changed: raise simulationVersion in src/recording.ts, then record a new run with the "Record replay" workflow on GitHub.`);
    for (const kind of [firefox, webkit]) {
        const other = await openGame(undefined, kind);
        try {
            const played = await replayKept(other.page);
            if (played?.differsAt !== null) throw new Error(`${kind.name()}: the kept run differs from Chromium's by step ${played?.differsAt}. Does the simulation use a function browsers round differently (see src/exact.ts)?`);
            if (other.errors.length) throw other.errors[0];
        } finally {
            await other.browser.close();
        }
    }
    console.log(`replay (everywhere): ok, the kept run of ${(kept.steps / 60).toFixed(0)} s replayed in Chromium, Firefox and WebKit with all ${kept.checksums} checksums equal`);
}

try {
    // An update takes a raised version, or a kept run that still replays.
    await checkEverywhere();
    await checkTrial();
    await checkReplay(false);
    await page.setViewportSize({ width: 375, height: 667 });
    await useTouch(page);
    await page.goto(gamePage);
    await checkReplay(true);
    if (updating) await keepNewRun();
} finally {
    await browser.close();
}
