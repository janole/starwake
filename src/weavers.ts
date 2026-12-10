import { BoxGeometry, ConeGeometry, Matrix4, Quaternion, Vector3 } from "three";

import type { AirShadow } from "./air-shadows.ts";
import type { EnemyPose, Hit, Strike } from "./enemy-parts.ts";
import { closest, merge, outside, partMeshes } from "./enemy-parts.ts";
import { topSpeed } from "./flight.ts";
import { pixelHeight, pixelWidth, screenOffsetToWorld, snapToView, toScene } from "./iso.ts";
import type { Role } from "./palette.ts";
import { toon } from "./toon.ts";
import { airAltitude } from "./world.ts";

// Weavers: fast, fragile (one bolt kills) crimson chevrons that cross the view in lines of five, snaking along one
// sine path a short gap apart and rolling hard with it. They don't shoot and don't chase; they
// fly through and on out. Shooting down a whole line pays a bonus.

const cap = 10;
const lineSize = 5;
// Screen pixels per second along the path, the sine's sideways swing in pixels, and its period.
const speed = 1.15 * topSpeed;
const swing = 22;
const period = 1.1;
// Seconds between members along the path.
const gap = 0.2;
// A weaver is dropped once it has been flying this long and is this far outside the view, or at its age limit.
const leaveMargin = 40;
const settle = 1;
const maxAge = 8;
const points = 50;
const lineBonus = 500;
const colours: readonly Role[] = ["weaverHull", "weaverHullDark", "weaverGlow"];
// In tiles: its wings span about 0.4 tiles; a little more catches a stream from either gun.
const hitRadius = 0.5;
const ramRadius = 0.25;
const rollAmount = 0.9;
const shadowRadius = 0.13;

/** One weaver on its path, as a saved scene holds it. */
export interface Weaver {
    line: number;
    x: number;
    y: number;
    px: number;
    py: number;
    angle: number;
    pangle: number;
    roll: number;
    proll: number;
    /** Seconds along the path; below 0 it hasn't entered yet. */
    t: number;
    /** Where the path starts and, per second, how far it goes and the sine's full sideways offset, in tiles. */
    ox: number;
    oy: number;
    ax: number;
    ay: number;
    bx: number;
    by: number;
}

/** A line of weavers: how many are still flying, how many were shot down, and whether one got away. */
export interface Line {
    id: number;
    left: number;
    killed: number;
    broken: boolean;
}

const weavers: Weaver[] = [];
const lines: Line[] = [];
let nextLine = 0;

// A swept-back V in scene units, nose along +X: two thin wing blades meeting at a cone nose, with
// glowing strips along their inner (trailing) edges.
const unit = pixelWidth;
const sweep = 0.96;
function wing(side: 1 | -1, chord: number, offset: number, height: number): BoxGeometry
{
    const box = new BoxGeometry(11 * unit, height * pixelHeight, chord * unit);
    box.translate(-5.5 * unit, 0, -side * offset * unit);
    return box.rotateY(side * sweep);
}
const hull = merge([wing(1, 3, 0, 1.5), wing(-1, 3, 0, 1.5), new ConeGeometry(1.5 * unit, 5 * unit, 6).rotateZ(-Math.PI / 2).translate(1.5 * unit, 0, 0)]);
const glow = merge([wing(1, 0.9, 1.6, 1.7), wing(-1, 0.9, 1.6, 1.7)]);
const parts = partMeshes(cap, [
    [hull, toon({ color: "weaverHull" })],
    [glow, toon({ color: "weaverGlow", emissive: "weaverGlow" })],
]);

/** The meshes that draw the weavers; add them to the scene once. */
export const weaverMeshes = parts.meshes;

// Moves a weaver to where its path is at its time, heading along the path and rolled with the swing.
function place(weaver: Weaver): void
{
    const w = (Math.PI * 2) / period;
    const s = Math.sin(w * weaver.t);
    weaver.x = weaver.ox + weaver.ax * weaver.t + weaver.bx * s;
    weaver.y = weaver.oy + weaver.ay * weaver.t + weaver.by * s;
    // The path's velocity on screen, from its ground velocity; the heading unsquashes the 2:1 y.
    const vx = weaver.ax + weaver.bx * w * Math.cos(w * weaver.t);
    const vy = weaver.ay + weaver.by * w * Math.cos(w * weaver.t);
    weaver.angle = Math.atan2(vx + vy, vx - vy);
    weaver.roll = -Math.cos(w * weaver.t) * rollAmount;
}

/** Sends a line of five along a straight screen heading (the ship's convention) from a point, snaking either side of it. */
export function spawnWeaverLine(pose: EnemyPose): void
{
    const angle = pose.angle ?? 0;
    const size = Math.min(lineSize, cap - weavers.length);
    if (size <= 0) {return;}
    // The screen direction of the heading, with the 2:1 y squashed back in.
    const hx = Math.cos(angle);
    const hy = Math.sin(angle) / 2;
    const h = Math.hypot(hx, hy);
    const along = screenOffsetToWorld((hx / h) * speed, (hy / h) * speed);
    const across = screenOffsetToWorld((-hy / h) * swing, (hx / h) * swing);
    const line = nextLine++;
    lines.push({ id: line, left: size, killed: 0, broken: size < lineSize });
    for (let i = 0; i < size; i++)
    {
        const weaver: Weaver = { line, x: 0, y: 0, px: 0, py: 0, angle, pangle: angle, roll: 0, proll: 0, t: -i * gap, ox: pose.x, oy: pose.y, ax: along.x, ay: along.y, bx: across.x, by: across.y };
        place(weaver);
        Object.assign(weaver, { px: weaver.x, py: weaver.y, pangle: weaver.angle, proll: weaver.roll });
        weavers.push(weaver);
    }
}

const entered = (weaver: Weaver): boolean => weaver.t >= 0;

// One member gone, killed or not: the line's bookkeeping, and the bonus for the last of a clean line.
function leave(weaver: Weaver, killed: boolean): number
{
    const index = lines.findIndex(line => line.id === weaver.line);
    const line = lines[index];
    if (!line) {return 0;}
    line.left--;
    if (killed) {line.killed++;}
    else {line.broken = true;}
    if (line.left > 0) {return 0;}
    lines.splice(index, 1);
    return line.broken ? 0 : lineBonus;
}

/** Moves every weaver along its path one step and drops those that have flown out. */
export function updateWeavers(dt: number): void
{
    for (let i = weavers.length - 1; i >= 0; i--)
    {
        const weaver = weavers[i];
        if (!weaver) {continue;}
        Object.assign(weaver, { px: weaver.x, py: weaver.y, pangle: weaver.angle, proll: weaver.roll });
        weaver.t += dt;
        place(weaver);
        if (weaver.t >= maxAge || (weaver.t > settle && outside(weaver.x, weaver.y, airAltitude) > leaveMargin))
        {
            weavers.splice(i, 1);
            leave(weaver, false);
        }
    }
}

function kill(index: number, weaver: Weaver): Hit
{
    weavers.splice(index, 1);
    const bonus = leave(weaver, true);
    return { kind: "weaver", x: weaver.x, y: weaver.y, z: airAltitude, killed: true, points, bonus, power: 0.7, colours };
}

/** The weaver a bolt's path this step crosses first; striking it brings it down. */
export function strikeWeavers(x0: number, y0: number, x1: number, y1: number): Strike | null
{
    let struck = -1;
    let first = Infinity;
    weavers.forEach((weaver, i) =>
    {
        if (!entered(weaver)) {return;}
        const { along, distance } = closest(x0, y0, x1, y1, weaver.x, weaver.y);
        if (distance <= hitRadius && along < first)
        {
            first = along;
            struck = i;
        }
    });
    const weaver = weavers[struck];
    // One hit point: every hit is a kill.
    return weaver ? { along: first, apply: () => kill(weavers.indexOf(weaver), weaver) } : null;
}

/** Destroys the first weaver touching a circle of `reach` tiles round a point, as the ship rams it. */
export function ramWeavers(x: number, y: number, reach: number): Hit | null
{
    const index = weavers.findIndex(weaver => entered(weaver) && Math.hypot(weaver.x - x, weaver.y - y) <= ramRadius + reach);
    const weaver = weavers[index];
    return weaver ? kill(index, weaver) : null;
}

/** How many weavers are alive, entered or still to enter. */
export function weaverCount(): number
{
    return weavers.length;
}

/** How many weavers show inside the view. */
export function weaversInView(): number
{
    return weavers.filter(weaver => entered(weaver) && outside(weaver.x, weaver.y, airAltitude) <= 0).length;
}

/** Removes every weaver and forgets their lines. */
export function clearWeavers(): void
{
    weavers.length = 0;
    lines.length = 0;
}

/** The weavers and their lines, for a saved scene. */
export interface SavedWeavers {
    weavers: Weaver[];
    lines: Line[];
    nextLine: number;
}

/** A copy of the weavers, for a saved scene. */
export function saveWeavers(): SavedWeavers
{
    return structuredClone({ weavers, lines, nextLine });
}

/** Puts the weavers back as a saved scene had them; a scene from before weavers has none. */
export function restoreWeavers(saved: SavedWeavers | undefined): void
{
    const copy = structuredClone(saved ?? { weavers: [], lines: [], nextLine: 0 });
    weavers.splice(0, weavers.length, ...copy.weavers);
    lines.splice(0, lines.length, ...copy.lines);
    nextLine = copy.nextLine;
}

const matrix = new Matrix4();
const position = new Vector3();
const yaw = new Quaternion();
const roll = new Quaternion();
const up = new Vector3(0, 1, 0);
const forward = new Vector3(1, 0, 0);
const one = new Vector3(1, 1, 1);

/** Poses every weaver that has entered `blend` of the way through the last step, and adds a blob shadow for each. */
export function drawWeavers(blend: number, shadows: AirShadow[]): void
{
    let shown = 0;
    for (const weaver of weavers)
    {
        if (!entered(weaver)) {continue;}
        const turn = Math.atan2(Math.sin(weaver.angle - weaver.pangle), Math.cos(weaver.angle - weaver.pangle));
        const angle = weaver.pangle + turn * blend;
        const [x, y] = [weaver.px + (weaver.x - weaver.px) * blend, weaver.py + (weaver.y - weaver.py) * blend];
        snapToView(toScene(x, y, airAltitude, position));
        shadows.push({ x, y, radius: shadowRadius, key: weaver });
        const c = Math.cos(angle);
        const s = Math.sin(angle);
        yaw.setFromAxisAngle(up, Math.atan2(c - s, c + s));
        roll.setFromAxisAngle(forward, weaver.proll + (weaver.roll - weaver.proll) * blend);
        matrix.compose(position, yaw.multiply(roll), one);
        for (const mesh of parts.meshes) {mesh.setMatrixAt(shown, matrix);}
        shown++;
    }
    for (const mesh of parts.meshes)
    {
        mesh.count = shown;
        mesh.instanceMatrix.needsUpdate = true;
    }
}
