import { openGame } from "./baseline/browser.mjs";

// Plays two short fights headlessly on the built game, one fixed 60 Hz step at a time, from the
// game's fixed seeds. First the ship hovers still, unarmed and not invulnerable, among drones: it
// must take hits and die at least once (and respawn). Then, on a fresh page at full shield, it fires
// the whole time: drones must go down. Fails on page errors, a NaN ship or camera, more enemy orbs
// than their cap, kills without score popups, or either fight not going that way. Draws one frame a second so drawing code runs too.

const seconds = 20;
const drawEvery = 60;
const enemyShotCap = 128;
// Drones start in a ring round the ship, this many tiles out, and the spawner sends more.
const ring = { count: 6, radius: 7 };

const { browser, page, errors } = await openGame();

// Runs one fight and returns what happened.
const fight = firing => page.evaluate(({ firing, seconds, drawEvery, ring }) => {
    const game = window.starwake;
    game.setClock({ play: 0 });
    game.setShip({ x: 0, y: 0, angle: -Math.PI / 2, bank: 0 });
    game.setInvulnerable(false);
    game.setFiring(firing);
    game.setSpawning(true);
    for (let i = 0; i < ring.count; i++) {
        const a = (i / ring.count) * Math.PI * 2;
        game.spawnEnemy("drone", { x: Math.cos(a) * ring.radius, y: Math.sin(a) * ring.radius, angle: a + Math.PI });
    }
    const sync = document.createElement("canvas").getContext("2d");
    const result = { lowestShield: game.shield(), peakEnemyShots: 0, peakPopups: 0, bad: null };
    for (let step = 0; step < seconds * 60 && !result.bad; step++) {
        game.step(0, 0);
        const { ship, camera } = game;
        const values = [ship.x, ship.y, ship.angle, camera.x, camera.y];
        if (!values.every(Number.isFinite)) result.bad = { step, values };
        result.lowestShield = Math.min(result.lowestShield, game.shield());
        result.peakEnemyShots = Math.max(result.peakEnemyShots, game.enemyShotCount());
        result.peakPopups = Math.max(result.peakPopups, game.popupCount());
        if (step % drawEvery !== 0) continue;
        game.draw();
        sync.drawImage(game.canvas, 0, 0, 1, 1);
        sync.getImageData(0, 0, 1, 1);
    }
    return { ...result, deaths: game.deaths(), shield: game.shield(), state: game.runState(), kills: game.kills(), score: game.score() };
}, { firing, seconds, drawEvery, ring });

try {
    const unarmed = await fight(false);
    await page.reload();
    await page.waitForFunction(() => typeof window.starwake?.step === "function");
    const armed = await fight(true);
    if (errors.length) throw errors[0];
    for (const [name, run] of [["unarmed", unarmed], ["armed", armed]]) {
        if (run.bad) throw new Error(`${name}: non-finite ship or camera state at step ${run.bad.step}: ${run.bad.values.join(", ")}`);
        if (run.peakEnemyShots > enemyShotCap) throw new Error(`${name}: ${run.peakEnemyShots} enemy orbs in flight, cap ${enemyShotCap}.`);
    }
    if (unarmed.peakEnemyShots === 0) throw new Error("unarmed: no drone ever fired.");
    if (unarmed.lowestShield >= 3) throw new Error("unarmed: the ship never took a hit.");
    if (unarmed.deaths === 0) throw new Error("unarmed: the ship never died.");
    if (armed.kills === 0) throw new Error("armed: no drone was shot down.");
    if (armed.peakPopups === 0) throw new Error("armed: no kill showed a score popup.");
    console.log(`combat: ok, unarmed ${seconds} s: ${unarmed.deaths} deaths, ≤${unarmed.peakEnemyShots} enemy orbs, ${unarmed.kills} rammed; ` +
        `armed ${seconds} s: ${armed.kills} kills for ${armed.score} points (≤${armed.peakPopups} popups), ${armed.deaths} deaths, shield ${armed.shield} (${armed.state}); no page errors`);
} finally {
    await browser.close();
}
