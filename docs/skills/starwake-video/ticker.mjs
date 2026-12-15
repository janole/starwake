import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { crc32, deflateSync } from "node:zlib";

// Lays an endless news ticker of the project's numbers over a finished gameplay export: a
// translucent band along the bottom, the game's own 5 × 7 font at a whole-pixel scale, the lives
// ship as the dingbat, scrolling a whole number of pixels per frame so the letters never shimmer.
// The numbers and marked words alternate gold and white instead of blinking off, so they stay readable.

const exports = fileURLToPath(new URL("../../media/exports/", import.meta.url));
const fontFile = fileURLToPath(new URL("../../../src/pixelfont.ts", import.meta.url));
const totalsFile = fileURLToPath(new URL("../../log/data/totals.json", import.meta.url));
const stamp = new Date().toISOString().replaceAll(":", "-");

const minStep = 3; // slowest scroll, in screen pixels per frame
const gold = [255, 216, 74];
const white = [234, 255, 255];
const pink = [255, 79, 163];
const shadow = [40, 30, 70];
const band = [11, 10, 18, 140];
const goldSeconds = 0.8;
const whiteSeconds = 0.4;

/** The ticker's items, one per dingbat; words in {braces} blink gold like the numbers. */
function items(t)
{
    const hours = Math.round(t.activeMs / 3_600_000);
    const input = t.tokens.fresh + t.tokens.cacheWrite;
    return [
        "{STARWAKE}",
        "THE {INTERGALACTIC} SPACE SHOOTER",
        "MADE BY MY {SOFTWARE FACTORY}",
        `{${t.days}} DAYS`,
        `{${t.plans}} PLANS`,
        `{${t.items}} WORK ITEMS`,
        `{${t.prsMerged}} PULL REQUESTS`,
        `{${t.sessions}} AGENT SESSIONS`,
        `{~${hours}} AGENT HOURS`,
        `{${millions(input)}} INPUT TOKENS`,
        `{${millions(t.tokens.output)}} OUTPUT TOKENS`,
        `{${millions(t.tokens.cacheRead)}} CACHED TOKENS`,
        "ONE HTML FILE",
        "PLAY FREE: JANOLE.GITHUB.IO/STARWAKE",
    ];
}

function millions(n)
{
    const m = n / 1e6;
    return (m < 100 ? m.toFixed(1).replace(/\.0$/, "") : Math.round(m)) + "M";
}

/** The glyph table of src/pixelfont.ts, plus a tilde it does not need in game. */
function loadFont()
{
    const font = { " ": Array(7).fill("     "), "~": ["     ", "     ", " #  #", "# ## ", "     ", "     ", "     "] };
    for (const [, ch, rows] of readFileSync(fontFile, "utf8").matchAll(/^\s*"(.)": \[(.*?)\],/gm))
    {
        font[ch] = [...rows.matchAll(/"(.{5})"/g)].map(m => m[1]);
    }
    if (!font.A || !font["*"]) {throw new Error("Could not read the glyphs in " + fontFile);}
    return font;
}

function newestExport()
{
    const files = existsSync(exports)
        ? readdirSync(exports).filter(name => name.endsWith(".mp4") && !name.includes("-Ticker-")) : [];
    if (files.length === 0) {throw new Error("No video in " + exports + "; run pnpm run media:video first");}
    return join(exports, files.sort().at(-1));
}

function image(width, height)
{
    return { width, height, data: new Uint8Array(width * height * 4) };
}

function fill(img, x, y, w, h, [r, g, b, a = 255])
{
    for (let j = Math.max(0, y); j < Math.min(img.height, y + h); j++)
    {
        for (let i = Math.max(0, x); i < Math.min(img.width, x + w); i++)
        {
            img.data.set([r, g, b, a], (j * img.width + i) * 4);
        }
    }
}

function png(img)
{
    const chunk = (type, body) =>
    {
        const head = Buffer.alloc(8);
        head.writeUInt32BE(body.length);
        head.write(type, 4, "ascii");
        const tail = Buffer.alloc(4);
        tail.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), body])));
        return Buffer.concat([head, body, tail]);
    };
    const header = Buffer.alloc(13);
    header.writeUInt32BE(img.width, 0);
    header.writeUInt32BE(img.height, 4);
    header.set([8, 6, 0, 0, 0], 8); // 8-bit RGBA
    const rows = Buffer.alloc((img.width * 4 + 1) * img.height);
    for (let y = 0; y < img.height; y++)
    {
        rows.set(img.data.subarray(y * img.width * 4, (y + 1) * img.width * 4), y * (img.width * 4 + 1) + 1);
    }
    return Buffer.concat([
        Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
        chunk("IHDR", header), chunk("IDAT", deflateSync(rows)), chunk("IEND", Buffer.alloc(0)),
    ]);
}

/** The whole ticker text as one strip, drop shadow included. */
function strip(font, runs, scale, litColour)
{
    const advance = 6 * scale;
    const chars = runs.reduce((n, [text]) => n + text.length, 0);
    const offset = Math.ceil(scale / 2);
    const img = image(chars * advance - scale + offset, 7 * scale + offset);
    let x = 0;
    for (const [text, role] of runs)
    {
        const colour = { text: white, lit: litColour, dingbat: pink }[role];
        for (const ch of text)
        {
            const rows = font[ch];
            if (!rows) {throw new Error("The game font has no glyph for " + JSON.stringify(ch));}
            // A soft drop shadow first, then the glyph itself.
            for (const [shift, c] of [[offset, shadow], [0, colour]])
            {
                rows.forEach((row, r) => [...row].forEach((bit, i) =>
                {
                    if (bit === "#") {fill(img, x + i * scale + shift, r * scale + shift, scale, scale, c);}
                }));
            }
            x += advance;
        }
    }
    return img;
}

if (process.argv.length > 4) {throw new Error("Expected an optional input .mp4 and output .mp4 path");}
const input = resolve(process.argv[2] ?? newestExport());
const output = resolve(process.argv[3] ?? join(exports, "Starwake-X-Ticker-" + stamp + ".mp4"));
if (!input.endsWith(".mp4") || !output.endsWith(".mp4")) {throw new Error("Expected .mp4 paths");}
if (existsSync(output)) {throw new Error("Output already exists: " + output);}

const { streams } = JSON.parse(execFileSync("ffprobe", ["-v", "error", "-show_streams", "-of", "json", input]));
const video = streams.find(s => s.codec_type === "video");
const [num, den] = video.r_frame_rate.split("/").map(Number);
const fps = num / den;
const { width, height } = video;

const scale = Math.max(2, Math.round(Math.min(width, height) / 144)); // 5 at 720p
const padding = Math.round(scale * 2.4);
const bandHeight = 7 * scale + 2 * padding;
const gap = [["   ", "text"], ["*", "dingbat"], ["   ", "text"]];
const runs = items(JSON.parse(readFileSync(totalsFile, "utf8"))).flatMap((item, i) => [
    ...(i > 0 ? gap : []),
    ...item.split(/\{([^}]*)\}/).map((text, k) => [text, k % 2 ? "lit" : "text"]).filter(([text]) => text),
]);
const font = loadFont();
const lit = strip(font, runs, scale, gold);
const dim = strip(font, runs, scale, white);
// One pass from the right edge to past the left, so the band is empty at both ends and the X
// loop restarts cleanly. Take the slowest whole-pixel step that clears a second before the end.
const frames = Number(video.nb_frames) || Math.round(Number(video.duration) * fps);
const step = Math.max(minStep, Math.ceil((width + lit.width) / (frames - fps)));
const passFrames = Math.ceil((width + lit.width) / step);
if (step > 2 * minStep) {throw new Error("The ticker text is too long for this video; shorten the items");}
const backdrop = image(width, bandHeight);
fill(backdrop, 0, 0, width, bandHeight, band);

const work = await mkdtemp(join(tmpdir(), "starwake-ticker-"));
try
{
    await writeFile(join(work, "band.png"), png(backdrop));
    await writeFile(join(work, "gold.png"), png(lit));
    await writeFile(join(work, "white.png"), png(dim));
    const bandY = height - bandHeight;
    const textY = bandY + padding + 1;
    const x = `${width}-n*${step}`;
    const blink = `lt(mod(t\\,${goldSeconds + whiteSeconds})\\,${goldSeconds})`;
    const graph = [
        `[0:v][1:v]overlay=0:${bandY}[banded]`,
        `[banded][2:v]overlay=x='${x}':y=${textY}:enable='${blink}'[lit]`,
        `[lit][3:v]overlay=x='${x}':y=${textY}:enable='not(${blink})'[out]`,
    ].join(";");
    await mkdir(dirname(output), { recursive: true });
    execFileSync("ffmpeg", [
        "-v", "error", "-i", input,
        ...["band", "gold", "white"].flatMap(name => ["-loop", "1", "-i", join(work, name + ".png")]),
        "-filter_complex", graph, "-map", "[out]", "-map", "0:a?", "-shortest",
        "-c:v", "libx264", "-preset", "slow", "-crf", "18", "-maxrate", "12M", "-bufsize", "24M",
        "-g", String(2 * Math.round(fps)), "-profile:v", "high", "-pix_fmt", "yuv420p",
        "-color_primaries", "bt709", "-color_trc", "bt709", "-colorspace", "bt709",
        "-c:a", "copy", "-movflags", "+faststart", "-metadata", "title=Starwake — Gameplay with stats", output,
    ], { stdio: "inherit" });
}
finally
{
    await rm(work, { recursive: true, force: true });
}

const out = JSON.parse(execFileSync("ffprobe", ["-v", "error", "-show_streams", "-show_format", "-of", "json", output]));
const outVideo = out.streams.find(s => s.codec_type === "video");
if (outVideo.width !== width || outVideo.height !== height || outVideo.r_frame_rate !== video.r_frame_rate
    || Math.abs(out.format.duration - Number(video.duration)) > 2 / fps)
{
    throw new Error("Unexpected ticker output: " + JSON.stringify(out.streams));
}
console.log(output, `(${(out.format.size / 1e6).toFixed(1)} MB, ${step} px a frame, band empty again at ${(passFrames / fps).toFixed(1)} s)`);
