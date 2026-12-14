import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, statSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

// GitHub plays an attached video inline in a README, but free plans cap attachments at 10 MB.
const limit = 10 * 1000 * 1000;
const audioRate = 96_000;
const folder = fileURLToPath(new URL("../../media/exports/", import.meta.url));

function latestExport()
{
    const files = existsSync(folder)
        ? readdirSync(folder).filter(name => name.endsWith(".mp4") && !name.endsWith("-readme.mp4"))
        : [];
    if (files.length === 0) {throw new Error("No video in " + folder + "; run pnpm run media:video first");}
    return join(folder, files.sort().at(-1));
}

if (process.argv.length > 4) {throw new Error("Expected an optional input .mp4 and output .mp4 path");}
const input = resolve(process.argv[2] ?? latestExport());
const output = resolve(process.argv[3] ?? input.replace(/\.mp4$/, "-readme.mp4"));
if (!input.endsWith(".mp4") || !output.endsWith(".mp4") || input === output) {throw new Error("Expected .mp4 paths");}
if (existsSync(output)) {throw new Error("Output already exists: " + output);}

const duration = Number(execFileSync("ffprobe", [
    "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", input,
], { encoding: "utf8" }));
// Aim 6% under the cap for container overhead and rate-control drift.
const videoRate = Math.floor((limit * 8 * 0.94) / duration - audioRate);
const work = await mkdtemp(join(tmpdir(), "starwake-readme-"));
try
{
    // 30 fps at 720p keeps the pixel art and HUD sharper than 60 fps at the same size.
    const common = ["-v", "error", "-y", "-i", input, "-vf", "scale=1280:720:flags=lanczos,fps=30",
        "-c:v", "libx264", "-preset", "slow", "-b:v", String(videoRate), "-passlogfile", join(work, "pass")];
    execFileSync("ffmpeg", [...common, "-pass", "1", "-an", "-f", "mp4", "/dev/null"], { stdio: "inherit" });
    execFileSync("ffmpeg", [...common, "-pass", "2", "-pix_fmt", "yuv420p", "-profile:v", "high",
        "-c:a", "aac", "-b:a", String(audioRate), "-movflags", "+faststart", output], { stdio: "inherit" });
}
finally
{
    await rm(work, { recursive: true, force: true });
}

const size = statSync(output).size;
if (size >= limit)
{
    await rm(output);
    throw new Error(basename(output) + " came out at " + size + " bytes, over the 10 MB attachment limit");
}
console.log("README video", output, (size / 1e6).toFixed(1) + " MB");
