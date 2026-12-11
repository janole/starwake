// Captures the documentation media into docs/media/ from the built game: `pnpm run media`, by hand.
// `node tools/capture-media.mjs hero`, `... gameplay` or `... scenes` picks one part (all by default).
//
// - hero.avif: a silent looping clip at 1280 × 720, the 640 × 360 frame scaled up 2× by whole
//   pixels, stepped one fixed 60 Hz step at a time, so every run gives the same frames whatever
//   the machine. Animated AVIF rather than WebP or GIF: full colour, and AV1 codes only what
//   moves, so it is a fraction of the size.
// - gameplay.mp4: a longer clip with the game's own sound, played in real time (the sound runs on
//   the audio clock), so it needs a GPU for smooth 60 fps. Git ignores it: it is uploaded to
//   GitHub by hand.
// - <name>.png for each docs/media/scenes/<name>.json: a scene saved in play (K while paused),
//   put back and rendered again through the game's own snapshot, at 1280 × 720 with its HUD.
//
// Runs a visible Chromium, which uses the GPU; keep its window in front while it records. Needs
// ffmpeg with libx264 and libsvtav1 on the PATH.
import { execFileSync } from "node:child_process";
import { createWriteStream } from "node:fs";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { gamePage } from "./baseline/browser.mjs";

const out = fileURLToPath(new URL("../docs/media/", import.meta.url));
const parts = process.argv.slice(2);
const wanted = part => parts.length === 0 || parts.includes(part);
// 2× the 640 × 360 frame: the stage scales by whole pixels to fit the viewport.
const size = { width: 1280, height: 720 };

// Headings (nose angle, 0 screen-right and clockwise) with the screen-steering axes that fly them,
// at a share of full speed so the ground reads. Screen-right flies along (+x, -y) in tiles;
// down-right flies along the grid, +x.
const right = speed => ({ angle: 0, dx: speed, dy: 0 });
const downRight = speed => ({ angle: Math.atan2(1, 2), dx: speed, dy: speed });
// A ship pose at hover height, level, with its heading.
const at = (x, y, heading) => ({ ship: { altitude: 48, bank: 0, x, y, angle: heading.angle }, steer: { dx: heading.dx, dy: heading.dy } });

// The hero loop: the ship holds still over a colony core's reactor, shooting drones as they come,
// with the camera locked on it and no HUD, so the loop has no score jump and the ground holds
// still. Captured `blend` seconds longer than it plays; that tail cross-fades into the head, so
// the loop has no cut. `crf` is the AV1 quality: lower is better and bigger.
const hero = { fps: 60, seconds: 8, blend: 0.6, warmup: 1, crf: 24, time: 40, ...at(190, 62, right(0)), fire: true, drones: 10, spawning: true, locked: true };

// The gameplay tour, in real time: the title, the four settlement kinds through their centres,
// then a fight. Each leg cuts to its spot.
const tour = [
    { seconds: 4, title: true, time: 0, ...at(178, 62, right(0)) },
    { seconds: 8, time: 0, ...at(170, 82, right(0.6)) },
    { seconds: 7, time: 20, ...at(-89, 69, downRight(0.6)) },
    { seconds: 7, time: 40, ...at(-82, -46, right(0.6)) },
    { seconds: 7, time: 60, ...at(45, -42, right(0.6)) },
    { seconds: 18, time: 80, ...at(176, 74, right(0.4)), fire: true, drones: 10, spawning: true },
];

function ffmpeg(args)
{
    // SVT_LOG=1 keeps the AV1 encoder's banner quiet, errors only.
    execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", ...args], { stdio: "inherit", env: { ...process.env, SVT_LOG: "1" } });
}

// Opens the built game in a visible Chromium with networking off and the frame loop frozen. The
// page keeps the real requestAnimationFrame for the real-time tour, taps everything sent to the
// speakers into a stream it can record, and gets `posed(scene)` to set a scene up.
async function openGame()
{
    const browser = await chromium.launch({ headless: false, args: ["--autoplay-policy=no-user-gesture-required"] });
    const context = await browser.newContext({ offline: true, viewport: size, deviceScaleFactor: 1 });
    await context.route(url => !url.href.startsWith("file:"), route => route.abort());
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", error => errors.push(error));
    page.on("console", message => { if (message.type() === "error") {errors.push(new Error(message.text()));} });
    await page.addInitScript(() =>
    {
        window.realFrame = window.requestAnimationFrame.bind(window);
        window.requestAnimationFrame = () => 0;
        window.cancelAnimationFrame = () => {};
        const connect = AudioNode.prototype.connect;
        AudioNode.prototype.connect = function (target, ...rest)
        {
            if (target instanceof AudioDestinationNode)
            {
                window.speakerTap ??= this.context.createMediaStreamDestination();
                connect.call(this, window.speakerTap);
            }
            return connect.call(this, target, ...rest);
        };
        // Starts a run (or keeps the title up) with the clock, ship, firing and spawner as asked,
        // and drones spread in a fan ahead at staggered distances, so they arrive over time.
        window.posed = scene =>
        {
            const game = window.starwake;
            game.setInvulnerable(true);
            game.autoScroll(false);
            if (!scene.title) {game.startRun();}
            game.setClock({ play: scene.time });
            game.setShip(scene.ship);
            game.setFiring(Boolean(scene.fire));
            game.setSpawning(Boolean(scene.spawning));
            const { x, y, angle } = scene.ship;
            const drones = scene.drones ?? 0;
            for (let i = 0; i < drones; i++)
            {
                const a = angle + ((i / drones) - 0.5) * Math.PI * 0.8;
                const reach = 9 + (i % 4) * 5;
                game.spawnEnemy("drone", { x: x + Math.cos(a) * reach, y: y + Math.sin(a) * reach, angle: a + Math.PI });
            }
        };
    });
    await load(page);
    return { browser, page, errors };
}

async function load(page)
{
    await page.goto(`${gamePage}?controls=screen&res=1`);
    await page.waitForFunction(() => typeof window.starwake?.step === "function");
    // The page's keyboard hint sits over the frame; the media show the game alone.
    await page.addStyleTag({ content: ".instructions { display: none; }" });
}

const stage = page => page.locator(".stage");

async function captureHero(page)
{
    const frames = await mkdtemp(join(tmpdir(), "starwake-hero-"));
    try
    {
        await load(page);
        await page.addStyleTag({ content: "canvas.hud { visibility: hidden; }" });
        // Into the fight before the first frame. A locked step puts the ship back on its spot,
        // which also centres the camera on it again.
        await page.evaluate(({ hero, steps }) =>
        {
            const game = window.starwake;
            window.posed(hero);
            window.heroStep = () =>
            {
                game.step(hero.steer.dx, hero.steer.dy);
                if (hero.locked) {game.setShip(hero.ship);}
            };
            for (let i = 0; i < steps; i++) {window.heroStep();}
        }, { hero, steps: hero.warmup * 60 });
        const total = Math.round((hero.seconds + hero.blend) * hero.fps);
        for (let frame = 0; frame < total; frame++)
        {
            await page.evaluate(steps =>
            {
                for (let i = 0; i < steps; i++) {window.heroStep();}
                window.starwake.draw();
            }, 60 / hero.fps);
            await stage(page).screenshot({ path: join(frames, `${String(frame).padStart(4, "0")}.png`) });
        }
        // The tail fades over the head; the loop is that blend, then the frames after the head.
        const blend = Math.round(hero.blend * hero.fps);
        const body = total - blend;
        ffmpeg([
            "-framerate", String(hero.fps), "-i", join(frames, "%04d.png"),
            "-filter_complex",
            `[0]split[a][b];[a]trim=end_frame=${String(blend)},setpts=PTS-STARTPTS[head];` +
            `[b]trim=start_frame=${String(blend)},setpts=PTS-STARTPTS,split[c][d];` +
            `[c]trim=end_frame=${String(body - blend)},setpts=PTS-STARTPTS[rest];` +
            `[d]trim=start_frame=${String(body - blend)},setpts=PTS-STARTPTS[tail];` +
            `[tail][head]xfade=transition=fade:duration=${String(hero.blend)}:offset=0[joined];` +
            "[joined][rest]concat=n=2:v=1[v]",
            "-map", "[v]", "-c:v", "libsvtav1", "-crf", String(hero.crf), "-preset", "4", "-pix_fmt", "yuv420p",
            "-f", "avif", "-loop", "0", `${out}hero.avif`,
        ]);
        console.log(`captured hero.avif (${String(hero.seconds)} s at ${String(hero.fps)} fps)`);
    }
    finally
    {
        await rm(frames, { recursive: true, force: true });
    }
}

// Plays the tour in real time on the page's own 60 Hz steps and records what a player sees and
// hears: the scene canvas shifted by the camera snap's leftover, the HUD on top, both scaled up
// by whole pixels, with the speaker tap's sound. Chunks stream back through `saveChunk`.
function recordTour(page)
{
    return page.evaluate(async ({ tour, size }) =>
    {
        const game = window.starwake;
        const hud = document.querySelector("canvas.hud");
        const film = document.createElement("canvas");
        film.width = size.width;
        film.height = size.height;
        const ink = film.getContext("2d");
        ink.imageSmoothingEnabled = false;
        const video = film.captureStream(0);
        const [track] = video.getVideoTracks();
        const stream = new MediaStream([track, ...window.speakerTap.stream.getAudioTracks()]);
        const recorder = new MediaRecorder(stream, { mimeType: "video/webm;codecs=vp9,opus", videoBitsPerSecond: 24_000_000, audioBitsPerSecond: 256_000 });
        // Chunks go back in order, each read to base64 by the browser off the main thread, so the
        // steps never wait on it.
        let saved = Promise.resolve();
        recorder.ondataavailable = event =>
        {
            const base64 = new Promise(resolve =>
            {
                const reader = new FileReader();
                reader.onload = () => resolve(reader.result.slice(reader.result.lastIndexOf(",") + 1));
                reader.readAsDataURL(event.data);
            });
            saved = saved.then(async () => window.saveChunk(await base64));
        };
        const shoot = () =>
        {
            const scale = size.width / 640;
            const [x, y] = (game.canvas.style.transform.match(/-?[\d.]+/g) ?? ["0", "0"]).map(Number);
            ink.fillStyle = "#0b0a12";
            ink.fillRect(0, 0, film.width, film.height);
            ink.drawImage(game.canvas, x, y, game.canvas.width * scale, game.canvas.height * scale);
            ink.drawImage(hud, 0, 0, film.width, film.height);
            track.requestFrame();
        };
        recorder.start(1000);
        await new Promise(resolve =>
        {
            let leg = -1;
            let left = 0;
            let previous = null;
            let spare = 0;
            const frame = now =>
            {
                spare += previous === null ? 1 / 60 : Math.min((now - previous) / 1000, 0.1);
                previous = now;
                while (spare >= 1 / 60)
                {
                    spare -= 1 / 60;
                    if (left <= 0)
                    {
                        leg++;
                        if (leg >= tour.length) {resolve(); return;}
                        window.posed(tour[leg]);
                        left = tour[leg].seconds * 60;
                    }
                    game.step(tour[leg].steer.dx, tour[leg].steer.dy);
                    left--;
                }
                game.draw();
                shoot();
                window.realFrame(frame);
            };
            window.realFrame(frame);
        });
        await new Promise(resolve => { recorder.onstop = resolve; recorder.stop(); });
        await saved;
    }, { tour, size });
}

async function captureGameplay(page)
{
    const work = await mkdtemp(join(tmpdir(), "starwake-gameplay-"));
    const raw = join(work, "raw.webm");
    const file = createWriteStream(raw);
    try
    {
        await page.exposeFunction("saveChunk", base64 => new Promise(resolve => file.write(Buffer.from(base64, "base64"), resolve)));
        await load(page);
        // A key nothing is bound to starts the sound engine, as a player's first key would.
        await page.keyboard.press("ShiftLeft");
        await page.waitForFunction(() => window.starwake.audioState().state === "running" && window.speakerTap, null, { polling: 100 });
        await recordTour(page);
        await new Promise(resolve => file.end(resolve));
        // Already scaled up 2×, so the encoder's colour subsampling doesn't smear single texels.
        ffmpeg([
            "-i", raw,
            "-fps_mode", "cfr", "-r", "60",
            "-c:v", "libx264", "-preset", "slow", "-crf", "17", "-pix_fmt", "yuv420p",
            "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart",
            `${out}gameplay.mp4`,
        ]);
        const seconds = tour.reduce((sum, leg) => sum + leg.seconds, 0);
        console.log(`captured gameplay.mp4 (${String(seconds)} s with sound)`);
    }
    finally
    {
        file.destroy();
        await rm(work, { recursive: true, force: true });
    }
}

// Renders each saved scene again, through the same snapshot as the key in play.
async function captureScenes(page)
{
    const scenes = join(out, "scenes");
    const files = (await readdir(scenes).catch(() => [])).filter(file => file.endsWith(".json")).sort();
    for (const file of files)
    {
        const scene = JSON.parse(await readFile(join(scenes, file), "utf8"));
        await load(page);
        const url = await page.evaluate(saved =>
        {
            window.starwake.loadScene(saved);
            return window.starwake.snapshot();
        }, scene);
        const name = `${basename(file, ".json")}.png`;
        await writeFile(join(out, name), Buffer.from(url.slice(url.indexOf(",") + 1), "base64"));
        console.log(`captured ${name}`);
    }
    if (files.length === 0) {console.log("no scenes in docs/media/scenes/");}
}

await mkdir(out, { recursive: true });
const { browser, page, errors } = await openGame();
try
{
    if (wanted("hero")) {await captureHero(page);}
    if (wanted("gameplay")) {await captureGameplay(page);}
    if (wanted("scenes")) {await captureScenes(page);}
    if (errors.length) {throw errors[0];}
}
finally
{
    await browser.close();
}
