import { clock } from "./clock.ts";
import { frameHeight, frameWidth, hudTop, isPortrait, playBottom, playCentre, playTop, viewWidth, worldToScreen } from "./iso.ts";
import type { Credit, CrtLines, WatchBar } from "./legend.ts";
import { drawCredit, drawCrtLines, drawWatchBar } from "./legend.ts";
import type { Role } from "./palette.ts";
import { color } from "./palette.ts";
import { drawText, glyphHeight, textWidth, wrapText } from "./pixelfont.ts";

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
let inset = 8;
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
// The band behind the message lines over a fight: steps this high from this far outside the lines,
// each darkening by this much.
const linesBandPad = 20;
const linesBandStep = 4;
const linesBandSteps = 3;
const linesBandAlpha = 0.2;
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
// Landscape letterbox aspect ratio.
const filmAspect = 2.35;
/** Space for four double-size caption lines above the touch menu, in game pixels. */
export const portraitCaptionHeight = 72;
const captionGap = 4;
const recSize = 4;
// The edge radar: a soft red halo round each enemy that matters while it is off screen, centred on
// the enemy itself (held at most `glowReach` of its radius outside the picture), so its inner rim
// shows as a rounded glow on the edge. It grows and brightens as the enemy comes closer (fullest at
// the edge, dimmest from `glowFar` view pixels out), breathes `glowBreath` of its strength this many
// times a second, eases in over the first `glowEase` view pixels out and fades over `glowFade`
// seconds, in and out, so it dies away once the enemy is back or gone.
const glowRadius = { far: 90, near: 140 } as const;
const glowReach = 0.3;
const glowFar = 240;
const glowDim = 0.6;
const glowAlpha = 0.85;
const glowEase = 16;
const glowFade = 0.35;
const glowBreath = 0.15;
const glowRate = 1.5;
// The heat bar under the ship, in frame pixels: its size (larger upright, for a phone) and how far its
// top lies below the ship's middle, clear of the hull. Its pale rim sets it off from lit windows. It
// fills as the heat spoils the aim, from yellow over orange to red.
const heatSize = { landscape: { width: 24, height: 3 }, portrait: { width: 30, height: 4 } } as const;
const heatDrop = 22;
const heatRoles: readonly Role[] = ["hudNotice", "heatOrange", "hudRec"];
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
// Where the `field` lines were drawn, and the parts a tap picks.
let field: DOMRect | null = null;
let taps: { key: string; box: DOMRect }[] = [];

/** Where the message lines to type in are, in shares of the HUD's width and height, or null without any. */
export function fieldBox(): DOMRect | null
{
    return field && new DOMRect(field.x / frameWidth, field.y / frameHeight, field.width / frameWidth, field.height / frameHeight);
}

/** What a tap at a frame point picks: the key of the message line part drawn there, or null. */
export function tapAt(x: number, y: number): string | null
{
    return taps.find(({ box }) => x >= box.left && x < box.right && y >= box.top && y < box.bottom)?.key ?? null;
}

/** A piece of a message line in its own colour role; `lit` turns it to dark on a gold plate, and a tap on it picks `tap`. */
export interface HudPart {
    text: string;
    role: Role;
    lit?: boolean;
    tap?: string | undefined;
}

/** One centred message line, in `size` × `size` font pixels and a colour role, `gap` frame pixels under the one before (12 unless set); `parts` colour pieces of the text in turn, their texts making up `text`; `field` lines make up the box a tap types in; a tap this `pad` above or below still picks a part. */
export interface HudLine {
    text: string;
    size: number;
    role: Role;
    gap?: number;
    parts?: readonly HudPart[];
    field?: boolean;
    pad?: number;
}

/** The field guide's documentary frame round its subject. */
export interface FilmPanel {
    /** The lower-third title: the subject's name and habitat, and how visible it is (0 to 1). */
    name: string;
    habitat: string;
    title: number;
    group: string;
    stats: string;
    /** The narrator's sentence under way, and how many of its characters are typed. */
    caption: string;
    typed: number;
    /** Whether the REC dot is lit. */
    rec: boolean;
    showKeys: boolean;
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
    /** The heat bar: where the ship is in the view (game pixels) and how full it is (0 to 1), or null while the guns aim true. */
    heat: { x: number; y: number; level: number } | null;
    /** A boss's name and how full its health bar is (0 to 1), or null outside a boss fight. */
    boss: { name: string; fill: number } | null;
    /** The WARNING before a boss: its name and seconds into the warning, or null. */
    warning: { name: string; time: number } | null;
    /** Message lines ("PAUSED", "GAME OVER") stacked round the middle of the frame. */
    lines: readonly HudLine[];
    /** Whether a dark band across the frame sets the lines off from a fight behind them. */
    band: boolean;
    /** How dark a fade over the view is, 0 to 1 (between stages and guide entries); the HUD draws over it. */
    curtain: number;
    /** The field guide's frame, or null outside the guide. */
    film: FilmPanel | null;
    /** Enemies that matter (gunships, a boss), as world points with a key that stays the same for each; any off screen glows red round the edge. */
    radar: readonly { key: unknown; x: number; y: number; z: number }[];
    /** The title's and pause's two lines (the links on top, the controls at the bottom), or null to leave them off. */
    crt: CrtLines | null;
    /** Whose run is being watched and the keys for it, or null. */
    watch: WatchBar | null;
    /** Whose run plays behind the title, or null. */
    credit: Credit | null;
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
        g.fillRect(x - 1, hudTop - 1, pipSize + 2, pipSize + 2);
        // Pips empty from the right, like a bar running down.
        g.fillStyle = color(maxShield - 1 - i < shield ? "hudShield" : "hudShieldEmpty");
        g.fillRect(x, hudTop, pipSize, pipSize);
    }
}

/** Draws a rack rocket, or an empty slot outlined in the supplied colour. */
export function drawRocketIcon(target: CanvasRenderingContext2D, x: number, y: number, rim: Role | null = null): void
{
    target.fillStyle = color(rim ?? "hudOutline");
    for (const { i, j } of iconCells) {target.fillRect(x + i - 1, y + j - 1, 3, 3);}
    for (const { i, j, role } of iconCells)
    {
        target.fillStyle = color(rim ? "hudOutline" : role);
        target.fillRect(x + i, y + j, 1, 1);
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
        drawRocketIcon(g, x, top, i < rockets ? null : alarm ? "hudTitle" : "hudDim");
    }
}

// The heat bar centred under the ship, kept inside the picture.
function drawHeat(heat: HudState["heat"]): void
{
    if (!heat) {return;}
    const { x, y, level } = heat;
    const { width, height } = heatSize[isPortrait() ? "portrait" : "landscape"];
    const left = Math.round(x * frameScale - width / 2);
    const top = Math.min(Math.round(y * frameScale) + heatDrop, Math.round(playBottom * frameScale) - height - 3);
    g.fillStyle = color("hudOutline");
    g.fillRect(left - 3, top - 3, width + 6, height + 6);
    g.fillStyle = color("hudText");
    g.fillRect(left - 2, top - 2, width + 4, height + 4);
    g.fillStyle = color("hudOutline");
    g.fillRect(left - 1, top - 1, width + 2, height + 2);
    g.fillRect(left, top, width, height);
    g.fillStyle = color(heatRoles[Math.min(heatRoles.length - 1, Math.floor(level * heatRoles.length))] ?? "hudRec");
    g.fillRect(left, top, Math.max(1, Math.round(level * width)), height);
}

// The boss's name in small letters over a segmented bar, centred at the top; a segment is lit while
// any of its share is left. While it `fills` (through the warning) it stays pink.
function drawBossBar(name: string, fill: number, fills: boolean, time: number): void
{
    const width = bossSegments * (segmentWidth + 1) - 1;
    const left = Math.round((frameWidth - width) / 2);
    drawText(g, name, Math.round((frameWidth - textWidth(name, 1)) / 2), hudTop, 1, color("hudText"));
    const top = hudTop + glyphHeight + 3;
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
    const top = Math.round(playCentre * frameScale - bandHeight / 2) - bandLift;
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

// The narration centred in the bottom bar, laid out as the whole sentence so words never jump
// lines as they are typed, with only the typed characters drawn.
function drawCaption(caption: string, typed: number, top: number, bar: number): void
{
    const size = isPortrait() ? 2 : 1;
    const lines = wrapText(caption, isPortrait() ? frameWidth - 2 * inset : 520, size);
    const lineHeight = (glyphHeight + captionGap) * size;
    let left = typed;
    let y = top + Math.round((bar - (lines.length * lineHeight - captionGap * size)) / 2);
    for (const line of lines)
    {
        const shown = line.slice(0, Math.max(0, left));
        drawText(g, shown, Math.round((frameWidth - textWidth(line, size)) / 2), y, size, color("hudText"));
        left -= line.length + 1;
        y += lineHeight;
    }
}

// The subject's name over its habitat at the lower left of the picture, faded in and out as one.
function drawTitle(name: string, habitat: string, shown: number, bottom: number): void
{
    t.clearRect(0, 0, titleArt.width, titleArt.height);
    drawText(t, name, 2, 2, 2, color("hudText"));
    drawText(t, habitat, 2, 2 * glyphHeight + 8, 1, color("hudNotice"));
    g.globalAlpha = shown;
    g.drawImage(titleArt, (isPortrait() ? inset : 3 * inset) - 2, bottom - titleArt.height - inset);
    g.globalAlpha = 1;
}

// Keep the picture and its radar between the same two bars.
function filmBounds()
{
    if (isPortrait()) {return { top: Math.round(playTop * frameScale), bottom: Math.round(playBottom * frameScale) };}
    const bar = Math.round((frameHeight - frameWidth / filmAspect) / 2);
    return { top: bar, bottom: frameHeight - bar };
}

function drawFilm(film: FilmPanel): void
{
    const { top, bottom } = filmBounds();
    g.fillStyle = color("hudCurtain");
    g.fillRect(0, 0, frameWidth, top);
    g.fillRect(0, bottom, frameWidth, frameHeight - bottom);
    const textTop = isPortrait() ? hudTop + 6 : Math.round((top - glyphHeight) / 2);
    if (film.rec)
    {
        g.fillStyle = color("hudRec");
        g.fillRect(inset, textTop + (glyphHeight - recSize) / 2, recSize, recSize);
    }
    drawText(g, "REC", inset + recSize + 4, textTop, 1, color("hudDim"));
    const { group, stats } = film;
    if (isPortrait())
    {
        drawText(g, group, frameWidth - inset - textWidth(group, 2), textTop - 3, 2, color("hudNotice"));
        drawText(g, stats, inset, textTop + 22, 1, color("hudDim"));
    }
    else
    {
        drawText(g, group + " · " + stats, inset + recSize + 4 + textWidth("REC ", 1) + inset, textTop, 1, color("hudDim"));
        const keys = "←→ BROWSE · ENTER REPLAY · ESC BACK";
        if (film.showKeys) {drawText(g, keys, frameWidth - inset - textWidth(keys, 1), textTop, 1, color("hudDim"));}
    }
    if (film.title > 0) {drawTitle(film.name, film.habitat, film.title, bottom);}
    drawCaption(film.caption, film.typed, bottom, isPortrait() ? portraitCaptionHeight * frameScale : top);
}

interface Glow {
    x: number;
    y: number;
    z: number;
    /** How strong it is now, easing towards how strong it should be. */
    shown: number;
}
const glows = new Map<unknown, Glow>();
let glowTime = 0;

// Eases each enemy's halo towards its strength off screen (none in view), keeping a halo whose
// enemy is gone fading where it was last seen. `top` and `bottom` bound the picture in frame pixels.
function updateGlows(radar: HudState["radar"], time: number, top: number, bottom: number): void
{
    const dt = Math.max(0, Math.min(0.1, time - glowTime));
    glowTime = time;
    const seen = new Set<unknown>();
    for (const { key, x, y, z } of radar)
    {
        seen.add(key);
        const glow = glows.get(key) ?? { x, y, z, shown: 0 };
        Object.assign(glow, { x, y, z });
        glows.set(key, glow);
    }
    for (const [key, glow] of glows)
    {
        const screen = worldToScreen(glow.x, glow.y, glow.z);
        const out = Math.max(-screen.x, screen.x - viewWidth, top / frameScale - screen.y, screen.y - bottom / frameScale);
        const near = 1 - Math.min(1, Math.max(0, out) / glowFar);
        const wanted = seen.has(key) ? Math.min(1, Math.max(0, out) / glowEase) * (glowDim + (1 - glowDim) * near) : 0;
        const step = dt / glowFade;
        glow.shown += Math.max(-step, Math.min(step, wanted - glow.shown));
        if (glow.shown <= 0 && !seen.has(key)) {glows.delete(key);}
    }
}

// A soft red halo for each enemy off screen, round where it is, clipped to the picture. Only in a
// run that shows its stats, and in the field guide (inside the letterbox); under the score and bars.
// In a portrait run the picture runs on behind the thumb controls to the screen's real bottom.
function drawRadar(state: HudState, time: number): void
{
    const { top, bottom } = state.film ? filmBounds() : { top: playTop * frameScale, bottom: isPortrait() ? frameHeight : playBottom * frameScale };
    updateGlows(state.radar, time, top, bottom);
    if (!state.stats && !state.film) {return;}
    const breath = 1 - glowBreath * (0.5 + 0.5 * Math.sin(time * glowRate * 2 * Math.PI));
    g.save();
    g.beginPath();
    g.rect(0, top, frameWidth, bottom - top);
    g.clip();
    for (const glow of glows.values())
    {
        if (glow.shown <= 0) {continue;}
        const screen = worldToScreen(glow.x, glow.y, glow.z);
        const out = Math.max(-screen.x, screen.x - viewWidth, top / frameScale - screen.y, screen.y - bottom / frameScale);
        const near = 1 - Math.min(1, Math.max(0, out) / glowFar);
        const radius = (glowRadius.far + (glowRadius.near - glowRadius.far) * near) * frameScale * (isPortrait() ? 0.5 : 1);
        const reach = radius * glowReach;
        const x = Math.max(-reach, Math.min(frameWidth + reach, screen.x * frameScale));
        const y = Math.max(top - reach, Math.min(bottom + reach, screen.y * frameScale));
        const halo = g.createRadialGradient(x, y, 0, x, y, radius);
        const alpha = glow.shown * breath * glowAlpha;
        const red = color("hudRadar");
        halo.addColorStop(0, rgba(red, alpha));
        halo.addColorStop(0.4, rgba(red, alpha * 0.65));
        halo.addColorStop(0.7, rgba(red, alpha * 0.25));
        halo.addColorStop(1, rgba(red, 0));
        g.fillStyle = halo;
        g.fillRect(x - radius, y - radius, 2 * radius, 2 * radius);
    }
    g.restore();
}

// A palette colour ("#rrggbb") at an alpha, for a gradient stop.
function rgba(hex: string, alpha: number): string
{
    const value = Number.parseInt(hex.slice(1), 16);
    return `rgba(${String(value >> 16)}, ${String((value >> 8) & 255)}, ${String(value & 255)}, ${String(alpha)})`;
}

// The band behind the message lines, from their top to their bottom, in steps to its full dark.
function drawLinesBand(top: number, height: number): void
{
    g.fillStyle = color("hudCurtain");
    for (let i = 1; i <= linesBandSteps; i++)
    {
        const out = linesBandPad - i * linesBandStep;
        g.globalAlpha = linesBandAlpha;
        g.fillRect(0, top - out, frameWidth, height + 2 * out);
    }
    g.globalAlpha = 1;
}

function drawLines(lines: readonly HudLine[], band: boolean): void
{
    const height = lines.reduce((sum, line, i) => sum + glyphHeight * line.size + (i > 0 ? line.gap ?? lineGap : 0), 0);
    let y = Math.round(playCentre * frameScale - height / 2);
    if (band) {drawLinesBand(y, height);}
    field = null;
    taps = [];
    lines.forEach((line, i) =>
    {
        if (i > 0) {y += line.gap ?? lineGap;}
        let x = Math.round((frameWidth - textWidth(line.text, line.size)) / 2);
        const parts: readonly HudPart[] = line.parts ?? [{ text: line.text, role: line.role }];
        for (const part of parts)
        {
            const width = textWidth(part.text, line.size) + line.size;
            if (part.lit)
            {
                g.fillStyle = color("hudNotice");
                g.fillRect(x - line.size, y - line.size, width + line.size, (glyphHeight + 2) * line.size);
            }
            drawText(g, part.text, x, y, line.size, color(part.lit ? "hudOutline" : part.role), !part.lit);
            if (part.tap) {taps.push({ key: part.tap, box: new DOMRect(x, y - (line.pad ?? 0), width, glyphHeight * line.size + 2 * (line.pad ?? 0)) });}
            x += width;
        }
        if (line.field)
        {
            const width = textWidth(line.text, line.size);
            const top = field ? field.y : y;
            field = new DOMRect((frameWidth - width) / 2, top, width, y + glyphHeight * line.size - top);
        }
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


function resizeHud(): void
{
    // Resizing clears the canvas, invalidating even a static HUD.
    if (canvas.width !== frameWidth || canvas.height !== frameHeight)
    {
        inset = frameHeight > frameWidth ? 18 : 8;
        canvas.width = frameWidth;
        canvas.height = frameHeight;
        shown = "";
    }
}

/** Redraws the HUD for a frame at `time` on the scene clock, if anything on it changed or moves. */
export function drawHud(state: HudState, time = clock.play): void
{
    resizeHud();
    const key = JSON.stringify({ ...state, hudTop, playBottom, radar: null });
    if (key === shown && popups.length === 0 && state.radar.length === 0 && glows.size === 0) {return;}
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
        drawHeat(state.heat);
        drawText(g, String(state.score).padStart(scoreDigits, "0"), inset, hudTop, isPortrait() && state.score >= 1_000_000 ? 1 : big, color("hudText"));
        drawPips(state.shield, state.maxShield);
        const ships = "*".repeat(state.lives);
        const shipsTop = hudTop + pipSize + pipGap + big;
        drawText(g, ships, frameWidth - inset - textWidth(ships, big), shipsTop, big, color("hudShield"));
        drawRack(shipsTop + glyphHeight * big + pipGap + 1, state.rockets, state.rocketSlots, state.rocketAlarm);
    }
    if (state.film) {drawFilm(state.film);}
    drawRadar(state, time);
    if (state.tag) {drawText(g, state.tag, inset, hudTop, 1, color("hudNotice"));}
    if (state.stats && state.boss) {drawBossBar(state.boss.name, state.boss.fill, state.warning !== null, time);}
    if (state.stats && state.warning) {drawWarning(state.warning.name, state.warning.time);}
    drawCrtLines(g, state.crt);
    drawWatchBar(g, state.watch);
    drawCredit(g, state.credit);
    drawLines(state.lines, state.band);
    drawPopups(time);
}
