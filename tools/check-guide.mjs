import { readFileSync } from "node:fs";

import { gamePage, openGame, useTouch } from "./baseline/browser.mjs";

// Opens the field guide from the title on the built game and steps through every entry, one fixed
// 60 Hz step at a time: each entry's habitat tile must lie in its zone, its subject must show in
// the view (as its own module counts it) while it plays, the HUD must frame it (the stat line in
// the top bar, the narration typed in the bottom one), and nothing may fire, score or touch the
// high score. Every frame drawn must keep to the flight check's draw-call and triangle budgets.
// Geometries are held differently: the bosses' and the ship's stay on the GPU once drawn, as in
// play, so a second lap through the entries must not add any. Leaving must land on the title with
// no enemy, orb or rocket left. Fails on page errors too.

// The budgets the flight check holds play to, read from its source so the two never drift apart.
const flight = readFileSync(new URL("./check-flight.mjs", import.meta.url), "utf8");
const budgetSource = /const budgets = (\{[^}]+\});/.exec(flight)?.[1];
if (!budgetSource) throw new Error("Couldn't read the budgets from tools/check-flight.mjs.");
const budgets = JSON.parse(budgetSource.replaceAll("_", "").replaceAll(/(\w+):/g, "\"$1\":"));
// Seconds each entry plays after its fade in, a frame drawn this many steps apart.
const seconds = 7;
const drawEvery = 20;

const { browser, page, errors } = await openGame();
async function checkGuide(portrait) {
    const result = await page.evaluate(({ seconds, drawEvery, portrait }) => {
        const game = window.starwake;
        const hud = document.querySelector("canvas.hud").getContext("2d");
        // Lit HUD pixels in a band of rows.
        const lit = (top, rows) => {
            const data = hud.getImageData(0, top, hud.canvas.width, rows).data;
            let count = 0;
            for (let i = 3; i < data.length; i += 4) if (data[i] > 0 && (data[i - 3] > 64 || data[i - 2] > 64 || data[i - 1] > 64)) count++;
            return count;
        };
        const best = game.highScore();
        game.openGuide();
        game.draw();
        const opened = game.phase();
        const { width, height } = hud.canvas;
        if (portrait && (width !== 360 || height !== 642)) throw new Error("Guide did not fill the portrait frame.");
        const menuTop = portrait ? Math.floor(document.querySelector(".menu").getBoundingClientRect().top * width / innerWidth) : height;
        const { count } = game.guide();
        const entries = [];
        const peak = { calls: { value: 0, entry: "" }, triangles: { value: 0, entry: "" } };
        for (let i = 0; i < count; i++) {
            if (i > 0) game.browseGuide(1);
            // Through the fade to black and back.
            for (let s = 0; s < 60; s++) game.step(0, 0);
            const entry = { ...game.guide(), zoneAt: "", shown: 0, orbs: 0, top: 0, bottom: 0 };
            entry.zoneAt = game.zoneAt(entry.tile.x, entry.tile.y);
            for (let s = 0; s < seconds * 60; s++) {
                game.step(0, 0);
                entry.shown = Math.max(entry.shown, game.guide().inView);
                entry.orbs = Math.max(entry.orbs, game.enemyShotCount());
                if (s % drawEvery !== 0) continue;
                game.draw();
                const stats = game.frameStats();
                for (const name of Object.keys(peak)) {
                    if (stats[name] > peak[name].value) peak[name] = { value: stats[name], entry: entry.subject };
                }
                // Count caption ink above the buttons, excluding the title over the picture.
                entry.top = Math.max(entry.top, lit(0, portrait ? 70 : 44));
                const captionRows = portrait ? 96 : 44;
                entry.bottom = Math.max(entry.bottom, lit(menuTop - captionRows, captionRows));
                if (portrait && lit(menuTop, height - menuTop)) throw new Error(entry.subject + " draws under the guide buttons.");
            }
            entries.push(entry);
        }
        const geometries = game.frameStats().geometries;
        for (let i = 0; i < count; i++) {
            game.browseGuide(1);
            for (let s = 0; s < 120; s++) game.step(0, 0);
            game.draw();
        }
        const again = game.frameStats().geometries;
        game.closeGuide();
        game.step(0, 0);
        game.draw();
        return { opened, entries, peak, geometries, again, phase: game.phase(), enemies: game.enemyCount(), orbs: game.enemyShotCount(), rockets: game.rocketCount(), score: game.score(), best, highScore: game.highScore() };
    }, { seconds, drawEvery: portrait ? 60 : drawEvery, portrait });
    if (errors.length) throw errors[0];
    if (result.opened !== "guide") throw new Error(`Opening the guide from the title left the game on "${result.opened}".`);
    result.entries.forEach((entry, i) => {
        const name = `guide entry ${i} (${entry.subject})`;
        if (entry.index !== i) throw new Error(`${name}: browsing landed on entry ${entry.index}.`);
        if (entry.zoneAt !== entry.zone) throw new Error(`${name}: its habitat tile lies in ${entry.zoneAt}, not ${entry.zone}.`);
        if (entry.shown < 1) throw new Error(`${name}: its subject never showed in the view.`);
        if (entry.orbs > 0) throw new Error(`${name}: ${entry.orbs} enemy orbs flew; nothing fires in the guide.`);
        if (entry.top < 100) throw new Error(`${name}: the top bar looks empty (${entry.top} lit pixels).`);
        if (entry.bottom < 100) throw new Error(`${name}: no narration in the bottom bar (${entry.bottom} lit pixels).`);
    });
    if (result.again > result.geometries) throw new Error(`A second lap through the guide added geometries: ${result.geometries} after the first, ${result.again} after the second.`);
    for (const [name, budget] of Object.entries(budgets)) {
        if (name === "geometries") continue;
        if (result.peak[name].value > budget) throw new Error(`The ${result.peak[name].entry} entry drew ${result.peak[name].value} ${name}, budget ${budget}.`);
    }
    if (result.phase !== "title") throw new Error(`Leaving the guide landed on "${result.phase}", expected the title.`);
    if (result.enemies || result.orbs || result.rockets) throw new Error(`The guide left ${result.enemies} enemies, ${result.orbs} orbs and ${result.rockets} rockets behind.`);
    if (result.score !== 0 || result.highScore !== result.best) throw new Error(`The guide scored ${result.score} and moved the high score from ${result.best} to ${result.highScore}.`);
    console.log(
        `guide (${portrait ? "portrait" : "landscape"}): ok, ${result.entries.length} entries each in its zone with its subject in view (${result.entries.map(entry => `${entry.subject} ${entry.shown}`).join(", ")}), ` +
        `nothing fired or scored, peak ${result.peak.calls.value} draw calls (${result.peak.calls.entry}), ${result.peak.triangles.value} triangles, ${result.again} geometries after two laps, back to the title clean, no page errors`,
    );
}

try {
    await checkGuide(false);
    await page.setViewportSize({ width: 375, height: 667 });
    await useTouch(page);
    await page.goto(gamePage);
    await checkGuide(true);
} finally {
    await browser.close();
}
