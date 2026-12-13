import { execFileSync, spawnSync } from "node:child_process";
import { constants, existsSync } from "node:fs";
import { appendFile, copyFile, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

import { gamePage } from "../../../tools/baseline/browser.mjs";
import { prepareTour } from "./tour.mjs";

const stamp = new Date().toISOString().replaceAll(":", "-");
const folder = fileURLToPath(new URL("../../media/exports/", import.meta.url));
const output = resolve(process.argv[2] ?? join(folder, "Starwake-X-All-Bosses-" + stamp + ".mp4"));
const rate = 48000;

// Suspend Web Audio at each simulation tick. GPU and disk stalls can't change the tempo.
async function record({ frames, fps, rate })
{
    const audio = window.soundtrack;
    if (!audio) {throw new Error("Game audio did not unlock");}
    let render;
    for (let i = 0; i < frames; i++)
    {
        await window.saveFrame(i, window.nextFrame());
        const stop = audio.suspend((i + 1) / fps);
        if (!render) {render = audio.startRendering();}
        else {await audio.resume();}
        await stop;
    }
    await audio.resume();
    const buffer = await render;
    const left = buffer.getChannelData(0);
    const right = buffer.getChannelData(1);
    for (let i = 0; i < buffer.length; i += rate)
    {
        const stereo = new Float32Array(rate * 2);
        for (let j = 0; j < rate; j++)
        {
            stereo[j * 2] = left[i + j];
            stereo[j * 2 + 1] = right[i + j];
        }
        const bytes = new Uint8Array(stereo.buffer);
        let chunk = "";
        for (let j = 0; j < bytes.length; j += 16000) {chunk += String.fromCharCode(...bytes.subarray(j, j + 16000));}
        await window.saveAudio(btoa(chunk));
    }
}

async function capture(work)
{
    const browser = await chromium.launch({ channel: "chromium", args: ["--enable-gpu", "--autoplay-policy=no-user-gesture-required"] });
    try
    {
        const page = await browser.newPage({ offline: true, viewport: { width: 1280, height: 720 } });
        const errors = [];
        page.on("pageerror", error => errors.push(error));
        page.on("console", message =>
        {
            if (message.type() === "log") {console.log(message.text());}
            if (message.type() === "error") {errors.push(new Error(message.text()));}
        });
        await page.addInitScript(() =>
        {
            window.requestAnimationFrame = () => 0;
            window.cancelAnimationFrame = () => {};
        });
        await page.goto(gamePage + "?res=1&fit=whole");
        if (errors.length) {throw errors[0];}
        const timing = await page.evaluate(prepareTour);
        await page.exposeFunction("saveFrame", (i, data) => writeFile(join(work, i + ".png"), Buffer.from(data, "base64")));
        await page.exposeFunction("saveAudio", data => appendFile(join(work, "audio.f32"), Buffer.from(data, "base64")));
        await page.evaluate(({ frames, fps, rate }) =>
        {
            window.AudioContext = class extends OfflineAudioContext
            {
                constructor()
                {
                    super(2, rate * (Math.ceil(frames / fps) + 1), rate);
                    window.soundtrack = this;
                }

                // The game's first key resumes a live context before offline rendering starts.
                resume()
                {
                    return this.currentTime === 0 ? Promise.resolve() : super.resume();
                }
            };
        }, { ...timing, rate });
        await page.keyboard.press("ShiftLeft");
        await page.evaluate(record, { ...timing, rate });
        if (errors.length) {throw errors[0];}
        return timing;
    }
    finally
    {
        await browser.close();
    }
}

function encode(work, file, { frames, fps })
{
    const duration = frames / fps;
    const picture = [
        "curves=master='0/0 0.10/0.134 0.25/0.305 0.55/0.59 0.85/0.86 1/1'",
        "scale=out_color_matrix=bt709:out_range=tv:flags=accurate_rnd+full_chroma_int",
        "format=yuv420p",
        "fade=t=out:st=" + (duration - 0.35) + ":d=0.35",
    ];
    const sound = [
        "volume=1.5dB", "alimiter=limit=0.69:level=false:latency=true",
        "afade=t=in:st=0:d=0.012", "afade=t=out:st=" + (duration - 0.9) + ":d=0.9",
    ];
    execFileSync("ffmpeg", [
        "-v", "error", "-framerate", String(fps), "-i", join(work, "%d.png"),
        "-f", "f32le", "-ar", String(rate), "-ac", "2", "-i", join(work, "audio.f32"),
        "-t", String(duration), "-vf", picture.join(","), "-af", sound.join(","),
        "-c:v", "libx264", "-preset", "slow", "-crf", "16", "-maxrate", "19M", "-bufsize", "30M",
        "-g", "120", "-profile:v", "high", "-level:v", "4.1", "-color_primaries", "bt709",
        "-color_trc", "bt709", "-colorspace", "bt709", "-c:a", "aac", "-b:a", "192k",
        "-movflags", "+faststart", "-metadata", "title=Starwake — Gameplay", file,
    ], { stdio: "inherit" });
}

function verify(file, { frames, fps })
{
    const { streams } = JSON.parse(execFileSync("ffprobe", ["-v", "error", "-show_streams", "-of", "json", file]));
    const [video, audio] = streams;
    if (video.codec_name !== "h264" || video.width !== 1280 || video.height !== 720 || video.pix_fmt !== "yuv420p"
        || video.r_frame_rate !== fps + "/1" || Number(video.nb_frames) !== frames || audio.codec_name !== "aac"
        || audio.channels !== 2 || Number(audio.sample_rate) !== rate || Math.abs(audio.duration - frames / fps) > 1 / fps)
    {
        throw new Error("Unexpected video or audio format: " + JSON.stringify(streams));
    }
    // Both detectors log to stderr. Decode the entire file before publishing it.
    const report = spawnSync("ffmpeg", [
        "-nostats", "-hide_banner", "-xerror", "-i", file,
        "-vf", "blackdetect=d=0.25:pix_th=0.04,freezedetect=n=-55dB:d=0.3",
        "-af", "silencedetect=n=-55dB:d=0.20,ebur128=peak=true:framelog=verbose", "-f", "null", "-",
    ], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
    if (report.error) {throw report.error;}
    if (report.status !== 0 || /black_start|freeze_start|silence_start/.test(report.stderr))
    {
        throw new Error(report.stderr);
    }
    console.log(report.stderr.slice(report.stderr.lastIndexOf("Summary:")).trim());
}

if (process.argv.length > 3 || !output.endsWith(".mp4")) {throw new Error("Expected one optional .mp4 output path");}
if (existsSync(output)) {throw new Error("Output already exists: " + output);}
if (!execFileSync("ffmpeg", ["-hide_banner", "-encoders"], { encoding: "utf8" }).includes("libx264 "))
{
    throw new Error("Install FFmpeg with libx264");
}
execFileSync("ffprobe", ["-version"]);
await mkdir(dirname(output), { recursive: true });
const work = await mkdtemp(join(tmpdir(), "starwake-video-"));
try
{
    const file = join(work, "render.mp4");
    const timing = await capture(work);
    console.log("Encoding", timing.frames, "frames");
    encode(work, file, timing);
    verify(file, timing);
    await copyFile(file, output, constants.COPYFILE_EXCL);
    console.log("Verified", output);
}
finally
{
    await rm(work, { recursive: true, force: true });
}
