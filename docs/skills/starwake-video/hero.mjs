import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

// The README's autoplaying hero: the five-boss video as a silent animated AVIF, committed to the
// repository because GitHub shows images from repository files but plays no committed video.
// AV1 codes only what moves, so the whole cut fits in a few megabytes; 30 fps halves it again.
const crf = 40;
const fps = 30;
const limit = 12 * 1000 * 1000;
const exports = fileURLToPath(new URL("../../media/exports/", import.meta.url));
const output = fileURLToPath(new URL("../../media/hero.avif", import.meta.url));

function latestExport()
{
    const files = existsSync(exports) ? readdirSync(exports).filter(name => name.endsWith(".mp4") && !name.includes("-Ticker-")) : [];
    if (files.length === 0) {throw new Error("No video in " + exports + "; run pnpm run media:video first");}
    return join(exports, files.sort().at(-1));
}

if (process.argv.length > 3) {throw new Error("Expected one optional input .mp4 path");}
const input = resolve(process.argv[2] ?? latestExport());
if (!input.endsWith(".mp4")) {throw new Error("Expected an .mp4 input");}
if (!execFileSync("ffmpeg", ["-hide_banner", "-encoders"], { encoding: "utf8" }).includes("libsvtav1 "))
{
    throw new Error("Install FFmpeg with libsvtav1");
}

console.log("Encoding", input);
execFileSync("ffmpeg", [
    "-hide_banner", "-loglevel", "error", "-y", "-i", input, "-an", "-vf", "fps=" + fps,
    "-c:v", "libsvtav1", "-crf", String(crf), "-preset", "4", "-pix_fmt", "yuv420p",
    "-f", "avif", "-loop", "0", output,
], { stdio: "inherit", env: { ...process.env, SVT_LOG: "1" } });

// An animated AVIF carries a still cover image first, then the animation.
const { streams } = JSON.parse(execFileSync("ffprobe", ["-v", "error", "-show_streams", "-of", "json", output]));
const animation = streams.at(-1);
if (animation.width !== 1280 || animation.height !== 720 || animation.r_frame_rate !== fps + "/1")
{
    throw new Error("Unexpected AVIF format: " + JSON.stringify(streams));
}
const size = statSync(output).size;
if (size > limit) {throw new Error("hero.avif came out at " + size + " bytes; raise crf in hero.mjs");}
console.log("Wrote", output, (size / 1e6).toFixed(1) + " MB");
