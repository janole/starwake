import { openGame } from "./baseline/browser.mjs";

// Steers the ship headlessly through a long run in every direction on the built game, one fixed
// 60 Hz step at a time, drawing every `drawEvery`th step. Headless WebGL renders in software (up to
// ~200 ms a frame over the city), so frame times say little and drawing every step would take many
// minutes; the budgets count what each frame asks of the GPU instead (renderer.info). Fails on page
// errors, a NaN position, more bolts than their cap or bolts that outlast firing by 2 s, no enemies
// or more alive than the spawner keeps, more enemy orbs than their cap, no kills, more particles, debris or explosions than their caps, more built ground chunks than the budget, a frame over the
// draw-call or triangle budget, more geometries than the budget, GPU objects that outlive their chunks, or
// legs that miss a zone kind, so the budgets are measured over every zone. A last stretch in ship
// steering (rotate and thrust) fails if turning from rest misses the turn rate or drifts, or if
// thrusting forwards or backwards strays off the nose's line. A last auto-scroll course fails if the
// ship leaves the view, the scroll falls short of its distance, or its direction or the camera jumps.

// Each leg flies one of the 8 directions, then coasts; legs alternate so the nose swings round fully.
// Holding fire locks the heading, so each leg starts with fire released while the nose swings round.
const directions = [[1, 0], [-1, 1], [0, -1], [1, 1], [-1, 0], [1, -1], [0, 1], [-1, -1]];
const legSeconds = 20;
const coastSeconds = 1;
const swingSeconds = 1;
// 3 drawn frames a second: the view moves at most ~70 px between them, inside the 128 px margin
// that ground chunks are built ahead in.
const drawEvery = 20;
const chunkBudget = 32;
const budgets = { calls: 900, triangles: 400_000, geometries: 64 };
// Each built chunk holds one ground texture; the rest (light ramp, structure atlases, shadow map,
// render targets) is shared and created once: 24 measured, 11 of them the bloom pass's targets,
// 2 the clouds' zone map and air mask and 1 the haze map.
const sharedTextureBudget = 24;
// The guns fire through every leg after its first second; bolts must stay within their cap and be gone 2 s after firing stops.
const shotCap = 128;
const drainSeconds = 2;
// The enemy spawner runs through every leg and keeps at most this many alive.
const enemyCap = 12;
// Drones in view fire back; their orbs share one instanced mesh with this cap.
const enemyShotCap = 128;
// Bolts hit the drones, so kills must happen; sparks and explosions stay within their caps.
const effectCaps = { particles: 512, debris: 64, explosions: 32 };
// The legs start here so they cross every zone kind (each for at least `zoneSteps` steps under the ship).
const start = { x: 112, y: 80 };
const zones = ["colony", "refinery", "mining", "outpost", "woods", "wasteland"];
const zoneSteps = 120;
// The auto-scroll stretch: stage 1's course up to its boss hold (122 s, at 50 px/s and then two-thirds of
// that through the colony, its turns summing to about 4.4 rad), with the arrows pushing against each edge
// in turn for a few seconds at a time.
const scrollSeconds = 122;
const scrollPushes = [[0, 0], [0, 1], [1, 0], [0, -1], [-1, 0], [1, 1], [-1, -1]];
const scrollPushSeconds = 3;
const scrollDistance = 5000;

const { browser, page, errors } = await openGame();
try {
    await page.evaluate(([drawEvery, start]) => {
        const game = window.starwake;
        game.setClock({ play: 0 });
        game.startRun();
        game.setShip({ x: start.x, y: start.y, angle: -Math.PI / 2, bank: 0 });
        game.setFiring(true);
        game.setSpawning(true);
        // Enemies fire back, but the ship stays alive so every run flies the same legs.
        game.setInvulnerable(true);
        game.draw();
        // Reading a pixel back waits for each frame; unread frames queue up and slow software WebGL to a crawl.
        const sync = document.createElement("canvas").getContext("2d");
        const run = {
            steps: 0,
            frames: 0,
            travelled: 0,
            bad: null,
            peakShots: 0,
            peakEnemies: 0,
            peakEnemyShots: 0,
            peakEffects: { particles: 0, debris: 0, explosions: 0 },
            peak: { calls: 0, triangles: 0, geometries: 0, chunks: 0, unsharedTextures: 0 },
            geometriesByLeg: [],
            zoneSteps: {},
            fly(dx, dy, steps) {
                const { camera, ship } = game;
                for (let i = 0; i < steps && !run.bad; i++) {
                    const { x, y } = ship;
                    game.step(dx, dy);
                    run.travelled += Math.hypot(ship.x - x, ship.y - y);
                    const zone = game.zoneAt(Math.floor(ship.x), Math.floor(ship.y));
                    run.zoneSteps[zone] = (run.zoneSteps[zone] ?? 0) + 1;
                    const values = [ship.x, ship.y, ship.angle, ship.bank, camera.x, camera.y];
                    if (!values.every(Number.isFinite)) run.bad = { step: run.steps, values };
                    run.peakShots = Math.max(run.peakShots, game.shotCount());
                    run.peakEnemies = Math.max(run.peakEnemies, game.enemyCount());
                    run.peakEnemyShots = Math.max(run.peakEnemyShots, game.enemyShotCount());
                    const effects = run.peakEffects;
                    effects.particles = Math.max(effects.particles, game.particleCount());
                    effects.debris = Math.max(effects.debris, game.debrisCount());
                    effects.explosions = Math.max(effects.explosions, game.explosionCount());
                    if (++run.steps % drawEvery !== 0) continue;
                    game.draw();
                    sync.drawImage(game.canvas, 0, 0, 1, 1);
                    sync.getImageData(0, 0, 1, 1);
                    run.frames++;
                    const stats = game.frameStats();
                    const chunks = game.chunkCount();
                    const peak = run.peak;
                    peak.calls = Math.max(peak.calls, stats.calls);
                    peak.triangles = Math.max(peak.triangles, stats.triangles);
                    peak.geometries = Math.max(peak.geometries, stats.geometries);
                    peak.chunks = Math.max(peak.chunks, chunks);
                    peak.unsharedTextures = Math.max(peak.unsharedTextures, stats.textures - chunks);
                    const leg = run.geometriesByLeg.length - 1;
                    run.geometriesByLeg[leg] = Math.max(run.geometriesByLeg[leg], stats.geometries);
                }
            },
        };
        window.flightRun = run;
    }, [drawEvery, start]);
    // One simulated second per call, so the page gets to free what disposed chunks let go of.
    const fly = (dx, dy, seconds) => page.evaluate(([dx, dy, seconds]) => window.flightRun.fly(dx, dy, seconds * 60), [dx, dy, seconds]);
    for (const [dx, dy] of directions) {
        await page.evaluate(() => {
            window.flightRun.geometriesByLeg.push(0);
            window.starwake.setFiring(false);
        });
        for (let second = 0; second < legSeconds; second++) {
            if (second === swingSeconds) await page.evaluate(() => window.starwake.setFiring(true));
            await fly(dx, dy, 1);
        }
        await fly(0, 0, coastSeconds);
    }
    const drained = await page.evaluate(seconds => {
        window.starwake.setFiring(false);
        window.flightRun.fly(0, 0, seconds * 60);
        return window.starwake.shotCount();
    }, drainSeconds);
    // Ship steering from rest: turn left for a second, then thrust forwards and back along the nose.
    const shipMode = await page.evaluate(() => {
        const game = window.starwake;
        const { ship } = game;
        game.setControls("ship");
        game.setShip({ angle: 0, bank: 0 });
        const from = { x: ship.x, y: ship.y };
        window.flightRun.fly(-1, 0, 60);
        const turned = { angle: ship.angle, drift: Math.hypot(ship.x - from.x, ship.y - from.y) };
        // A screen heading (cos a, sin a / 2) points along (cos a + sin a, sin a - cos a) in the world.
        const along = (thrust) => {
            game.setShip({ bank: 0 });
            const start = { x: ship.x, y: ship.y };
            const c = Math.cos(ship.angle);
            const s = Math.sin(ship.angle);
            const h = Math.hypot(c + s, s - c);
            window.flightRun.fly(0, -thrust, 120);
            const mx = ship.x - start.x;
            const my = ship.y - start.y;
            const distance = Math.hypot(mx, my);
            return { distance, alignment: (mx * (c + s) + my * (s - c)) / h / distance };
        };
        const forwards = along(1);
        const backwards = along(-1);
        game.setControls("screen");
        return { turned, forwards, backwards };
    });
    const { score, kills } = await page.evaluate(() => ({ score: window.starwake.score(), kills: window.starwake.kills() }));
    // Auto-scroll over the stage's course: idle, then pushing against each edge in turn. The drawn ship
    // must stay inside the view, the scroll must cover its distance, and neither the scroll's
    // direction nor the camera may jump between steps (a turn, not a cut).
    const scrolled = await page.evaluate(([seconds, pushes, pushSeconds]) => {
        const game = window.starwake;
        const { camera, ship, view } = game;
        game.autoScroll(true);
        game.setFiring(false);
        game.startRun();
        const screen = (dx, dy) => ({ x: (dx - dy) * 16, y: (dx + dy) * 8 });
        const result = { distance: 0, outside: 0, worstEdge: Infinity, turn: 0, maxTurnStep: 0, maxCameraStep: 0 };
        let angle = null;
        for (let i = 0; i < seconds * 60; i++) {
            const [dx, dy] = pushes[Math.floor(i / (pushSeconds * 60)) % pushes.length];
            const from = { scrollX: view.scrollX, scrollY: view.scrollY, x: camera.x, y: camera.y };
            game.step(dx, dy);
            const moved = screen(view.scrollX - from.scrollX, view.scrollY - from.scrollY);
            result.distance += Math.hypot(moved.x, moved.y);
            const jump = screen(camera.x - from.x, camera.y - from.y);
            result.maxCameraStep = Math.max(result.maxCameraStep, Math.hypot(jump.x, jump.y));
            const at = screen(ship.x - camera.x, ship.y - camera.y);
            const edge = Math.min(240 - Math.abs(at.x), 135 - Math.abs(at.y - ship.altitude));
            result.worstEdge = Math.min(result.worstEdge, edge);
            if (edge < 0) result.outside++;
            const { x, y } = view.scrollVelocity;
            if (Math.hypot(x, y) > 1) {
                const next = Math.atan2(y, x);
                if (angle !== null) {
                    const step = Math.abs(Math.atan2(Math.sin(next - angle), Math.cos(next - angle)));
                    result.turn += step;
                    result.maxTurnStep = Math.max(result.maxTurnStep, step);
                }
                angle = next;
            }
        }
        game.autoScroll(false);
        return result;
    }, [scrollSeconds, scrollPushes, scrollPushSeconds]);
    const { steps, frames, peak, geometriesByLeg, zoneSteps: zoneCounts, bad, travelled, peakShots, peakEnemies, peakEnemyShots, peakEffects } = await page.evaluate(() => window.flightRun);
    if (errors.length) throw errors[0];
    if (bad) throw new Error(`Non-finite ship or camera state at step ${bad.step}: ${bad.values.join(", ")}`);
    if (peakShots > shotCap) throw new Error(`${peakShots} bolts in flight, cap ${shotCap}.`);
    if (peakShots === 0) throw new Error("The guns never fired.");
    if (peakEnemies === 0) throw new Error("No enemy ever spawned.");
    if (peakEnemies > enemyCap) throw new Error(`${peakEnemies} enemies alive, the spawner keeps at most ${enemyCap}.`);
    if (peakEnemyShots > enemyShotCap) throw new Error(`${peakEnemyShots} enemy orbs in flight, cap ${enemyShotCap}.`);
    if (score <= 0) throw new Error("No drone was shot down: the score is still 0.");
    for (const [name, cap] of Object.entries(effectCaps)) {
        if (peakEffects[name] > cap) throw new Error(`${peakEffects[name]} ${name} alive, cap ${cap}.`);
    }
    if (drained > 0) throw new Error(`${drained} bolts still in flight ${drainSeconds} s after firing stopped.`);
    for (const zone of zones) {
        if ((zoneCounts[zone] ?? 0) < zoneSteps) throw new Error(`The legs crossed ${zone} for ${zoneCounts[zone] ?? 0} steps, want ${zoneSteps}.`);
    }
    const { turned, forwards, backwards } = shipMode;
    if (Math.abs(turned.angle + 3.5) > 0.1) throw new Error(`Ship steering turned left from rest to angle ${turned.angle.toFixed(2)}, want about -3.5.`);
    if (turned.drift > 0.05) throw new Error(`Ship steering drifted ${turned.drift.toFixed(3)} tiles while turning from rest.`);
    if (forwards.alignment < 0.99) throw new Error(`Thrusting forwards flew ${forwards.alignment.toFixed(3)} along the nose, want 1.`);
    if (backwards.alignment > -0.99) throw new Error(`Thrusting backwards flew ${backwards.alignment.toFixed(3)} along the nose, want -1.`);
    if (backwards.distance >= forwards.distance * 0.6) throw new Error(`Backing off covered ${backwards.distance.toFixed(1)} tiles to ${forwards.distance.toFixed(1)} forwards, want about half.`);
    if (scrolled.outside > 0) throw new Error(`Auto-scroll: the drawn ship left the view on ${scrolled.outside} steps.`);
    if (scrolled.distance < scrollDistance) throw new Error(`Auto-scroll covered ${Math.round(scrolled.distance)} px, want ${scrollDistance}.`);
    if (scrolled.turn < 4) throw new Error(`Auto-scroll turned ${scrolled.turn.toFixed(2)} rad over its course, want about 4.4.`);
    if (scrolled.maxTurnStep > 0.02) throw new Error(`Auto-scroll turned ${scrolled.maxTurnStep.toFixed(3)} rad in one step: a cut, not a turn.`);
    if (scrolled.maxCameraStep > 8) throw new Error(`Auto-scroll: the camera jumped ${scrolled.maxCameraStep.toFixed(1)} px in one step.`);
    if (peak.chunks > chunkBudget) throw new Error(`Built ${peak.chunks} ground chunks, budget ${chunkBudget}.`);
    for (const [name, budget] of Object.entries(budgets)) {
        if (peak[name] > budget) throw new Error(`A frame had ${peak[name]} ${name}, budget ${budget}.`);
    }
    if (peak.unsharedTextures > sharedTextureBudget) {
        throw new Error(`${peak.unsharedTextures} textures besides one per chunk, budget ${sharedTextureBudget}: disposed chunks keep theirs.`);
    }
    // Every leg flies far past where it started, so the built chunks are replaced several times over;
    // a geometry count that climbs leg after leg means disposed chunks keep theirs.
    const climbing = geometriesByLeg.every((count, i) => i === 0 || count > geometriesByLeg[i - 1]);
    if (climbing) throw new Error(`Geometries grow every leg (${geometriesByLeg.join(", ")}): disposed chunks keep theirs.`);
    console.log(`flight: ok, ${steps} steps and ${frames} drawn frames over ${Math.round(travelled)} tiles, ` +
        `peak ${peak.calls} draw calls, ${peak.triangles} triangles, ${peak.geometries} geometries, ` +
        `≤${peak.chunks} chunks, ${peak.unsharedTextures} shared textures, ≤${peakShots} bolts, ≤${peakEnemies} enemies, ≤${peakEnemyShots} enemy orbs, ${kills} kills for ${score} points, ` +
        `≤${peakEffects.particles} particles, ≤${peakEffects.debris} debris, ≤${peakEffects.explosions} explosions; geometries by leg ${geometriesByLeg.join(" ")}; ` +
        `steps by zone ${zones.map(zone => `${zone} ${zoneCounts[zone] ?? 0}`).join(", ")}; ` +
        `ship steering turned to ${turned.angle.toFixed(2)} rad drifting ${turned.drift.toFixed(3)} tiles, ${forwards.distance.toFixed(1)} tiles forwards, ${backwards.distance.toFixed(1)} back; ` +
        `auto-scroll ${Math.round(scrolled.distance)} px turning ${scrolled.turn.toFixed(2)} rad, ship ≥${scrolled.worstEdge.toFixed(1)} px inside the view, camera ≤${scrolled.maxCameraStep.toFixed(1)} px a step`);
} finally {
    await browser.close();
}
