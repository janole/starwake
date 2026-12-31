import { color } from "./palette.ts";

// The 5 × 7 bitmap font made in code that the HUD and the controls legend share, drawn by
// filling one rectangle per font pixel so it stays crisp when the canvas is scaled up.

// Each glyph is 7 rows of 5 pixels, "#" lit.
const font: Record<string, readonly string[]> = {
    "0": [" ### ", "#   #", "#  ##", "# # #", "##  #", "#   #", " ### "],
    "1": ["  #  ", " ##  ", "  #  ", "  #  ", "  #  ", "  #  ", " ### "],
    "2": [" ### ", "#   #", "    #", "   # ", "  #  ", " #   ", "#####"],
    "3": ["#####", "   # ", "  #  ", "   # ", "    #", "#   #", " ### "],
    "4": ["   # ", "  ## ", " # # ", "#  # ", "#####", "   # ", "   # "],
    "5": ["#####", "#    ", "#### ", "    #", "    #", "#   #", " ### "],
    "6": ["  ## ", " #   ", "#    ", "#### ", "#   #", "#   #", " ### "],
    "7": ["#####", "    #", "   # ", "  #  ", " #   ", " #   ", " #   "],
    "8": [" ### ", "#   #", "#   #", " ### ", "#   #", "#   #", " ### "],
    "9": [" ### ", "#   #", "#   #", " ####", "    #", "   # ", " ##  "],
    "A": [" ### ", "#   #", "#   #", "#####", "#   #", "#   #", "#   #"],
    "B": ["#### ", "#   #", "#   #", "#### ", "#   #", "#   #", "#### "],
    "C": [" ### ", "#   #", "#    ", "#    ", "#    ", "#   #", " ### "],
    "D": ["#### ", "#   #", "#   #", "#   #", "#   #", "#   #", "#### "],
    "E": ["#####", "#    ", "#    ", "#### ", "#    ", "#    ", "#####"],
    "F": ["#####", "#    ", "#    ", "#### ", "#    ", "#    ", "#    "],
    "G": [" ### ", "#   #", "#    ", "# ###", "#   #", "#   #", " ####"],
    "H": ["#   #", "#   #", "#   #", "#####", "#   #", "#   #", "#   #"],
    "I": [" ### ", "  #  ", "  #  ", "  #  ", "  #  ", "  #  ", " ### "],
    "J": ["  ###", "   # ", "   # ", "   # ", "   # ", "#  # ", " ##  "],
    "K": ["#   #", "#  # ", "# #  ", "##   ", "# #  ", "#  # ", "#   #"],
    "L": ["#    ", "#    ", "#    ", "#    ", "#    ", "#    ", "#####"],
    "M": ["#   #", "## ##", "# # #", "# # #", "#   #", "#   #", "#   #"],
    "N": ["#   #", "#   #", "##  #", "# # #", "#  ##", "#   #", "#   #"],
    "O": [" ### ", "#   #", "#   #", "#   #", "#   #", "#   #", " ### "],
    "P": ["#### ", "#   #", "#   #", "#### ", "#    ", "#    ", "#    "],
    "Q": [" ### ", "#   #", "#   #", "#   #", "# # #", "#  # ", " ## #"],
    "R": ["#### ", "#   #", "#   #", "#### ", "# #  ", "#  # ", "#   #"],
    "S": [" ####", "#    ", "#    ", " ### ", "    #", "    #", "#### "],
    "T": ["#####", "  #  ", "  #  ", "  #  ", "  #  ", "  #  ", "  #  "],
    "U": ["#   #", "#   #", "#   #", "#   #", "#   #", "#   #", " ### "],
    "V": ["#   #", "#   #", "#   #", "#   #", "#   #", " # # ", "  #  "],
    "W": ["#   #", "#   #", "#   #", "# # #", "# # #", "# # #", " # # "],
    "X": ["#   #", "#   #", " # # ", "  #  ", " # # ", "#   #", "#   #"],
    "Y": ["#   #", "#   #", " # # ", "  #  ", "  #  ", "  #  ", "  #  "],
    "Z": ["#####", "    #", "   # ", "  #  ", " #   ", "#    ", "#####"],
    "+": ["     ", "  #  ", "  #  ", "#####", "  #  ", "  #  ", "     "],
    "-": ["     ", "     ", "     ", "#####", "     ", "     ", "     "],
    ".": ["     ", "     ", "     ", "     ", "     ", " ##  ", " ##  "],
    ",": ["     ", "     ", "     ", "     ", " ##  ", "  #  ", " #   "],
    ":": ["     ", " ##  ", " ##  ", "     ", " ##  ", " ##  ", "     "],
    "!": ["  #  ", "  #  ", "  #  ", "  #  ", "  #  ", "     ", "  #  "],
    "?": [" ### ", "#   #", "    #", "   # ", "  #  ", "     ", "  #  "],
    "_": ["     ", "     ", "     ", "     ", "     ", "     ", "#####"],
    "'": ["  #  ", "  #  ", " #   ", "     ", "     ", "     ", "     "],
    "/": ["    #", "    #", "   # ", "  #  ", " #   ", "#    ", "#    "],
    "#": [" # # ", " # # ", "#####", " # # ", "#####", " # # ", " # # "],
    "·": ["     ", "     ", "     ", "  #  ", "     ", "     ", "     "],
    "←": ["     ", "  #  ", " #   ", "#####", " #   ", "  #  ", "     "],
    "→": ["     ", "  #  ", "   # ", "#####", "   # ", "  #  ", "     "],
    "↑": ["  #  ", " ### ", "# # #", "  #  ", "  #  ", "  #  ", "  #  "],
    // Carets over and under the character being picked, sitting close to it.
    "▲": ["     ", "     ", "     ", "     ", "  #  ", " ### ", "#####"],
    "▼": ["#####", " ### ", "  #  ", "     ", "     ", "     ", "     "],
    // A run on the top 10 that can be watched.
    "▶": ["#    ", "##   ", "###  ", "#### ", "###  ", "##   ", "#    "],
    "↓": ["  #  ", "  #  ", "  #  ", "  #  ", "# # #", " ### ", "  #  "],
    // A ship, for the lives.
    "*": ["  #  ", "  #  ", " ### ", " ### ", "#####", "## ##", "#   #"],
};
const glyphWidth = 5;
/** Rows in a glyph, in font pixels. */
export const glyphHeight = 7;
// Glyphs sit one pixel apart, plus room for the outline round the whole line.
const advance = glyphWidth + 1;

/** How wide `text` is in `size` × `size` font pixels, without its outline. */
export function textWidth(text: string, size: number): number
{
    return (text.length * advance - 1) * size;
}

/** Splits a sentence at spaces into lines no wider than `width` in `size` × `size` font pixels. */
export function wrapText(text: string, width: number, size: number): string[]
{
    const lines: string[] = [];
    let line = "";
    for (const word of text.split(" "))
    {
        const next = line ? line + " " + word : word;
        if (line && textWidth(next, size) > width)
        {
            lines.push(line);
            line = word;
        }
        else {line = next;}
    }
    if (line) {lines.push(line);}
    return lines;
}

/** Draws text with its top-left corner at (x, y) in `size` × `size` font pixels, outlined one font pixel all round unless `outlined` is false. */
export function drawText(target: CanvasRenderingContext2D, text: string, x: number, y: number, size: number, fill: string, outlined = true): void
{
    // Every lit pixel first stamps a dark 3 × 3 block, then the lit pixels go on top.
    const lit: [number, number][] = [];
    for (let i = 0; i < text.length; i++)
    {
        const rows = font[text.charAt(i)] ?? [];
        rows.forEach((row, ry) =>
        {
            for (let rx = 0; rx < row.length; rx++)
            {
                if (row.charAt(rx) === "#") {lit.push([x + (i * advance + rx) * size, y + ry * size]);}
            }
        });
    }
    if (outlined)
    {
        target.fillStyle = color("hudOutline");
        for (const [px, py] of lit) {target.fillRect(px - size, py - size, 3 * size, 3 * size);}
    }
    target.fillStyle = fill;
    for (const [px, py] of lit) {target.fillRect(px, py, size, size);}
}
