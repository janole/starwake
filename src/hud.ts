import { clock } from "./clock.ts";
import { frameHeight, frameWidth, viewWidth, worldToScreen } from "./iso.ts";
import type { Role } from "./palette.ts";
import { color } from "./palette.ts";
import { drawText, glyphHeight, textWidth } from "./pixelfont.ts";

// The heads-up display: score, shield pips, lives, centred message lines and floating score popups,
// drawn in the shared 5 × 7 bitmap font onto a 2D canvas the frame's size, laid over the game. The
// stage scales it up by the same whole-pixel factor as the scene (or, filling the window past
// whole pixels, the fill pass composites it), and nothing shifts or shakes it, so the text stays
// crisp.

// In the field guide it frames the subject instead, as a nature documentary would: letterbox bars,
// a lower-third title, the narration typed in the bottom bar and the numbers dim in the top one.

// Score at top left, shield pips at top right with the lives under them as ships and the rocket
// rack under those, a boss's name and health bar at top centre during its fight, message lines
// across the middle, all in 2 × 2 font pixels unless a line asks otherwise; popups use 1 × 1.
const inset = 8;
const big = 2;
const scoreDigits = 6;
const pipSize = 10;
const pipGap = 4;
// Message lines are this many frame pixels apart.
const lineGap = 12;
// Frame pixels per view pixel: 640 across show the 480-pixel view.
const frameScale = frameWidth / viewWidth;
// A popup starts this far above its kill, clear of the flash, rises this many frame pixels over its life and fades out in steps over its second half.
const popupSeconds = 0.6;
const popupLift = 10;
const popupRise = 16;
const popupFadeSteps = 3;
const popupCap = 16;
// The boss bar: this many segments of this many frame pixels, a pixel apart, under the boss's name,
// bracketed by end caps. Lit segments turn from pink to yellow below `bossHurt` and blink below
// `bossLow`, this many times a second.
const bossSegments = 40;
const segmentWidth = 3;
const segmentHeight = 8;
const capWidth = 2;
const emptyAlpha = 0.35;
const bossHurt = 0.66;
const bossLow = 0.15;
const lowBlink = 6;
// The WARNING band: a dark strip across the frame above the ship, ruled in pink and edged with
// hazard stripes (blocks of this size) that scroll apart; the word flips between pink and white
// in step with the siren's two tones, this many times a second.
const bandHeight = 64;
const bandAlpha = 0.65;
const bandLift = 44;
const stripeBlock = 8;
const stripeHeight = 4;
const stripeSpeed = 30;
const warningBlink = 4;
// A rocket in the rack, nose up: N nose, B body, F fin, E exhaust; drawn with a one-pixel outline.
// The rack shows a slot for each rocket a life starts with, and more icons when it holds more; an
// empty slot is the outline alone.
const rocketIcon = [
    "...N...",
    "..NNN..",
    "..NNN..",
    "..BBB..",
    "..BBB..",
    "..BBB..",
    "..BBB..",
    ".FBBBF.",
    "FFBBBFF",
    "F..E..F",
    "...E...",
];
const iconRoles: Record<string, Role> = { N: "rocketNose", B: "rocketBody", F: "rocketNose", E: "rocketExhaust" };
const iconGap = 3;
// The field guide's letterbox: bars that leave a 2.35:1 picture. The narration is wrapped to this
// many frame pixels across, its lines this far apart; the REC dot is this many frame pixels across.
const filmAspect = 2.35;
const captionWidth = 520;
const captionGap = 4;
const recSize = 4;
// The edge radar: a bar this many frame pixels thick lies on the picture's edge where an enemy that
// matters is off screen (its hull wholly out, `radarHidden` view pixels past the edge), longer and
// brighter the closer it is (full at the edge, dimmest from `radarFar` view pixels out). It blinks
// between lit (with its hot core line) and dim, slower far out and faster close in.
const radarThick = 5;
const radarShort = 20;
const radarLong = 44;
// Its picture side is bevelled this many pixels in at each end, so it reads as pressing in from outside.
const radarBevel = 2;
// It sits this many frame pixels in from the edge, clear of the CRT glass's rounded rim, and this
// far from the picture's corners.
const radarInset = 3;
const radarCorner = 12;
const radarHidden = 12;
const radarFar = 240;
const radarDim = 0.6;
const radarOff = 0.55;
const radarGlow = 0.3;
const radarGlowWidth = 2;
const radarClose = 120;
const radarBlink = { far: 2, close: 4 } as const;
const iconCells: { i: number; j: number; role: Role }[] = [];
rocketIcon.forEach((row, j) =>
{
    for (let i = 0; i < row.length; i++)
    {
        const role = iconRoles[row.charAt(i)];
        if (role) {iconCells.push({ i, j, role });}
    }
});

const stage = document.querySelector(".stage");
if (!stage) {throw new Error("Starwake needs a stage for its HUD.");}
const canvas = document.createElement("canvas");
canvas.width = frameWidth;
canvas.height = frameHeight;
canvas.className = "hud";
canvas.setAttribute("aria-hidden", "true");
stage.append(canvas);
/** The HUD's canvas, the frame's size, laid over the game. */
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

// The lower-third title is drawn onto this first, then faded onto the HUD as one.
const titleArt = document.createElement("canvas");
titleArt.width = frameWidth;
titleArt.height = 2 * glyphHeight + 2 * (glyphHeight + 2) + 4;
const titleContext = titleArt.getContext("2d");
if (!titleContext) {throw new Error("Starwake needs a 2D canvas for its HUD.");}
const t = titleContext;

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

/** The field guide's documentary frame round its subject. */
export interface FilmPanel {
    /** The lower-third title: the subject's name and habitat, and how visible it is (0 to 1). */
    name: string;
    habitat: string;
    title: number;
    /** The dim stat line in the top bar. */
    stats: string;
    /** The narrator's sentence under way, and how many of its characters are typed. */
    caption: string;
    typed: number;
    /** Whether the REC dot is lit. */
    rec: boolean;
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
    /** Rockets in the rack, the slots it always shows, and whether its empty slots flash (Z on an empty rack). */
    rockets: number;
    rocketSlots: number;
    rocketAlarm: boolean;
    /** A boss's name and how full its health bar is (0 to 1), or null outside a boss fight. */
    boss: { name: string; fill: number } | null;
    /** The WARNING before a boss: its name and seconds into the warning, or null. */
    warning: { name: string; time: number } | null;
    /** Message lines ("PAUSED", "GAME OVER") stacked round the middle of the frame. */
    lines: readonly HudLine[];
    /** How dark a fade over the view is, 0 to 1 (between stages and guide entries); the HUD draws over it. */
    curtain: number;
    /** The field guide's frame, or null outside the guide. */
    film: FilmPanel | null;
    /** Enemies that matter (gunships, a boss), as world points; any off screen gets an edge radar bar. */
    radar: readonly { x: number; y: number; z: number }[];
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

// One rack icon with its top-left corner at (x, y): a rocket in its own colours, or an empty slot
// (its outline in `rim`, dark inside).
function drawIcon(x: number, y: number, rim: Role | null): void
{
    g.fillStyle = color(rim ?? "hudOutline");
    for (const { i, j } of iconCells) {g.fillRect(x + i - 1, y + j - 1, 3, 3);}
    for (const { i, j, role } of iconCells)
    {
        g.fillStyle = color(rim ? "hudOutline" : role);
        g.fillRect(x + i, y + j, 1, 1);
    }
}

// The rack right-aligned under the lives, filling from the left; empty slots grey, or flashing.
function drawRack(top: number, rockets: number, slots: number, alarm: boolean): void
{
    const width = rocketIcon[0]?.length ?? 0;
    const shown = Math.max(rockets, slots);
    for (let i = 0; i < shown; i++)
    {
        const x = frameWidth - inset - width - (shown - 1 - i) * (width + iconGap);
        drawIcon(x, top, i < rockets ? null : alarm ? "hudTitle" : "hudDim");
    }
}

// The boss's name in small letters over a segmented bar, centred at the top; a segment is lit while
// any of its share is left. While it `fills` (through the warning) it stays pink.
function drawBossBar(name: string, fill: number, fills: boolean, time: number): void
{
    const width = bossSegments * (segmentWidth + 1) - 1;
    const left = Math.round((frameWidth - width) / 2);
    drawText(g, name, Math.round((frameWidth - textWidth(name, 1)) / 2), inset, 1, color("hudText"));
    const top = inset + glyphHeight + 3;
    g.fillStyle = color("hudOutline");
    g.fillRect(left - 2 - capWidth - 1, top - 2, width + 4 + 2 * (capWidth + 1), segmentHeight + 4);
    g.fillStyle = color("hudText");
    g.fillRect(left - 2 - capWidth, top - 1, capWidth, segmentHeight + 2);
    g.fillRect(left + width + 2, top - 1, capWidth, segmentHeight + 2);
    const health = Math.max(0, Math.min(1, fill));
    const lit = Math.ceil(health * bossSegments);
    const blinkOff = health < bossLow && Math.floor(time * lowBlink * 2) % 2 === 1;
    const litRole: Role = fills ? "hudTitle" : health < bossLow ? blinkOff ? "hudText" : "hudTitle" : health < bossHurt ? "hudNotice" : "hudTitle";
    for (let i = 0; i < bossSegments; i++)
    {
        g.globalAlpha = i < lit ? 1 : emptyAlpha;
        g.fillStyle = color(i < lit ? litRole : "hudDim");
        g.fillRect(left + i * (segmentWidth + 1), top, segmentWidth, segmentHeight);
    }
    g.globalAlpha = 1;
}

// A row of hazard stripes across the frame, scrolled `shift` pixels.
function drawStripes(top: number, shift: number): void
{
    const period = 2 * stripeBlock;
    const offset = ((Math.floor(shift) % period) + period) % period;
    g.fillStyle = color("hudOutline");
    g.fillRect(0, top, frameWidth, stripeHeight);
    g.fillStyle = color("hudNotice");
    for (let x = offset - period; x < frameWidth; x += period) {g.fillRect(x, top, stripeBlock, stripeHeight);}
}

// The WARNING band before a boss: a dark ruled strip with hazard stripes, the word flipping
// between pink and white, and the boss's name under it.
function drawWarning(name: string, time: number): void
{
    const top = Math.round((frameHeight - bandHeight) / 2) - bandLift;
    g.globalAlpha = bandAlpha;
    g.fillStyle = color("hudCurtain");
    g.fillRect(0, top, frameWidth, bandHeight);
    g.globalAlpha = 1;
    drawStripes(top, time * stripeSpeed);
    drawStripes(top + bandHeight - stripeHeight, -time * stripeSpeed);
    g.fillStyle = color("hudTitle");
    g.fillRect(0, top + stripeHeight, frameWidth, 1);
    g.fillRect(0, top + bandHeight - stripeHeight - 1, frameWidth, 1);
    const word = "WARNING";
    const flip = Math.floor(time * warningBlink * 2) % 2 === 1;
    const wordTop = top + stripeHeight + 8;
    drawText(g, word, Math.round((frameWidth - textWidth(word, 4)) / 2), wordTop, 4, color(flip ? "hudText" : "hudTitle"));
    drawText(g, name, Math.round((frameWidth - textWidth(name, 1)) / 2), wordTop + glyphHeight * 4 + 5, 1, color("hudNotice"));
}

// Splits a sentence into lines no wider than the caption, at spaces.
function wrap(text: string): string[]
{
    const lines: string[] = [];
    let line = "";
    for (const word of text.split(" "))
    {
        const next = line ? line + " " + word : word;
        if (line && textWidth(next, 1) > captionWidth)
        {
            lines.push(line);
            line = word;
        }
        else {line = next;}
    }
    if (line) {lines.push(line);}
    return lines;
}

// The narration centred in the bottom bar, laid out as the whole sentence so words never jump
// lines as they are typed, with only the typed characters drawn.
function drawCaption(caption: string, typed: number, top: number, bar: number): void
{
    const lines = wrap(caption);
    let left = typed;
    let y = top + Math.round((bar - (lines.length * (glyphHeight + captionGap) - captionGap)) / 2);
    for (const line of lines)
    {
        const shown = line.slice(0, Math.max(0, left));
        drawText(g, shown, Math.round((frameWidth - textWidth(line, 1)) / 2), y, 1, color("hudText"));
        left -= line.length + 1;
        y += glyphHeight + captionGap;
    }
}

// The subject's name over its habitat at the lower left of the picture, faded in and out as one.
function drawTitle(name: string, habitat: string, shown: number, bottom: number): void
{
    t.clearRect(0, 0, titleArt.width, titleArt.height);
    drawText(t, name, 2, 2, 2, color("hudText"));
    drawText(t, habitat, 2, 2 * glyphHeight + 8, 1, color("hudNotice"));
    g.globalAlpha = shown;
    g.drawImage(titleArt, 3 * inset - 2, bottom - titleArt.height - inset);
    g.globalAlpha = 1;
}

// The documentary frame: black bars top and bottom; in the top bar the REC dot, the dim stat line
// and the keys; the lower-third title over the picture; the typed narration in the bottom bar.
function drawFilm(film: FilmPanel): void
{
    const bar = Math.round((frameHeight - frameWidth / filmAspect) / 2);
    g.fillStyle = color("hudCurtain");
    g.fillRect(0, 0, frameWidth, bar);
    g.fillRect(0, frameHeight - bar, frameWidth, bar);
    const textTop = Math.round((bar - glyphHeight) / 2);
    if (film.rec)
    {
        g.fillStyle = color("hudRec");
        g.fillRect(inset, textTop + (glyphHeight - recSize) / 2, recSize, recSize);
    }
    drawText(g, "REC", inset + recSize + 4, textTop, 1, color("hudDim"));
    drawText(g, film.stats, inset + recSize + 4 + textWidth("REC ", 1) + inset, textTop, 1, color("hudDim"));
    const keys = "←→ BROWSE · ENTER REPLAY · ESC BACK";
    drawText(g, keys, frameWidth - inset - textWidth(keys, 1), textTop, 1, color("hudDim"));
    if (film.title > 0) {drawTitle(film.name, film.habitat, film.title, frameHeight - bar);}
    drawCaption(film.caption, film.typed, frameHeight - bar, bar);
}

type Edge = "left" | "right" | "top" | "bottom";

// Fills a rectangle given along an edge of the picture (from `along`, `length` long) and in from it
// (from `depth`, `thick` deep, depth 0 being the radar's inset line).
function fillAtEdge(edge: Edge, band: { top: number; bottom: number }, along: number, length: number, depth: number, thick: number): void
{
    const inner = radarInset + depth;
    if (edge === "left") {g.fillRect(inner, along, thick, length);}
    else if (edge === "right") {g.fillRect(frameWidth - inner - thick, along, thick, length);}
    else if (edge === "top") {g.fillRect(along, band.top + inner, length, thick);}
    else {g.fillRect(along, band.bottom - inner - thick, length, thick);}
}

// One radar bar: a dark rim, the red bar bevelled on its picture side, the hot core line along
// that side while lit, and a soft glow into the picture.
function drawRadarBar(edge: Edge, band: { top: number; bottom: number }, along: number, length: number, strength: number, lit: boolean): void
{
    const bevel = (row: number): number => Math.round((row * radarBevel) / (radarThick - 1));
    g.globalAlpha = strength;
    g.fillStyle = color("hudOutline");
    for (let row = -1; row <= radarThick; row++)
    {
        const cut = bevel(Math.max(0, Math.min(radarThick - 1, row)));
        fillAtEdge(edge, band, along + cut - 1, length - 2 * cut + 2, row, 1);
    }
    g.globalAlpha = strength * (lit ? 1 : radarOff);
    g.fillStyle = color("hudRadar");
    for (let row = 0; row < radarThick; row++) {fillAtEdge(edge, band, along + bevel(row), length - 2 * bevel(row), row, 1);}
    if (lit)
    {
        const cut = bevel(radarThick - 1);
        g.fillStyle = color("hudRadarCore");
        fillAtEdge(edge, band, along + cut, length - 2 * cut, radarThick - 1, 1);
    }
    g.globalAlpha = strength * radarGlow;
    g.fillStyle = color("hudRadar");
    const cut = bevel(radarThick - 1);
    fillAtEdge(edge, band, along + cut, length - 2 * cut, radarThick + 1, radarGlowWidth);
    g.globalAlpha = 1;
}

// A red bar on the picture's edge for each enemy off it, where the line from the picture's centre
// to it crosses the edge. Only in a run that shows its stats, and in the field guide (inside the
// letterbox); drawn under the score and the boss bar.
function drawRadar({ radar: points, stats, film }: HudState, time: number): void
{
    if (!stats && !film) {return;}
    const bar = film ? Math.round((frameHeight - frameWidth / filmAspect) / 2) : 0;
    const band = { top: bar, bottom: frameHeight - bar };
    const [cx, cy] = [frameWidth / 2, (band.top + band.bottom) / 2];
    for (const point of points)
    {
        const screen = worldToScreen(point.x, point.y, point.z);
        const [px, py] = [screen.x * frameScale, screen.y * frameScale];
        const out = Math.max(-px, px - frameWidth, band.top - py, py - band.bottom) / frameScale;
        if (out <= radarHidden) {continue;}
        const near = 1 - Math.min(1, (out - radarHidden) / (radarFar - radarHidden));
        const [dx, dy] = [px - cx, py - cy];
        const across = dx === 0 ? Infinity : cx / Math.abs(dx);
        const upDown = dy === 0 ? Infinity : (cy - band.top) / Math.abs(dy);
        const side = across < upDown;
        const scale = Math.min(across, upDown);
        const edge: Edge = side ? dx < 0 ? "left" : "right" : dy < 0 ? "top" : "bottom";
        const length = Math.round(radarShort + (radarLong - radarShort) * near);
        const [from, to, centre] = side ? [band.top, band.bottom, cy + dy * scale] : [0, frameWidth, cx + dx * scale];
        const along = Math.round(Math.max(from + radarCorner, Math.min(to - radarCorner - length, centre - length / 2)));
        const blink = out < radarClose ? radarBlink.close : radarBlink.far;
        drawRadarBar(edge, band, along, length, radarDim + (1 - radarDim) * near, Math.floor(time * blink * 2) % 2 === 0);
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
        // A popup a key made between steps is born a little after the blended draw time; it counts as
        // new. Only one far in the future (the clock went back) goes.
        const age = Math.max(0, time - item.born);
        if (age >= popupSeconds || item.born - time > popupSeconds)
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
    // The frame's height follows the window; a new height clears the canvas, so draw it all again.
    if (canvas.height !== frameHeight)
    {
        canvas.height = frameHeight;
        shown = "";
    }
    const key = JSON.stringify(state);
    if (key === shown && popups.length === 0 && state.radar.length === 0) {return;}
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
        const shipsTop = inset + pipSize + pipGap + big;
        drawText(g, ships, frameWidth - inset - textWidth(ships, big), shipsTop, big, color("hudShield"));
        drawRack(shipsTop + glyphHeight * big + pipGap + 1, state.rockets, state.rocketSlots, state.rocketAlarm);
    }
    if (state.film) {drawFilm(state.film);}
    drawRadar(state, time);
    if (state.tag) {drawText(g, state.tag, inset, inset, 1, color("hudNotice"));}
    if (state.stats && state.boss) {drawBossBar(state.boss.name, state.boss.fill, state.warning !== null, time);}
    if (state.stats && state.warning) {drawWarning(state.warning.name, state.warning.time);}
    drawLines(state.lines);
    drawPopups(time);
}
