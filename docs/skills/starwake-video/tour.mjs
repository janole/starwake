// Runs in the built game via Playwright. Keep the shot timings on the soundtrack's bar lines.
/** Prepare the tour and return its duration in simulation steps. */
export function prepareTour()
{
    const game = window.starwake;
    game.setEffect("glass", false);
    game.setInvulnerable(true);
    game.setSpawning(false);
    const shots = [
        {
            name: "Grazers", bars: 2, start: 10, pose: [-10, -124, 0, 9],
            flight: t => [0.40 + 0.13 * Math.cos(t * 1.35), -0.18 * Math.sin(t * 1.54), t < 1.38 || t > 3.74],
            rockets: [38],
            waves: [[0, 195, 0], [0, 262, -42], [0, 290, 38], [215, 254, 22]],
        },
        {
            name: "Drifters", bars: 2, start: 0, pose: [-161, 130, 0, 34],
            flight: t => [0.43, -0.14 * Math.cos(t * 1.3), t > 2.65 && t < 4.2],
            rockets: [174],
            waves: [[134, 245, -48], [142, 273, 0], [151, 254, 72]],
        },
        {
            name: "Refinery", bars: 2, start: 5, pose: [-89, 69, Math.PI / 4, 18],
            flight: t => [0.75, 0.53 + 0.14 * Math.sin(t * 1.3), t > 0.8 && t < 3.86],
            rockets: [105, 195],
            waves: [[33, 260, 122], [45, 244, 99], [58, 264, 154], [145, 284, 138], [150, 260, 78]],
        },
        {
            name: "Colony", bars: 3.5, start: 8, pose: [173, 79, 0, 39],
            flight: t => [0.66 + 0.17 * Math.sin(t * 1.7), 0.3 * Math.sin(t * 1.6), t < 2.1 || (t > 2.65 && t < 5.7) || t > 6.36],
            rockets: [64, 194, 327],
            waves: [
                [0, 168, 0], [0, 246, 66], [0, 303, -37], [112, 283, -45], [121, 272, 0], [135, 282, 32],
                [215, 277, 0, "gunship"], [251, 251, 45], [317, 289, -57], [338, 276, 6], [359, 271, 60],
                [419, 270, -20, "gunship"], [463, 273, 67], [480, 267, -39],
            ],
        },
        { name: "GUNSHIP PAIR", stage: 1, start: 198, bars: 2 },
        { name: "IRON SERPENT", stage: 3, start: 290, bars: 2.5 },
        { name: "CINDER KEEP", stage: 4, start: 332, bars: 2 },
        { name: "HIVE WHALE", stage: 5, start: 390, bars: 2.5 },
        { name: "CARRIER", stage: 2, start: 840, bars: 4 },
    ];
    const fps = 60;
    const bpm = 104;
    const lead = 6;
    const fade = 24;
    let bars = 0;
    for (const shot of shots)
    {
        bars += shot.bars;
        shot.end = lead + Math.round(bars * 4 * 60 / bpm * fps);
    }

    // Same screen offsets as the combat checks, in game pixels.
    const offset = (p, x, y) => ({ x: p.x + x / 32 + y / 16, y: p.y - x / 32 + y / 16 });
    const relative = (p, q) => [(p.x - q.x - p.y + q.y) * 16, (p.x - q.x + p.y - q.y) * 8];
    const clamp = (x, bound) => Math.max(-bound, Math.min(bound, x));

    function steer(angle)
    {
        const turn = angle - game.ship.angle;
        game.ship.angle += clamp(Math.atan2(Math.sin(turn), Math.cos(turn)), 0.105);
    }

    function fly(shot, frame)
    {
        const [speed, slope, fire] = shot.flight(frame / fps);
        for (const [at, x, y, kind = "drone"] of shot.waves)
        {
            if (at === frame) {game.spawnEnemy(kind, { ...offset(game.ship, x, y), angle: Math.PI });}
        }
        if (shot.rockets.includes(frame)) {game.fireRockets();}
        game.setFiring(fire);
        steer(Math.atan2(slope * 2, 1));
        // Undo the diagonal weighting in fly() so the slope stays in screen space.
        const axis = speed / Math.sqrt(1 + slope ** 2) * Math.sqrt(5);
        game.step(axis / 2, axis * slope);
    }

    function target(stage)
    {
        const scene = game.scene();
        if (stage === 1) {return scene.enemies.gunships?.[0];}
        const boss = scene.stage.boss;
        if (!boss) {return null;}
        if (stage === 2)
        {
            const bay = boss.bays.findIndex(part => part.hp > 0);
            return bay < 0 ? offset(boss, 0, -26) : offset(boss, bay === 0 ? -60 : 60, -10);
        }
        if (stage === 3) {return boss.pieces[Math.max(0, boss.length - 1)];}
        if (stage === 4)
        {
            const gun = boss.guns.findIndex(part => part.hp > 0);
            const [across, along] = [[-39, -25.5], [39, -25.5], [0, 45]][gun] ?? [0, 0];
            return offset(boss, across, along / 2 + 15);
        }
        // Follow the whale's open pod or its exposed heart as the hull turns.
        let pod = boss.pods.findIndex(part => part.hp > 0 && part.t >= 1.5 && part.t <= 4.2);
        const floor = boss.pods.some(part => part.hp > 0) ? Math.ceil(boss.core.full / 2) : 0;
        if (pod < 0 && !(boss.cage >= 1 && boss.core.hp > floor)) {pod = boss.pods[1].hp > 0 ? 1 : 0;}
        const side = pod < 0 ? 0 : pod === 0 ? -30 : 30;
        return offset(boss, side * Math.cos(boss.heading), side * Math.sin(boss.heading) / 2 - (pod < 0 ? 17.25 : 20.25));
    }

    function fight(stage, frame)
    {
        const aim = target(stage);
        const time = frame / fps;
        const [x, y] = relative(game.ship, { x: game.view.scrollX, y: game.view.scrollY });
        const [dx, dy] = aim ? relative(aim, game.ship) : [0, -100];
        const across = clamp(x + dx, 145) + 25 * Math.sin(time * 2.7);
        steer(Math.atan2(2 * dy, dx));
        game.setFiring(Boolean(aim) && !game.stage().cleared && frame > 145 && frame % 162 < 138);
        if ((stage !== 1 || frame > 300) && [242, 398, 548].includes(frame)) {game.fireRockets();}
        game.step(clamp((across - x) / 58, 0.93), clamp((108 + 21 * Math.sin(time * 2) - y) / 42, 0.65));
    }

    function step(shot, frame)
    {
        if (shot.stage) {fight(shot.stage, frame);}
        else {fly(shot, frame);}
    }

    function setup(shot)
    {
        game.autoScroll(false);
        game.startRun();
        game.strafe(true);
        game.setFiring(false);
        if (shot.stage)
        {
            game.setClock({ play: shot.stage * 11 });
            game.autoScroll(true);
            game.startStage(shot.stage, 124);
            return;
        }
        const [x, y, angle, play] = shot.pose;
        game.setClock({ play });
        game.setShip({ x, y, angle, altitude: 48, bank: 0 });
    }

    // Pre-roll before unlocking audio so skipped warnings and shots stay silent.
    for (const shot of [...shots].reverse())
    {
        setup(shot);
        for (let frame = 0; frame < shot.start; frame++) {step(shot, frame);}
        shot.scene = game.scene();
        shot.scene.run.grace = 0;
        if (shot.stage && game.bossBar()?.name !== shot.name) {throw new Error("Missing boss at cut: " + shot.name);}
    }

    const film = document.createElement("canvas");
    film.width = 1280;
    film.height = 720;
    const ink = film.getContext("2d", { alpha: false, willReadFrequently: true });
    ink.imageSmoothingEnabled = false;
    const hud = document.querySelector("canvas.hud");
    function draw()
    {
        game.draw();
        const [x, y] = game.canvas.style.transform.match(/-?[\d.]+/g).map(Number);
        ink.drawImage(game.canvas, x, y, game.canvas.width * 2, game.canvas.height * 2);
        // Keep the score out of the dissolve so its digits stay legible.
        ink.drawImage(hud, 0, 28, 640, 332, 0, 56, 1280, 664);
        ink.drawImage(hud, 90, 0, 550, 28, 180, 0, 1100, 56);
    }

    // A guide draw visits every boss mesh and hides the ones left from the previous fight.
    const empty = structuredClone(shots[0].scene);
    empty.run.phase = "guide";
    function clearBosses()
    {
        game.loadScene(empty);
        game.draw();
    }

    function* tour()
    {
        let total = 0;
        let score = 0;
        for (const shot of shots)
        {
            if (shot.stage) {clearBosses();}
            const scene = structuredClone(shot.scene);
            scene.run.points += score;
            game.autoScroll(Boolean(shot.stage));
            game.loadScene(scene);
            game.setInvulnerable(false);
            let frame = shot.start;
            while (total < shot.end)
            {
                step(shot, frame++);
                score = game.score();
                yield { shot, frame, total: ++total };
            }
        }
    }

    // Rehearse the outgoing 24 frames of motion beyond each cut, before the audio clock runs.
    const tails = new Map();
    const cuts = new Set(shots.filter((_, i) => shots[i + 1]?.stage).map(shot => shot.end));
    for (const { shot, frame, total } of tour())
    {
        if (shot === shots.at(-1)) {break;}
        if (total !== shot.end || !cuts.has(total)) {continue;}
        for (let i = 0; i < fade; i++)
        {
            step(shot, frame + i);
            draw();
            const copy = new OffscreenCanvas(film.width, film.height);
            copy.getContext("2d").drawImage(film, 0, 0);
            tails.set(total + i + 1, { image: copy.transferToImageBitmap(), alpha: 0.5 + 0.5 * Math.cos(Math.PI * (i + 1) / (fade + 1)) });
        }
    }
    clearBosses();
    // Let the combat stems settle before the forest opening.
    game.setInvulnerable(true);
    setup(shots[0]);
    for (let i = 0; i < 200; i++) {game.step(0, 0);}

    const playback = tour();
    window.nextFrame = () =>
    {
        const { shot, frame, total } = playback.next().value;
        if (frame === shot.start + 1) {console.log(((total - 1) / fps).toFixed(2) + "s " + shot.name);}
        if (total === shots.at(-1).end && !game.stage().cleared) {throw new Error("Carrier survived the final shot");}
        draw();
        const tail = tails.get(total);
        if (tail)
        {
            ink.globalAlpha = tail.alpha;
            ink.drawImage(tail.image, 0, 0);
            ink.globalAlpha = 1;
            tail.image.close();
            tails.delete(total);
        }
        ink.drawImage(hud, 0, 0, 90, 28, 0, 0, 180, 56);
        return film.toDataURL("image/png").split(",")[1];
    };
    return { frames: shots.at(-1).end, fps };
}
