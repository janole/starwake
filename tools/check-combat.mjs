import { gamePage, openGame, useTouch } from "./baseline/browser.mjs";

// Plays two short fights headlessly on the built game, one fixed 60 Hz step at a time, from the
// game's fixed seeds. First the ship hovers still, unarmed and not invulnerable, among drones: it
// must take hits and die at least once (and respawn), and left longer, lose its 3 lives and reach
// game over with its score as the high score. Then, on a fresh page at full shield, it fires
// the whole time: drones must go down. Fails on page errors, a NaN ship or camera, more enemy orbs
// than their cap, kills without score popups, or either fight not going that way. Draws one frame a second so drawing code runs too.
// Audio is on: a key press (a real gesture) starts the sound engine before each fight, which must
// then be running, play effects and never sound more voices than its cap. The soundtrack starts
// with it: on the title only its ambient stem plays and its clock must advance, and in each fight
// the drive and combat stems must come in as the threat level rises.
// Then the roster: with the spawner off and the ship invulnerable, a gunship (the ship turns to
// face it), a rooftop turret the world placed on a colony roof and a venom bug the world placed in
// the woods (for each, the ship below it on screen, firing up the screen) must each go down; the
// turret and the bug must have fired first.
// Then rockets: a pair launched up the screen must turn round and kill a drone sitting below the
// ship, each press must take 2 from the rack of 6, and a press on the empty rack must launch nothing.
// Then crates: each gunship shot down must leave one, flying through it must add 3 (6, 9, 12), one
// met with the rack full must stay, and that one, left alone, must be gone within 8 s.
// Then a run in explore mode with the spawner on, firing, must see no enemy and no orb, never
// lose shield, keep the threat at 0 and leave the high score alone.
// Last, stage 1 under auto-scroll, the ship invulnerable and firing, turning its nose to the
// nearest air enemy as a player would. Its first 30 s are the gentle opening: every drone must
// enter above the top edge of the view, and no enemy orb may fly before the diving pair at 25 s. Then it must reach STAGE CLEAR within its length plus 30 s,
// with the boss fight driving the music, pay its bonus and loop into stage 2, whose opening is
// harder: its drones must fire in those same first 25 s. Before the boss pair enters, its warning
// must fill the boss bar with no boss gunship about yet; in the fight the bar must name the pair
// and run down. Then stage 4's hold: the cinder keep rolls in, its turrets and mortar fire; the
// ship, under each turret in turn and then the reactor, must never hurt the reactor while a turret
// stands, and clear the stage within the budgets, leaving the wreck through the rest.
// Back in stage 1's hold, the ship holding fire and wandering, the boss pair must never stay wholly
// off screen for more than 3 s at a time.
// Then stage 3's hold: the iron serpent swings in and its turrets fire, never two orbs within 21
// steps; the ship, under its tail, must hurt only the last piece of the chain, shoot pieces off
// until the head is alone and dives, and clear the stage, the fight within the draw-call and
// triangle budgets.
// Last, stage 2's hold: the carrier comes in, launches drones and fires; the ship, under its first
// bay still standing and then its core, must hurt one bay while the other is whole, never hurt the
// core while a bay stands, and clear the stage. Then stage 5's hold: the hive whale swims in, turns
// at the edges and fires; the ship, under an open pod or its spread heart, must never hurt a shut
// pod, never get its heart below half while a pod lives, and clear the stage.

const seconds = 20;
const drawEvery = 60;
const enemyShotCap = 128;
// Drones start in a ring round the ship, this many tiles out, and the spawner sends more.
const ring = { count: 6, radius: 7 };
const voiceCap = 24;
// Stage 1's nominal length in seconds; the clear must come within this plus 30 s.
const stageSeconds = 150;
// Stage 1's opening, in seconds: drones only from the top, on paths that hold their fire.
const openingSeconds = 30;
const quietSeconds = 25;
// The least screen gap, in game pixels, two drones may come to in a fight.
const droneGap = 14;
// The longest a boss gunship may stay wholly off screen (its centre this many game pixels out) in a fight.
const offscreenSeconds = 3;
const offscreenHidden = 12;
// The serpent's turrets fire one at a time, at least this many steps apart.
const serpentFireGap = 21;
// A boss fight's frames stay within flight:check's per-frame budgets.
const fightBudget = { calls: 900, triangles: 400_000 };

const { browser, page, errors } = await openGame();
// The fights aim by setting the nose; the strafe lock keeps it there while firing.
await page.evaluate(() => window.starwake.strafe(true));

// Starts the audio with a key press nothing is bound to, as a player's first key would.
async function startAudio() {
    await page.keyboard.press("ShiftLeft");
    await page.waitForFunction(() => window.starwake.audioState().state === "running", null, { timeout: 5000 });
    // The harness froze the frame loop, so it draws the frame that starts the soundtrack.
    const { stems } = await page.evaluate(() => { window.starwake.draw(); return window.starwake.musicState(); });
    if (stems.ambient !== 1 || stems.drive !== 0 || stems.combat !== 0) throw new Error(`title: music stems ${JSON.stringify(stems)}, expected ambient only.`);
    // The music clock runs on the audio clock, in real time: half a bar must go by.
    // (Polled on a timer: the default polls on the frozen frame loop.)
    await page.waitForFunction(() => window.starwake.musicState().step >= 8, null, { timeout: 5000, polling: 100 });
}

// Runs one fight and returns what happened.
const fight = firing => page.evaluate(({ firing, seconds, drawEvery, ring }) => {
    const game = window.starwake;
    game.setClock({ play: 0 });
    game.startRun();
    game.setShip({ x: 0, y: 0, angle: -Math.PI / 2, bank: 0 });
    game.setInvulnerable(false);
    game.setFiring(firing);
    game.setSpawning(true);
    for (let i = 0; i < ring.count; i++) {
        const a = (i / ring.count) * Math.PI * 2;
        game.spawnEnemy("drone", { x: Math.cos(a) * ring.radius, y: Math.sin(a) * ring.radius, angle: a + Math.PI });
    }
    const sync = document.createElement("canvas").getContext("2d");
    const result = { lowestShield: game.shield(), peakEnemyShots: 0, peakPopups: 0, peakVoices: 0, peakThreat: 0, peakDrive: 0, peakCombat: 0, bad: null };
    for (let step = 0; step < seconds * 60 && !result.bad; step++) {
        game.step(0, 0);
        const { ship, camera } = game;
        const values = [ship.x, ship.y, ship.angle, camera.x, camera.y];
        if (!values.every(Number.isFinite)) result.bad = { step, values };
        result.lowestShield = Math.min(result.lowestShield, game.shield());
        result.peakEnemyShots = Math.max(result.peakEnemyShots, game.enemyShotCount());
        result.peakPopups = Math.max(result.peakPopups, game.popupCount());
        result.peakVoices = Math.max(result.peakVoices, game.audioState().voices);
        const { stems } = game.musicState();
        result.peakThreat = Math.max(result.peakThreat, game.threat());
        result.peakDrive = Math.max(result.peakDrive, stems.drive);
        result.peakCombat = Math.max(result.peakCombat, stems.combat);
        if (step % drawEvery !== 0) continue;
        game.draw();
        sync.drawImage(game.canvas, 0, 0, 1, 1);
        sync.getImageData(0, 0, 1, 1);
    }
    return { ...result, audio: game.audioState().state, lives: game.lives(), phase: game.phase(), deaths: game.deaths(), shield: game.shield(), state: game.runState(), kills: game.kills(), score: game.score() };
}, { firing, seconds, drawEvery, ring });

try {
    await startAudio();
    const unarmed = await fight(false);
    // Left hovering, the ship loses its last life: the run ends in game over, and its score (from
    // rammed drones) becomes the high score.
    const ending = await page.evaluate(limit => {
        const game = window.starwake;
        let step = 0;
        while (game.phase() === "playing" && step < limit) { game.step(0, 0); step++; }
        return { phase: game.phase(), seconds: step / 60, deaths: game.deaths(), lives: game.lives(), score: game.score(), highScore: game.highScore() };
    }, 60 * 60);
    await page.reload();
    await page.waitForFunction(() => typeof window.starwake?.step === "function");
    // As openGame does: these fights fly free, without auto-scroll or a stage.
    await page.evaluate(() => window.starwake.autoScroll(false));
    await startAudio();
    const armed = await fight(true);
    const roster = await page.evaluate(() => {
        const game = window.starwake;
        game.startRun();
        game.setSpawning(false);
        game.setInvulnerable(true);
        game.setShip({ x: 0, y: 0, angle: -Math.PI / 2, bank: 0 });
        // Turns the ship's nose to a point, as the player would.
        const face = (x, y) => {
            const dx = x - game.ship.x, dy = y - game.ship.y;
            game.ship.angle = Math.atan2((dx + dy) * 16, (dx - dy) * 16);
        };
        const run = (kind, limit, each = () => {}) => {
            let step = 0;
            for (; step < limit && game.killsOf(kind) === 0; step++) { each(); game.step(0, 0); }
            return game.killsOf(kind) > 0 ? step / 60 : null;
        };
        game.spawnEnemy("gunship", { x: 8, y: 0, angle: Math.PI });
        game.setFiring(true);
        const gunship = run("gunship", 20 * 60, () => {
            const target = game.scene().enemies.gunships?.[0];
            if (target) face(target.x, target.y);
        });
        game.setFiring(false);
        // The nearest colony roof with a turret, walking out from the origin.
        let site = null;
        for (let r = 0; r < 400 && !site; r += 6) {
            for (let a = 0; a < 32 && !site; a++) {
                const x = Math.round(Math.cos((a / 32) * Math.PI * 2) * r), y = Math.round(Math.sin((a / 32) * Math.PI * 2) * r);
                if (game.zoneAt(x, y) === "colony") site = game.turretNear(x, y, 12);
            }
        }
        if (!site) return { gunship, turret: null, turretShots: 0, bug: null, bugShots: 0 };
        // 3 tiles down-screen from the turret, so the bolts run up the screen over its top.
        game.setShip({ x: site.x + 3, y: site.y + 3, angle: -Math.PI / 2, bank: 0 });
        let turretShots = 0;
        for (let step = 0; step < 5 * 60; step++) { game.step(0, 0); turretShots = Math.max(turretShots, game.enemyShotCount()); }
        game.setFiring(true);
        const turret = run("turret", 4 * 60);
        game.setFiring(false);
        // The nearest venom bug in the woods, likewise; it creeps, so the ship keeps below where it is now.
        let bugSite = null;
        for (let r = 0; r < 600 && !bugSite; r += 12) {
            for (let a = 0; a < 32 && !bugSite; a++) {
                const x = Math.round(Math.cos((a / 32) * Math.PI * 2) * r), y = Math.round(Math.sin((a / 32) * Math.PI * 2) * r);
                if (game.zoneAt(x, y) === "woods") bugSite = game.bugNear(x, y, 16);
            }
        }
        if (!bugSite) return { gunship, turret, turretShots, site, bug: null, bugShots: 0 };
        const below = (each = 30) => (step) => {
            if (step % each !== 0) return;
            const bug = game.bugNear(game.ship.x, game.ship.y, 12);
            if (bug) game.setShip({ x: bug.x + 3, y: bug.y + 3, angle: -Math.PI / 2, bank: 0 });
        };
        game.setShip({ x: bugSite.x + 3, y: bugSite.y + 3, angle: -Math.PI / 2, bank: 0 });
        let bugShots = 0;
        const follow = below();
        for (let step = 0; step < 5 * 60; step++) { follow(step); game.step(0, 0); bugShots = Math.max(bugShots, game.enemyShotCount()); }
        game.setFiring(true);
        let tick = 0;
        const track = below(20);
        const bug = run("bug", 6 * 60, () => track(tick++));
        game.setFiring(false);
        return { gunship, turret, turretShots, site, bug, bugShots, bugSite };
    });
    const rockets = await page.evaluate(() => {
        const game = window.starwake;
        game.startRun();
        game.setSpawning(false);
        game.setInvulnerable(true);
        game.setShip({ x: 0, y: 0, angle: -Math.PI / 2, bank: 0 });
        // 3 tiles down-screen, behind the ship as it faces up the screen.
        game.spawnEnemy("drone", { x: 3, y: 3, angle: -Math.PI * 0.75 });
        const racks = [game.rocketAmmo()];
        game.fireRockets();
        game.step(0, 0);
        racks.push(game.rocketAmmo());
        const launched = game.rocketCount();
        let step = 0;
        for (; step < 3 * 60 && game.killsOf("drone") === 0; step++) game.step(0, 0);
        const killedIn = game.killsOf("drone") > 0 ? step / 60 : null;
        // Two more pairs, past the cooldown, empty the rack; the next press finds it empty.
        for (let pair = 0; pair < 2; pair++) {
            for (let wait = 0; wait < 30; wait++) game.step(0, 0);
            game.fireRockets();
            game.step(0, 0);
            racks.push(game.rocketAmmo());
        }
        for (let wait = 0; wait < 30; wait++) game.step(0, 0);
        const inFlight = game.rocketCount();
        game.fireRockets();
        game.step(0, 0);
        return { racks, launched, killedIn, emptyLaunched: game.rocketCount() > inFlight, emptyRack: game.rocketAmmo() };
    });
    const crates = await page.evaluate(() => {
        const game = window.starwake;
        game.startRun();
        game.setSpawning(false);
        game.setInvulnerable(true);
        game.setShip({ x: 0, y: 0, angle: -Math.PI / 2, bank: 0 });
        const face = (x, y) => {
            const dx = x - game.ship.x, dy = y - game.ship.y;
            game.ship.angle = Math.atan2((dx + dy) * 16, (dx - dy) * 16);
        };
        // Shoots down a gunship 8 tiles off, then flies to the crate it left: how many crates were left, and the rack after.
        const gunship = () => {
            const before = game.killsOf("gunship");
            game.spawnEnemy("gunship", { x: game.ship.x + 8, y: game.ship.y, angle: Math.PI });
            game.setFiring(true);
            for (let step = 0; step < 20 * 60 && game.killsOf("gunship") === before; step++) {
                const target = game.scene().enemies.gunships?.[0];
                if (target) face(target.x, target.y);
                game.step(0, 0);
            }
            game.setFiring(false);
            const left = game.crateCount();
            const crate = game.scene().crates?.at(-1);
            if (crate) game.setShip({ x: crate.x, y: crate.y, angle: -Math.PI / 2, bank: 0 });
            for (let step = 0; step < 30; step++) game.step(0, 0);
            return { left, rack: game.rocketAmmo(), after: game.crateCount() };
        };
        const taken = [game.rocketAmmo()];
        const runs = [gunship(), gunship(), gunship()];
        for (const run of runs) taken.push(run.rack);
        let expiredIn = null;
        for (let step = 0; step < 9 * 60 && expiredIn === null; step++) {
            game.step(0, 0);
            if (game.crateCount() === 0) expiredIn = step / 60;
        }
        return { taken, left: runs.map(run => run.left), after: runs.map(run => run.after), expiredIn };
    });
    const explore = await page.evaluate(seconds => {
        const game = window.starwake;
        game.explore(true);
        game.startRun();
        game.setShip({ x: 0, y: 0, angle: -Math.PI / 2, bank: 0 });
        game.setInvulnerable(false);
        game.setFiring(true);
        game.setSpawning(true);
        const best = game.highScore();
        const result = { peakEnemies: 0, peakEnemyShots: 0, peakThreat: 0, lowestShield: game.shield() };
        for (let step = 0; step < seconds * 60; step++) {
            game.step(1, 0);
            result.peakEnemies = Math.max(result.peakEnemies, game.enemyCount());
            result.peakEnemyShots = Math.max(result.peakEnemyShots, game.enemyShotCount());
            result.peakThreat = Math.max(result.peakThreat, game.threat());
            result.lowestShield = Math.min(result.lowestShield, game.shield());
        }
        game.setFiring(false);
        game.explore(false);
        return { ...result, phase: game.phase(), deaths: game.deaths(), score: game.score(), highScoreKept: game.highScore() === best };
    }, seconds);
    // The `?aim=track` trial: bolts fired while strafing at top speed, followed across the screen.
    const straight = await page.evaluate(() => {
        const game = window.starwake;
        const { camera } = game;
        const onScreen = ({ x, y }) => ({ x: (x - y - camera.x + camera.y) * 16, y: (x + y - camera.x - camera.y) * 8 });
        const newest = () => game.scene().shots.bolts.at(-1);
        const strafe = game.strafe();
        // The nose stays up the screen while firing.
        game.strafe(true);
        game.autoScroll(true);
        game.setSpawning(false);
        const bend = {};
        for (const track of [false, true]) {
            game.aimTrack(track);
            game.startRun();
            game.setInvulnerable(true);
            game.startStage(1, 20);
            game.setFiring(true);
            for (let i = 0; i < 40; i++) game.step(1, 0);
            const bolt = newest();
            const from = onScreen(bolt);
            for (let i = 0; i < 10; i++) game.step(1, 0);
            const later = game.scene().shots.bolts.find(each => each.age === bolt.age + 10);
            const to = later && onScreen(later);
            bend[track ? "track" : "usual"] = to ? Math.atan2(to.x - from.x, from.y - to.y) * 180 / Math.PI : null;
            game.setFiring(false);
        }
        game.strafe(strafe);
        game.aimTrack(false);
        game.autoScroll(false);
        return bend;
    });
    // The trial's tracking nose: the ship weaves from side to side at full stick, holding fire. With no enemy
    // the nose must hold, one ahead to either side must go down, one behind mustn't turn it, and with
    // fire released it must follow the flight again.
    const tracked = await page.evaluate(() => {
        const game = window.starwake;
        const { ship } = game;
        const up = -Math.PI / 2;
        game.autoScroll(true);
        game.aimTrack(true);
        const result = { fastest: 0 };
        // Four seconds of the course with no wave due. Returns how far the nose turned and when the enemy went down.
        const weave = (kind, x, y, seconds) => {
            game.startRun();
            game.setInvulnerable(true);
            game.startStage(1, 29);
            if (kind) game.spawnEnemy(kind, { x: ship.x + x / 32 + y / 16, y: ship.y + y / 16 - x / 32, angle: Math.PI / 2 });
            const before = kind ? game.killsOf(kind) : 0;
            let turned = 0;
            game.setFiring(true);
            for (let i = 0; i < seconds * 60; i++) {
                const { angle } = ship;
                game.step(Math.floor(i / 30 + 0.5) % 2 === 0 ? 1 : -1, 0);
                result.fastest = Math.max(result.fastest, Math.abs(ship.angle - angle) * 60);
                turned = Math.max(turned, Math.abs(ship.angle - up));
                if (kind && game.killsOf(kind) > before) return { turned, downIn: i / 60 };
            }
            return { turned, downIn: null };
        };
        result.none = weave(null, 0, 0, 3).turned;
        result.behind = weave("gunship", 0, 100, 0.5).turned;
        result.right = weave("gunship", 120, -90, 4).downIn;
        result.left = weave("gunship", -120, -90, 4).downIn;
        result.drone = weave("drone", 130, -60, 4).downIn;
        weave(null, 0, 0, 0.5);
        game.setFiring(false);
        for (let i = 0; i < 30; i++) game.step(1, 0);
        result.released = Math.abs(ship.angle);
        game.aimTrack(false);
        game.autoScroll(false);
        return result;
    });
    const runStage = interval => page.evaluate(({ limit, drawEvery, openingSeconds, quietSeconds }) => {
        const game = window.starwake;
        game.autoScroll(true);
        game.setSpawning(true);
        game.startRun();
        game.startStage(1, 0);
        game.setInvulnerable(true);
        game.setFiring(true);
        const sync = document.createElement("canvas").getContext("2d");
        const hud = document.querySelector(".hud");
        const width = hud.width * 0.75, height = hud.height * 0.75;
        // Each drone is known by its random bob phase; the opening notes where each new one entered.
        const seen = new Set();
        const opening = { drones: 0, offTop: [], shots: 0 };
        const second = { shots: 0 };
        const boss = { warned: false, enteredEarly: false, name: "", lowest: 1 };
        const result = { opening, second, boss, level: game.stage().level, clearedAt: null, scoreBefore: 0, scoreAfter: 0, nextLevel: 0, kills: 0, peakEnemies: 0, peakCombat: 0, peakThreat: 0, bad: null, droneGap: Infinity };
        let target = null;
        for (let step = 0; step < limit * 60 && !result.bad; step++) {
            // Picks the nearest drone or gunship every tenth of a second and keeps the nose on it.
            if (step % 6 === 0) {
                const { drones, gunships = [] } = game.scene().enemies;
                const { x, y } = game.ship;
                // The least screen gap between two drones, in game pixels, as iso.ts maps the ground.
                drones.forEach((one, i) => drones.slice(i + 1).forEach(other => {
                    const dx = other.x - one.x, dy = other.y - one.y;
                    result.droneGap = Math.min(result.droneGap, Math.hypot((dx - dy) * 16, (dx + dy) * 8));
                }));
                target = [...drones, ...gunships].sort((a, b) => Math.hypot(a.x - x, a.y - y) - Math.hypot(b.x - x, b.y - y))[0] ?? null;
            }
            if (target) {
                const dx = target.x - game.ship.x, dy = target.y - game.ship.y;
                game.ship.angle = Math.atan2((dx + dy) * 16, (dx - dy) * 16);
            }
            const before = game.score();
            game.step(0, 0);
            const { ship, camera } = game;
            const first = !result.nextLevel;
            if (first && game.stageTime() < quietSeconds) opening.shots = Math.max(opening.shots, game.enemyShotCount());
            if (first && game.stageTime() <= openingSeconds) {
                for (const drone of game.scene().enemies.drones) {
                    if (seen.has(drone.phase)) continue;
                    seen.add(drone.phase);
                    opening.drones++;
                    // Where the drone shows in the view, at drone height (48 px up), as iso.ts maps it.
                    const sx = (drone.x - drone.y - camera.x + camera.y) * 16 + width / 2;
                    const sy = (drone.x + drone.y - camera.x - camera.y) * 8 - 48 + height / 2;
                    if (!(sy < 0 && sx > 0 && sx < width)) opening.offTop.push(`${sx.toFixed(0)},${sy.toFixed(0)}`);
                }
            }
            if (![ship.x, ship.y, camera.x, camera.y].every(Number.isFinite)) result.bad = step;
            result.peakEnemies = Math.max(result.peakEnemies, game.enemyCount());
            result.peakThreat = Math.max(result.peakThreat, game.threat());
            result.peakCombat = Math.max(result.peakCombat, game.musicState().stems.combat);
            const { level, cleared } = game.stage();
            const bar = game.bossBar();
            if (first && bar && !cleared) {
                const pair = (game.scene().enemies.gunships ?? []).filter(gunship => gunship.boss).length;
                if (pair === 0 && bar.fill < 1) boss.warned = true;
                if (pair > 0 && !boss.warned) boss.enteredEarly = true;
                if (pair > 0) Object.assign(boss, { name: bar.name, lowest: Math.min(boss.lowest, bar.fill) });
            }
            if (cleared && result.clearedAt === null) Object.assign(result, { clearedAt: game.stageTime(), scoreBefore: before, scoreAfter: game.score() });
            if (level > 1 && !result.nextLevel) result.nextLevel = level;
            if (result.nextLevel) {
                if (game.stageTime() >= quietSeconds) break;
                second.shots = Math.max(second.shots, game.enemyShotCount());
            }
            if (step % drawEvery === 0) {
                game.draw();
                sync.drawImage(game.canvas, 0, 0, 1, 1);
                sync.getImageData(0, 0, 1, 1);
            }
        }
        game.setFiring(false);
        game.autoScroll(false);
        return { ...result, kills: game.kills(), deaths: game.deaths(), stageTime: game.stageTime() };
    }, { limit: stageSeconds + 40 + quietSeconds, drawEvery: interval, openingSeconds, quietSeconds });
    const stage = await runStage(drawEvery * 5);
    const runCrawler = interval => page.evaluate(({ limit, drawEvery }) => {
        const game = window.starwake;
        game.autoScroll(true);
        game.startRun();
        // As in the whale fight below: the reload dropped the strafe lock, and this target moves.
        game.strafe(true);
        game.startStage(4, 120);
        game.setInvulnerable(true);
        game.setFiring(true);
        const sync = document.createElement("canvas").getContext("2d");
        // Its parts stand on the ground at these points of its own (across, along), tops this high, as crawler.ts builds it.
        const gunAt = [[-39, -25.5], [39, -25.5], [0, 45]];
        const gunTop = 33;
        const crystalTop = 33;
        const toWorld = (dx, dy) => ({ x: dx / 32 + dy / 16, y: dy / 16 - dx / 32 });
        const result = { name: "", entered: false, reactorEarly: false, gunsDown: 0, opened: false, shells: 0, shots: 0, clearedAt: null, wreck: false, peak: { calls: 0, triangles: 0 } };
        for (let step = 0; step < limit * 60 && result.clearedAt === null; step++) {
            const before = game.scene().stage.boss;
            let dx = 0;
            if (before?.guns) {
                // Under the first turret still standing, then the reactor, nose on the air-layer point over its top.
                const g = before.guns.findIndex(gun => gun.hp > 0);
                const [across, along] = g >= 0 ? gunAt[g] : [0, 0];
                const at = toWorld(across, along / 2);
                const lift = toWorld(0, 48 - (g >= 0 ? gunTop : crystalTop));
                const [tx, ty] = [before.x + at.x + lift.x, before.y + at.y + lift.y];
                const { ship } = game;
                const below = (tx - ty - ship.x + ship.y) * 16;
                dx = Math.abs(below) > 4 ? Math.sign(below) : 0;
                const ddx = tx - ship.x, ddy = ty - ship.y;
                ship.angle = Math.atan2((ddx + ddy) * 8, (ddx - ddy) * 16);
            }
            game.step(dx, 0);
            const after = game.scene().stage.boss;
            if (after?.guns) {
                result.entered = true;
                result.name = game.bossBar()?.name ?? result.name;
                if (before?.guns && after.reactor.hp < before.reactor.hp && before.guns.some(gun => gun.hp > 0)) result.reactorEarly = true;
                result.gunsDown = after.guns.filter(gun => gun.hp <= 0).length;
                if (after.reactor.opened >= 0) result.opened = true;
                if (after.shells.length > (before?.shells?.length ?? 0)) result.shells++;
            }
            result.shots = Math.max(result.shots, game.enemyShotCount());
            if (game.stage().cleared) result.clearedAt = game.stageTime();
            if (step % drawEvery === 0) {
                game.draw();
                sync.drawImage(game.canvas, 0, 0, 1, 1);
                sync.getImageData(0, 0, 1, 1);
                const stats = game.frameStats();
                result.peak.calls = Math.max(result.peak.calls, stats.calls);
                result.peak.triangles = Math.max(result.peak.triangles, stats.triangles);
            }
        }
        game.setFiring(false);
        // The wreck stays through the stage's rest.
        for (let step = 0; step < 60; step++) game.step(0, 0);
        result.wreck = game.stage().cleared && (game.scene().stage.boss?.dead ?? -1) >= 0;
        game.autoScroll(false);
        return result;
    }, { limit: 90, drawEvery: interval });
    const crawler = await runCrawler(drawEvery * 5);
    // Stage 1's hold again, the ship holding fire and wandering on a fixed course of headings and
    // pauses: the boss pair must keep near the view, never wholly off it for long.
    const offscreen = await page.evaluate(({ seconds, hidden }) => {
        const game = window.starwake;
        game.autoScroll(true);
        game.startRun();
        game.startStage(1, 120);
        game.setInvulnerable(true);
        game.setFiring(false);
        let seed = 48;
        const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
        let [dx, dy] = [0, 0];
        const stints = [0, 0];
        let longest = 0, fighting = 0;
        for (let step = 0; step < (seconds + 10) * 60 && fighting < seconds * 60; step++) {
            if (step % 90 === 0) {
                const still = random() < 0.25, a = random() * Math.PI * 2;
                [dx, dy] = still ? [0, 0] : [Math.round(Math.cos(a)), Math.round(Math.sin(a))];
            }
            game.step(dx, dy);
            const pair = (game.scene().enemies.gunships ?? []).filter(gunship => gunship.boss);
            if (pair.length < 2 && fighting === 0) continue;
            fighting++;
            const { camera } = game;
            pair.forEach((gunship, i) => {
                // Where it shows, at gunship height (48 px up), as iso.ts maps it, and whether its hull is wholly out.
                const sx = (gunship.x - gunship.y - camera.x + camera.y) * 16 + 240;
                const sy = (gunship.x + gunship.y - camera.x - camera.y) * 8 - 48 + camera.z + 135;
                const out = Math.max(-sx, sx - 480, -sy, sy - 270) > hidden;
                stints[i] = out ? stints[i] + 1 : 0;
                longest = Math.max(longest, stints[i] / 60);
            });
        }
        game.autoScroll(false);
        return { longest, fought: fighting / 60 };
    }, { seconds: 45, hidden: offscreenHidden });
    const runSerpent = interval => page.evaluate(({ limit, drawEvery }) => {
        const game = window.starwake;
        game.autoScroll(true);
        game.startRun();
        // As in the whale fight below: the reload dropped the strafe lock, and this target moves.
        game.strafe(true);
        game.startStage(3, 120);
        game.setInvulnerable(true);
        game.setFiring(true);
        const sync = document.createElement("canvas").getContext("2d");
        const result = { name: "", entered: false, notTailHurt: false, shedAll: false, dived: false, shots: 0, clearedAt: null, fireGap: Infinity, peak: { calls: 0, triangles: 0 } };
        let lastFire = null;
        for (let step = 0; step < limit * 60 && result.clearedAt === null; step++) {
            const before = game.scene().stage.boss;
            let dx = 0;
            if (before?.pieces) {
                // Under the last piece still on, nose on it; its cell rides on it, as serpent.ts places it.
                const tail = before.pieces[before.length - 1];
                const { ship } = game;
                const below = (tail.x - tail.y - ship.x + ship.y) * 16;
                dx = Math.abs(below) > 4 ? Math.sign(below) : 0;
                const ddx = tail.x - ship.x, ddy = tail.y - ship.y;
                ship.angle = Math.atan2((ddx + ddy) * 16, (ddx - ddy) * 16);
            }
            game.step(dx, 0);
            const after = game.scene().stage.boss;
            if (after?.pieces) {
                result.entered = true;
                result.name = game.bossBar()?.name ?? result.name;
                if (before?.pieces) {
                    before.pieces.forEach((piece, k) => {
                        if (k !== before.length - 1 && after.pieces[k].hp < piece.hp) result.notTailHurt = true;
                    });
                    const fired = after.guns.filter((gun, g) => gun.fired !== before.guns[g].fired).length;
                    if (fired > 1) result.fireGap = 0;
                    if (fired > 0) {
                        if (lastFire !== null) result.fireGap = Math.min(result.fireGap, step - lastFire);
                        lastFire = step;
                    }
                }
                if (after.length === 1) result.shedAll = true;
                if (after.lunge?.mode === "dive") result.dived = true;
            }
            result.shots = Math.max(result.shots, game.enemyShotCount());
            if (game.stage().cleared) result.clearedAt = game.stageTime();
            if (step % drawEvery === 0) {
                game.draw();
                sync.drawImage(game.canvas, 0, 0, 1, 1);
                sync.getImageData(0, 0, 1, 1);
                const stats = game.frameStats();
                result.peak.calls = Math.max(result.peak.calls, stats.calls);
                result.peak.triangles = Math.max(result.peak.triangles, stats.triangles);
            }
        }
        game.setFiring(false);
        game.autoScroll(false);
        return result;
    }, { limit: 90, drawEvery: interval });
    const serpent = await runSerpent(drawEvery * 5);
    const runCarrier = interval => page.evaluate(({ limit, drawEvery }) => {
        const game = window.starwake;
        game.autoScroll(true);
        game.startRun();
        game.startStage(2, 120);
        game.setInvulnerable(true);
        game.setFiring(true);
        const sync = document.createElement("canvas").getContext("2d");
        const result = { name: "", entered: false, oneBayHurt: false, coreHurtEarly: false, launched: 0, shots: 0, clearedAt: null, droneGap: Infinity };
        let seen = 0;
        for (let step = 0; step < limit * 60 && result.clearedAt === null; step++) {
            const boss = game.scene().stage.boss;
            let dx = 0;
            if (boss?.settled) {
                // Under the first bay still standing, else the core, nose on it; as carrier.ts places them.
                const bay = boss.bays.findIndex(each => each.hp > 0);
                const [ox, oy] = bay < 0 ? [0, -26] : [bay === 0 ? -60 : 60, -10];
                const tx = boss.x + ox / 32 + oy / 16, ty = boss.y + oy / 16 - ox / 32;
                const { ship } = game;
                const below = (tx - ty - ship.x + ship.y) * 16;
                dx = Math.abs(below) > 4 ? Math.sign(below) : 0;
                const ddx = tx - ship.x, ddy = ty - ship.y;
                ship.angle = Math.atan2((ddx + ddy) * 16, (ddx - ddy) * 16);
            }
            game.step(dx, 0);
            const after = game.scene().stage.boss;
            if (after) {
                result.entered = true;
                result.name = game.bossBar()?.name ?? result.name;
                const [a, b] = after.bays;
                if ((a.hp < a.full && b.hp === b.full) || (b.hp < b.full && a.hp === a.full)) result.oneBayHurt = true;
                if ((a.hp > 0 || b.hp > 0) && after.core.hp < after.core.full) result.coreHurtEarly = true;
                if (after.launches > seen) { seen = after.launches; result.launched++; }
            }
            const { drones } = game.scene().enemies;
            drones.forEach((one, i) => drones.slice(i + 1).forEach(other => {
                const dx = other.x - one.x, dy = other.y - one.y;
                result.droneGap = Math.min(result.droneGap, Math.hypot((dx - dy) * 16, (dx + dy) * 8));
            }));
            result.shots = Math.max(result.shots, game.enemyShotCount());
            if (game.stage().cleared) result.clearedAt = game.stageTime();
            if (step % drawEvery === 0) {
                game.draw();
                sync.drawImage(game.canvas, 0, 0, 1, 1);
                sync.getImageData(0, 0, 1, 1);
            }
        }
        game.setFiring(false);
        game.autoScroll(false);
        return result;
    }, { limit: 90, drawEvery: interval });
    const carrier = await runCarrier(drawEvery * 5);
    const runWhale = interval => page.evaluate(({ limit, drawEvery }) => {
        const game = window.starwake;
        game.autoScroll(true);
        game.startRun();
        // The page reload above dropped the strafe lock, and this target swims: without it the nose
        // turns to the ship's slide and the bolts fan off the pods.
        game.strafe(true);
        game.startStage(5, 120);
        game.setInvulnerable(true);
        game.setFiring(true);
        const sync = document.createElement("canvas").getContext("2d");
        const result = { name: "", entered: false, shutHurt: false, coreBelowHalf: false, turns: 0, shots: 0, clearedAt: null };
        // A pod takes hits only once its case is split, as whale.ts times it.
        const open = pod => pod.hp > 0 && pod.t >= 1.5 && pod.t <= 4.2;
        let dir = 1;
        for (let step = 0; step < limit * 60 && result.clearedAt === null; step++) {
            const boss = game.scene().stage.boss;
            let dx = 0;
            if (boss && !boss.entering) {
                // An open pod, else the heart once its cage is spread, else the next pod to open: as whale.ts places them.
                const live = boss.pods.findIndex(open);
                const floor = boss.pods.some(pod => pod.hp > 0) ? Math.ceil(boss.core.full / 2) : 0;
                const heart = boss.cage >= 1 && boss.core.hp > floor;
                const next = boss.pods[1].hp > 0 ? 1 : 0;
                const [lx, ly] = live >= 0 ? [live === 0 ? -30 : 30, 20.25] : heart ? [0, 17.25] : [next === 0 ? -30 : 30, 20.25];
                const ox = lx * Math.cos(boss.heading), oy = (lx * Math.sin(boss.heading)) / 2 - ly;
                const tx = boss.x + ox / 32 + oy / 16, ty = boss.y + oy / 16 - ox / 32;
                const { ship } = game;
                const below = (tx - ty - ship.x + ship.y) * 16;
                dx = Math.abs(below) > 4 ? Math.sign(below) : 0;
                const ddx = tx - ship.x, ddy = ty - ship.y;
                ship.angle = Math.atan2((ddx + ddy) * 16, (ddx - ddy) * 16);
            }
            const before = game.scene().stage.boss;
            game.step(dx, 0);
            const after = game.scene().stage.boss;
            if (after) {
                result.entered = true;
                result.name = game.bossBar()?.name ?? result.name;
                after.pods.forEach((pod, i) => {
                    const was = before?.pods[i];
                    if (was && pod.hp < was.hp && !open(was) && !open(pod)) result.shutHurt = true;
                });
                if (after.pods.some(pod => pod.hp > 0) && after.core.hp < Math.ceil(after.core.full / 2)) result.coreBelowHalf = true;
                if (after.dir !== dir) { dir = after.dir; result.turns++; }
            }
            result.shots = Math.max(result.shots, game.enemyShotCount());
            if (game.stage().cleared) result.clearedAt = game.stageTime();
            if (step % drawEvery === 0) {
                game.draw();
                sync.drawImage(game.canvas, 0, 0, 1, 1);
                sync.getImageData(0, 0, 1, 1);
            }
        }
        game.setFiring(false);
        game.autoScroll(false);
        return result;
    }, { limit: 180, drawEvery: interval });
    const whale = await runWhale(drawEvery * 5);
    if (errors.length) throw errors[0];
    if (stage.bad !== null) throw new Error(`stage: non-finite ship or camera state at step ${stage.bad}.`);
    if (stage.level !== 1) throw new Error(`stage: the run started on stage ${stage.level}, not 1.`);
    // enemies.ts keeps drones 16 px apart; solids may push a free one back a little.
    if (stage.droneGap < droneGap) throw new Error(`stage: two drones came within ${stage.droneGap.toFixed(1)} px of each other on screen (least ${droneGap}).`);
    if (carrier.droneGap < droneGap) throw new Error(`carrier: two launched drones came within ${carrier.droneGap.toFixed(1)} px of each other on screen (least ${droneGap}).`);
    if (stage.opening.drones === 0) throw new Error(`stage: no drone came in stage 1's first ${openingSeconds} s.`);
    if (stage.opening.offTop.length) throw new Error(`stage: in the first ${openingSeconds} s, drones entered off the top edge at ${stage.opening.offTop.join("; ")}.`);
    if (stage.opening.shots > 0) throw new Error(`stage: ${stage.opening.shots} enemy orbs flew in the first ${quietSeconds} s.`);
    if (stage.clearedAt === null || stage.clearedAt > stageSeconds + 30) throw new Error(`stage: no STAGE CLEAR within ${stageSeconds + 30} s (${stage.kills} kills by ${stage.stageTime.toFixed(0)} s).`);
    // An invulnerable ship keeps all 3 pips and never dies: 1500 + 2000.
    if (stage.scoreAfter - stage.scoreBefore !== 3500) throw new Error(`stage: clear bonus ${stage.scoreAfter - stage.scoreBefore}, expected 3500.`);
    if (stage.nextLevel !== 2) throw new Error("stage: stage 1 didn't loop into stage 2 after the clear.");
    if (stage.second.shots === 0) throw new Error(`stage: no enemy orb flew in stage 2's first ${quietSeconds} s; its opening should be harder than stage 1's.`);
    if (!stage.boss.warned || stage.boss.enteredEarly) throw new Error(`stage: the boss pair came in without its warning filling the bar first.`);
    if (stage.boss.name !== "GUNSHIP PAIR" || !(stage.boss.lowest < 0.5)) throw new Error(`stage: the boss bar read ${JSON.stringify(stage.boss.name)} and ran down only to ${stage.boss.lowest.toFixed(2)} in the fight.`);
    if (offscreen.fought < 40) throw new Error(`off screen: the boss pair fought only ${offscreen.fought.toFixed(1)} s.`);
    if (offscreen.longest > offscreenSeconds) throw new Error(`off screen: a boss gunship stayed off screen for ${offscreen.longest.toFixed(1)} s (most ${offscreenSeconds} s).`);
    if (!crawler.entered || crawler.name !== "CINDER KEEP") throw new Error(`crawler: stage 4's hold brought ${JSON.stringify(crawler.name)}, expected the cinder keep.`);
    if (crawler.reactorEarly) throw new Error("crawler: its reactor took damage while a turret stood.");
    if (crawler.gunsDown !== 3 || !crawler.opened) throw new Error(`crawler: ${crawler.gunsDown} of 3 turrets down, reactor opened: ${crawler.opened}.`);
    if (crawler.shells === 0 || crawler.shots === 0) throw new Error(`crawler: ${crawler.shells} mortar shells and ≤${crawler.shots} orbs in the fight; it must fire.`);
    if (crawler.clearedAt === null || !crawler.wreck) throw new Error(`crawler: stage 4 didn't clear within 90 s of its hold (${crawler.clearedAt}), or left no wreck (${crawler.wreck}).`);
    if (crawler.peak.calls > fightBudget.calls || crawler.peak.triangles > fightBudget.triangles) throw new Error(`crawler: a fight frame had ${crawler.peak.calls} draw calls and ${crawler.peak.triangles} triangles, budget ${fightBudget.calls} and ${fightBudget.triangles}.`);
    if (!serpent.entered || serpent.name !== "IRON SERPENT") throw new Error(`serpent: stage 3's hold brought ${JSON.stringify(serpent.name)}, expected the iron serpent.`);
    if (serpent.notTailHurt) throw new Error("serpent: a piece other than the last one on took damage.");
    if (!serpent.shedAll || !serpent.dived) throw new Error(`serpent: its chain wasn't shot down to the head (${serpent.shedAll}), or the head never dived (${serpent.dived}).`);
    if (serpent.shots === 0 || serpent.fireGap < serpentFireGap) throw new Error(`serpent: ≤${serpent.shots} orbs and turret shots ${serpent.fireGap} steps apart; it must fire, never twice within ${serpentFireGap} steps.`);
    if (serpent.clearedAt === null) throw new Error("serpent: stage 3 didn't clear within 90 s of its hold.");
    if (serpent.peak.calls > fightBudget.calls || serpent.peak.triangles > fightBudget.triangles) throw new Error(`serpent: a fight frame had ${serpent.peak.calls} draw calls and ${serpent.peak.triangles} triangles, budget ${fightBudget.calls} and ${fightBudget.triangles}.`);
    if (!carrier.entered || carrier.name !== "CARRIER") throw new Error(`carrier: stage 2's hold brought ${JSON.stringify(carrier.name)}, expected the carrier.`);
    if (!carrier.oneBayHurt || carrier.coreHurtEarly) throw new Error(`carrier: its bays didn't take damage apart (one hurt alone: ${carrier.oneBayHurt}), or its core took damage before both bays were down (${carrier.coreHurtEarly}).`);
    if (carrier.launched === 0 || carrier.shots === 0) throw new Error(`carrier: ${carrier.launched} bay launches and ≤${carrier.shots} orbs in the fight; it must launch drones and fire.`);
    if (carrier.clearedAt === null) throw new Error("carrier: stage 2 didn't clear within 90 s of its hold.");
    if (!whale.entered || whale.name !== "HIVE WHALE") throw new Error(`whale: stage 5's hold brought ${JSON.stringify(whale.name)}, expected the hive whale.`);
    if (whale.shutHurt || whale.coreBelowHalf) throw new Error(`whale: a shut pod took damage (${whale.shutHurt}), or its heart fell below half while a pod lived (${whale.coreBelowHalf}).`);
    if (whale.turns === 0 || whale.shots === 0) throw new Error(`whale: ${whale.turns} turns at the edges and ≤${whale.shots} orbs in the fight; it must swim across, turn and fire.`);
    if (whale.clearedAt === null) throw new Error("whale: stage 5 didn't clear within 180 s of its hold.");
    if (stage.peakCombat < 1) throw new Error(`stage: combat stem peaked at ${stage.peakCombat.toFixed(2)} through the stage and its boss.`);
    for (const [name, run] of [["unarmed", unarmed], ["armed", armed]]) {
        if (run.bad) throw new Error(`${name}: non-finite ship or camera state at step ${run.bad.step}: ${run.bad.values.join(", ")}`);
        if (run.peakEnemyShots > enemyShotCap) throw new Error(`${name}: ${run.peakEnemyShots} enemy orbs in flight, cap ${enemyShotCap}.`);
        if (run.audio !== "running") throw new Error(`${name}: audio ${run.audio} after the fight.`);
        if (run.peakVoices === 0) throw new Error(`${name}: no sound effect played.`);
        if (run.peakVoices > voiceCap) throw new Error(`${name}: ${run.peakVoices} voices sounding, cap ${voiceCap}.`);
        if (!(run.peakThreat > 0.5 && run.peakThreat <= 1)) throw new Error(`${name}: threat peaked at ${run.peakThreat} among a ring of drones.`);
        if (run.peakDrive < 1 || run.peakCombat <= 0) throw new Error(`${name}: music stems peaked at drive ${run.peakDrive}, combat ${run.peakCombat}; both must come in with the threat.`);
    }
    if (unarmed.peakEnemyShots === 0) throw new Error("unarmed: no drone ever fired.");
    if (unarmed.lowestShield >= 3) throw new Error("unarmed: the ship never took a hit.");
    if (unarmed.deaths === 0) throw new Error("unarmed: the ship never died.");
    // 3 ships a run: each death costs one, and losing the last ends the run.
    if (unarmed.lives !== Math.max(0, 3 - unarmed.deaths)) throw new Error(`unarmed: ${unarmed.lives} lives left after ${unarmed.deaths} deaths.`);
    if (unarmed.deaths < 3 && unarmed.phase !== "playing") throw new Error(`unarmed: run ended (${unarmed.phase}) with lives left.`);
    if (ending.phase !== "over") throw new Error(`unarmed: still ${ending.phase} after another ${ending.seconds} s, ${ending.lives} lives left.`);
    if (ending.deaths !== 3 || ending.lives !== 0) throw new Error(`unarmed: game over after ${ending.deaths} deaths with ${ending.lives} lives left.`);
    if (ending.highScore !== ending.score) throw new Error(`unarmed: high score ${ending.highScore} after a first run of ${ending.score}.`);
    if (armed.kills === 0) throw new Error("armed: no drone was shot down.");
    if (armed.peakPopups === 0) throw new Error("armed: no kill showed a score popup.");
    if (roster.gunship === null) throw new Error("roster: the gunship wasn't shot down in 20 s of aimed fire.");
    if (!roster.site) throw new Error("roster: no rooftop turret found on any colony roof near the origin.");
    if (roster.turretShots === 0) throw new Error(`roster: the turret at ${roster.site.x}, ${roster.site.y} never fired.`);
    if (roster.turret === null) throw new Error(`roster: the turret at ${roster.site.x}, ${roster.site.y} wasn't destroyed by bolts passing over it.`);
    if (!roster.bugSite) throw new Error("roster: no venom bug found in the woods near the origin.");
    if (roster.bugShots === 0) throw new Error(`roster: the bug near ${roster.bugSite.x.toFixed(1)}, ${roster.bugSite.y.toFixed(1)} never spat.`);
    if (roster.bug === null) throw new Error(`roster: the bug near ${roster.bugSite.x.toFixed(1)}, ${roster.bugSite.y.toFixed(1)} wasn't killed by bolts passing over it.`);
    if (rockets.launched !== 2) throw new Error(`rockets: a press launched ${rockets.launched} rockets, expected a pair.`);
    if (rockets.racks.join() !== "6,4,2,0") throw new Error(`rockets: the rack went ${rockets.racks.join(", ")} over three presses, expected 6, 4, 2, 0.`);
    if (rockets.killedIn === null) throw new Error("rockets: the pair didn't kill the drone behind the ship within 3 s.");
    if (rockets.emptyLaunched || rockets.emptyRack !== 0) throw new Error(`rockets: a press on the empty rack launched a rocket (rack ${rockets.emptyRack}).`);
    if (crates.left.some(left => left < 1)) throw new Error(`crates: gunships shot down left ${crates.left.join(", ")} crates, expected one each.`);
    if (crates.taken.join() !== "6,9,12,12") throw new Error(`crates: the rack went ${crates.taken.join(", ")} over three crates, expected 6, 9, 12, 12.`);
    if (crates.after[0] !== 0 || crates.after[1] !== 0 || crates.after[2] !== 1) throw new Error(`crates: ${crates.after.join(", ")} crates left after flying through, expected 0, 0 and 1 with the rack full.`);
    if (crates.expiredIn === null) throw new Error("crates: a crate left alone was still there after 9 s.");
    if (explore.peakEnemies > 0 || explore.peakEnemyShots > 0) throw new Error(`explore: ${explore.peakEnemies} enemies and ${explore.peakEnemyShots} orbs appeared.`);
    if (explore.phase !== "playing" || explore.deaths > 0 || explore.lowestShield < 3) throw new Error(`explore: ${explore.phase} after ${explore.deaths} deaths, shield down to ${explore.lowestShield}.`);
    if (explore.peakThreat > 0 || explore.score > 0 || !explore.highScoreKept) throw new Error(`explore: threat ${explore.peakThreat}, score ${explore.score}, high score kept ${explore.highScoreKept}.`);
    if (straight.track === null || !(Math.abs(straight.track) < 1) || !(straight.usual > 5)) throw new Error(`Bolts fired while strafing leave ${straight.track}° off the nose on screen with ?aim=track, want none (${straight.usual}° without).`);
    // Written so that NaN and null fail too.
    if (!(tracked.none === 0 && tracked.behind === 0)) throw new Error(`Tracking nose: it turned ${tracked.none} rad with no enemy and ${tracked.behind} rad with one behind, want none.`);
    if ([tracked.right, tracked.left, tracked.drone].includes(null)) throw new Error(`Tracking nose: enemies ahead went down in ${tracked.right}, ${tracked.left} and ${tracked.drone} s while weaving, want all within 4 s.`);
    if (!(tracked.fastest > 1 && tracked.fastest < 3.01)) throw new Error(`Tracking nose: it turned at up to ${tracked.fastest} rad/s, want 3 at most.`);
    if (!(tracked.released < 0.1)) throw new Error(`Tracking nose: with fire released it stayed ${tracked.released} rad off the flight.`);
    // Repeat the same pilots upright. Sample fewer frames to keep software rendering affordable.
    await page.setViewportSize({ width: 375, height: 667 });
    await useTouch(page);
    await page.goto(gamePage);
    await page.evaluate(() => {
        if (document.querySelector(".hud").width !== 360) throw new Error("Missing portrait frame.");
        window.starwake.explore(false);
        window.starwake.strafe(true);
    });
    // Let each boss move without taking damage. Project the extremes of its required targets.
    await page.evaluate(() => {
        const game = window.starwake;
        game.startRun();
        game.setInvulnerable(true);
        const inside = (point, reach, z = 48) => {
            const { camera } = game;
            const x = (point.x - point.y - camera.x + camera.y) * 16 + 135;
            const y = (point.x + point.y - camera.x - camera.y) * 8 - z + 642 * 0.75 / 2;
            if (!(x >= reach && x <= 270 - reach && y > 50 && y < 352)) throw new Error(`Portrait stage ${game.stage().level} target out of reach at ${x},${y}`);
        };
        for (let level = 1; level <= 5; level++) {
            game.startStage(level, 120);
            for (let i = 0; i < 30 * 60; i++) {
                game.step(0, 0);
                if (i < 16 * 60 || i % 15) continue;
                const { stage, enemies } = game.scene();
                const boss = stage.boss;
                if (level === 1) {
                    const pair = enemies.gunships.filter(each => each.boss);
                    if (pair.length !== 2) throw new Error("Missing portrait gunship pair.");
                    for (const ship of pair) inside(ship, 0);
                }
                if (level === 2) inside(boss, 60);
                if (level === 3) for (const part of boss.pieces) inside(part, 12);
                if (level === 4) inside(boss, 39, 33);
                if (level === 5) inside(boss, 30);
            }
        }
    });
    const upright = [];
    for (const run of [runStage, runCarrier, runSerpent, runCrawler, runWhale]) {
        const result = await run(drawEvery * 12);
        if (!result.clearedAt) throw new Error(`portrait ${run.name} failed to clear: ${JSON.stringify(result)}`);
        if (run === runStage && (result.nextLevel !== 2 || !result.boss.warned || result.opening.offTop.length || result.scoreAfter - result.scoreBefore !== 3500)) {
            throw new Error("Portrait opening, warning or transition failed: " + JSON.stringify(result));
        }
        upright.push(result.clearedAt.toFixed(1));
    }
    if (errors.length) throw errors[0];
    console.log("Portrait stage clear times on the course clock (1–5): " + upright.join(", "));
    console.log(`combat: ok, unarmed ${seconds} s: ${unarmed.deaths} deaths, ≤${unarmed.peakEnemyShots} enemy orbs, ${unarmed.kills} rammed; ` +
        `${unarmed.lives} lives left, game over ${ending.seconds.toFixed(1)} s later at ${ending.score} points (high score ${ending.highScore}); armed ${seconds} s: ${armed.kills} kills for ${armed.score} points (≤${armed.peakPopups} popups), ${armed.deaths} deaths, shield ${armed.shield} (${armed.state}); ≤${Math.max(unarmed.peakVoices, armed.peakVoices)} voices; ` +
        `music: threat ≤${unarmed.peakThreat.toFixed(2)}/${armed.peakThreat.toFixed(2)}, combat stem ≤${unarmed.peakCombat.toFixed(2)}/${armed.peakCombat.toFixed(2)}; ` +
        `roster: gunship down in ${roster.gunship.toFixed(1)} s, turret fired and down in ${roster.turret.toFixed(1)} s, bug spat and down in ${roster.bug.toFixed(1)} s; rockets: drone behind the ship down in ${rockets.killedIn.toFixed(2)} s, rack 6→0 by pairs, empty click launches nothing; crates: a gunship's each, rack ${crates.taken.join("→")}, the last one gone ${crates.expiredIn.toFixed(1)} s later; explore ${seconds} s: no enemies; bolts ${Math.abs(straight.track).toFixed(1)}° off the nose while strafing with ?aim=track (${straight.usual.toFixed(1)}° without), where the nose takes gunships either side down in ${tracked.right.toFixed(1)} and ${tracked.left.toFixed(1)} s; ` +
        `stage 1: ${stage.opening.drones} drones from the top in the first ${openingSeconds} s and no orbs before ${quietSeconds} s, clear at ${stage.clearedAt.toFixed(1)} s with ${stage.kills} kills, drones ≥${stage.droneGap.toFixed(1)} px apart, ≤${stage.peakEnemies} enemies, threat ≤${stage.peakThreat.toFixed(2)}, then stage 2 with ≤${stage.second.shots} orbs in its first ${quietSeconds} s; boss warned, bar ${stage.boss.name} down to ${stage.boss.lowest.toFixed(2)}; stage 4 crawler: reactor shut until its 3 turrets fell, ${crawler.shells} mortar shells, ≤${crawler.shots} orbs, clear at ${crawler.clearedAt.toFixed(1)} s, wreck left, peak ${crawler.peak.calls} calls / ${crawler.peak.triangles} triangles; boss pair off screen ≤${offscreen.longest.toFixed(1)} s at a time while the ship wanders; stage 3 serpent: only the tail hurt, shot down to the head, which dived, turret shots ≥${serpent.fireGap} steps apart, ≤${serpent.shots} orbs, clear at ${serpent.clearedAt.toFixed(1)} s, peak ${serpent.peak.calls} calls / ${serpent.peak.triangles} triangles; stage 2 carrier: bays hurt apart, ${carrier.launched} launches, drones ≥${carrier.droneGap.toFixed(1)} px apart, ≤${carrier.shots} orbs, clear at ${carrier.clearedAt.toFixed(1)} s; stage 5 whale: pods hurt only open, ${whale.turns} turns, ≤${whale.shots} orbs, clear at ${whale.clearedAt.toFixed(1)} s; no page errors`);
} finally {
    await browser.close();
}
