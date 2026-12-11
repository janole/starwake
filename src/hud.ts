import { clock } from "./clock.ts";
import { frameHeight, frameWidth, viewWidth, worldToScreen } from "./iso.ts";
import type { Role } from "./palette.ts";
import { color } from "./palette.ts";

// The heads-up display: score, shield pips, lives, centred message lines and floating score popups,
// drawn with a 5 × 7 bitmap font made in code onto a 640 × 360 2D canvas laid over the game. The
// stage scales it up by the same whole-pixel factor as the scene, and nothing shifts or shakes it,
// so the text stays crisp.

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
    ":": ["     ", " ##  ", " ##  ", "     ", " ##  ", " ##  ", "     "],
    "!": ["  #  ", "  #  ", "  #  ", "  #  ", "  #  ", "     ", "  #  "],
    "?": [" ### ", "#   #", "    #", "   # ", "  #  ", "     ", "  #  "],
    "/": ["    #", "    #", "   # ", "  #  ", " #   ", "#    ", "#    "],
    // A ship, for the lives.
    "*": ["  #  ", "  #  ", " ### ", " ### ", "#####", "## ##", "#   #"],
};
const glyphWidth = 5;
const glyphHeight = 7;
// Glyphs sit one pixel apart, plus room for the outline round the whole line.
const advance = glyphWidth + 1;

// Score at top left, shield pips at top right with the lives under them as ships, message lines
// across the middle, all in 2 × 2 font pixels unless a line asks otherwise; popups use 1 × 1.
const inset = 8;
const big = 2;
const scoreDigits = 6;
const pipSize = 10;
const pipGap = 4;
// Message lines are this many frame pixels apart.
const lineGap = 12;
// Frame pixels per view pixel: the 640 × 360 frame shows the 480 × 270 view.
const frameScale = frameWidth / viewWidth;
// A popup starts this far above its kill, clear of the flash, rises this many frame pixels over its life and fades out in steps over its second half.
const popupSeconds = 0.6;
const popupLift = 10;
const popupRise = 16;
const popupFadeSteps = 3;
const popupCap = 16;

const stage = document.querySelector(".stage");
if (!stage) {throw new Error("Starwake needs a stage for its HUD.");}
const canvas = document.createElement("canvas");
canvas.width = frameWidth;
canvas.height = frameHeight;
canvas.className = "hud";
canvas.setAttribute("aria-hidden", "true");
stage.append(canvas);
/** The HUD's 640 × 360 canvas, laid over the game. */
export const hudCanvas: HTMLCanvasElement = canvas;
const context = canvas.getContext("2d");
if (!context) {throw new Error("Starwake needs a 2D canvas for its HUD.");}
const g = context;

// Popups are drawn onto this first, then onto the HUD with their fade, so overlapping outline
// pixels don't stack up their alpha.
const scratch = document.createElement("canvas");
scratch.width = 64;
scratch.height = glyphHeight + 2;
const scratchContext = scratch.getContext("2d");
if (!scratchContext) {throw new Error("Starwake needs a 2D canvas for its HUD.");}
const s = scratchContext;

interface Popup {
    text: string;
    x: number;
    y: number;
    z: number;
    born: number;
}
const popups: Popup[] = [];
// The last state drawn, so an unchanged HUD isn't redrawn.
let shown = "";

/** One centred message line, in `size` × `size` font pixels and a colour role. */
export interface HudLine {
    text: string;
    size: number;
    role: Role;
}

/** What the HUD shows besides its popups. */
export interface HudState {
    /** Whether the score, shield and lives show; the title and explore mode hide them. */
    stats: boolean;
    /** A word shown small at top left instead of the score (such as "EXPLORE"), or "" for none. */
    tag: string;
    score: number;
    shield: number;
    maxShield: number;
    lives: number;
    /** Message lines ("PAUSED", "GAME OVER") stacked round the middle of the frame. */
    lines: readonly HudLine[];
    /** How dark a fade over the view is, 0 to 1 (between stages); the HUD draws over it. */
    curtain: number;
}

/** Floats a line of text (such as "+100") up from a world point, fading out. */
export function popup(text: string, x: number, y: number, z: number): void
{
    if (popups.length >= popupCap) {popups.shift();}
    popups.push({ text, x, y, z, born: clock.play });
}

/** A copy of the floating popups, for a saved scene. */
export function savePopups(): Popup[]
{
    return structuredClone(popups);
}

/** Puts back the popups a saved scene had floating. */
export function restorePopups(saved: readonly Popup[]): void
{
    popups.splice(0, popups.length, ...structuredClone(saved));
    shown = "";
}

/** Score popups still floating. */
export function popupCount(): number
{
    return popups.length;
}

function textWidth(text: string, size: number): number
{
    return (text.length * advance - 1) * size;
}

// Draws text with its top-left corner at (x, y) in `size` × `size` font pixels, outlined one font
// pixel all round: every lit pixel first stamps a dark 3 × 3 block, then the lit pixels go on top.
function drawText(target: CanvasRenderingContext2D, text: string, x: number, y: number, size: number, fill: string): void
{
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
    target.fillStyle = color("hudOutline");
    for (const [px, py] of lit) {target.fillRect(px - size, py - size, 3 * size, 3 * size);}
    target.fillStyle = fill;
    for (const [px, py] of lit) {target.fillRect(px, py, size, size);}
}

function drawPips(shield: number, maxShield: number): void
{
    for (let i = 0; i < maxShield; i++)
    {
        const x = frameWidth - inset - pipSize - i * (pipSize + pipGap);
        g.fillStyle = color("hudOutline");
        g.fillRect(x - 1, inset - 1, pipSize + 2, pipSize + 2);
        // Pips empty from the right, like a bar running down.
        g.fillStyle = color(maxShield - 1 - i < shield ? "hudShield" : "hudShieldEmpty");
        g.fillRect(x, inset, pipSize, pipSize);
    }
}

function drawLines(lines: readonly HudLine[]): void
{
    const height = lines.reduce((sum, line, i) => sum + glyphHeight * line.size + (i > 0 ? lineGap : 0), 0);
    let y = Math.round((frameHeight - height) / 2);
    lines.forEach((line, i) =>
    {
        if (i > 0) {y += lineGap;}
        drawText(g, line.text, Math.round((frameWidth - textWidth(line.text, line.size)) / 2), y, line.size, color(line.role));
        y += glyphHeight * line.size;
    });
}

function drawPopups(time: number): void
{
    for (let i = popups.length - 1; i >= 0; i--)
    {
        const item = popups[i];
        if (!item) {continue;}
        const age = time - item.born;
        if (age >= popupSeconds || age < 0)
        {
            popups.splice(i, 1);
            continue;
        }
        const life = age / popupSeconds;
        const { x, y } = worldToScreen(item.x, item.y, item.z);
        const width = textWidth(item.text, 1) + 2;
        s.clearRect(0, 0, scratch.width, scratch.height);
        drawText(s, item.text, 1, 1, 1, color("hudPopup"));
        // Full strength for the first half, then fading out in a few hard steps.
        const fade = Math.max(0, life - 0.5) * 2;
        g.globalAlpha = 1 - Math.ceil(fade * popupFadeSteps) / (popupFadeSteps + 1);
        g.drawImage(scratch, 0, 0, width, scratch.height, Math.round(x * frameScale - width / 2), Math.round(y * frameScale - scratch.height / 2 - popupLift - life * popupRise), width, scratch.height);
        g.globalAlpha = 1;
    }
}


/** Redraws the HUD for a frame at `time` on the scene clock, if anything on it changed or moves. */
export function drawHud(state: HudState, time = clock.play): void
{
    const key = JSON.stringify(state);
    if (key === shown && popups.length === 0) {return;}
    shown = key;
    g.clearRect(0, 0, frameWidth, frameHeight);
    if (state.curtain > 0)
    {
        g.globalAlpha = state.curtain;
        g.fillStyle = color("hudCurtain");
        g.fillRect(0, 0, frameWidth, frameHeight);
        g.globalAlpha = 1;
    }
    if (state.stats)
    {
        drawText(g, String(state.score).padStart(scoreDigits, "0"), inset, inset, big, color("hudText"));
        drawPips(state.shield, state.maxShield);
        const ships = "*".repeat(state.lives);
        drawText(g, ships, frameWidth - inset - textWidth(ships, big), inset + pipSize + pipGap + big, big, color("hudShield"));
    }
    if (state.tag) {drawText(g, state.tag, inset, inset, 1, color("hudNotice"));}
    drawLines(state.lines);
    drawPopups(time);
}
