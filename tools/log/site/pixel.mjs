// The HUD's 5 × 7 pixel font as inline SVG, for the log's frame: stardates, plan numbers, chips,
// PR badges and counters. The glyphs are read from src/pixelfont.ts so the two never drift; the
// log adds the few it needs that the HUD has no use for.
import { readFileSync } from "node:fs";

const source = readFileSync(new URL("../../../src/pixelfont.ts", import.meta.url), "utf8");
const font = Object.fromEntries([...source.matchAll(/^\s*"(.)": (\[[^\]]+\]),?$/gmu)].map(([, glyph, rows]) => [glyph, JSON.parse(rows)]));

Object.assign(font, {
    "#": ["     ", " # # ", "#####", " # # ", "#####", " # # ", "     "],
    "'": ["  #  ", "  #  ", " #   ", "     ", "     ", "     ", "     "],
    "▶": [" #   ", " ##  ", " ### ", " ####", " ### ", " ##  ", " #   "],
    "%": ["##   ", "##  #", "   # ", "  #  ", " #   ", "#  ##", "   ##"],
    "∥": [" # # ", " # # ", " # # ", " # # ", " # # ", " # # ", " # # "],
});

const escapeAttribute = (text) => text.replaceAll("&", "&amp;").replaceAll("\"", "&quot;").replaceAll("<", "&lt;");

// A page draws each distinct text once, as a symbol every use of it points at; the feed, read
// outside the page, gets the paths inline.
const symbols = new Map();
let inline = false;

function glyphPath(text)
{
    let path = "";
    let x = 0;
    for (const glyph of text.toUpperCase())
    {
        const rows = font[glyph];
        rows?.forEach((row, y) =>
        {
            for (let i = 0; i < row.length; i++) if (row[i] === "#") path += `M${x + i} ${y}h1v1h-1z`;
        });
        x += 6;
    }

    return { path, width: Math.max(1, x - 1) };
}

/** Inline SVG of `text` in the pixel font at `scale` CSS pixels per font pixel, labelled for screen readers. */
export function px(text, scale = 2, className = "")
{
    const upper = text.toUpperCase();
    const { path, width } = glyphPath(upper);
    const open = `<svg class="px${className ? " " + className : ""}" role="img" aria-label="${escapeAttribute(text)}" width="${width * scale}" height="${7 * scale}" viewBox="0 0 ${width} 7">`;
    if (inline) return `${open}<path fill="currentColor" d="${path}"/></svg>`;
    if (!symbols.has(upper)) symbols.set(upper, { id: "g" + symbols.size, path, width });

    return `${open}<use href="#${symbols.get(upper).id}"/></svg>`;
}

/** The symbols the page's pixel text points at, as one hidden SVG; clears them for the next page. */
export function pixelSymbols()
{
    const defs = [...symbols.values()].map(({ id, path, width }) => `<symbol id="${id}" viewBox="0 0 ${width} 7"><path fill="currentColor" d="${path}"/></symbol>`).join("");
    symbols.clear();

    return `<svg width="0" height="0" style="position:absolute" aria-hidden="true">${defs}</svg>`;
}

/** Runs `render` with the pixel text's paths inline, for markup read outside a page. */
export function withInlinePixels(render)
{
    inline = true;
    try
    {
        return render();
    }
    finally
    {
        inline = false;
    }
}
