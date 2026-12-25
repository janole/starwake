import { BoxGeometry, BufferAttribute, BufferGeometry, Color, InstancedMesh, Matrix4, MeshBasicMaterial, Quaternion, Vector3 } from "three";

import type { AirShadow } from "./air-shadows.ts";
import type { EnemyKind } from "./enemy-parts.ts";
import { screenOffset } from "./enemy-parts.ts";
import { cos, hypot, sin } from "./exact.ts";
import { pixelHeight, pixelWidth, screenOffsetToWorld, snapToView, toScene } from "./iso.ts";
import type { Role } from "./palette.ts";
import { color } from "./palette.ts";
import { seeded } from "./random.ts";
import { maxRockets, rocketAmmo, stockRockets } from "./rockets.ts";
import { airAltitude } from "./world.ts";

// Rocket crates: a killed enemy sometimes leaves one in the air layer, a gunship always. It drifts
// slowly, pulls toward the ship once it's close, and flying through it restocks the rack. With the
// rack full it stays put for later. It blinks near the end of its life and then is gone. Mint teal,
// a colour no enemy fire (violet orbs, yellow venom) and no acid wears.

// Rockets a crate holds.
const crateRockets = 3;
const cap = 12;
const odds: Record<EnemyKind, number> = { drone: 0.08, bug: 0.25, turret: 0.5, gunship: 1, carrier: 0, serpent: 0, crawler: 0, whale: 0 };
// Seconds a crate lasts, and from when it blinks, this many times a second.
const lifeSeconds = 8;
const blinkFrom = 6;
const blinkRate = 5;
// Screen pixels per second it drifts, and how near (screen pixels) the ship pulls it in, how fast.
const driftSpeed = 6;
const pullReach = 40;
const pullSpeed = 150;
// How near (tiles) the ship's centre takes it, its blob shadow, and its bob and spin.
const reach = 0.3;
const shadowRadius = 0.1;
const bobHeight = 1.5;
const bobRate = 2.2;
const spinRate = 1.6;
const glowRate = 1.2;
// Crate size in game pixels: a box strapped with a pale cross on every face, a supply mark no debris has.
const side = 7;
const strap = 2;

interface Crate {
    x: number;
    y: number;
    px: number;
    py: number;
    /** Tiles per second it drifts. */
    vx: number;
    vy: number;
    age: number;
    /** Where its bob and spin start, so crates side by side don't move in step. */
    phase: number;
}

const crates: Crate[] = [];
const random = seeded(347);

// A box with straps round it each way, centred on the origin; vertex colours carry the tones.
function crateGeometry(): BufferGeometry
{
    const over = side + 0.5;
    const parts: [number, number, number, Role][] = [[side, side, side, "crateBody"], [over, strap, over, "crateBand"], [strap, over, over, "crateBand"], [over, over, strap, "crateBand"]];
    const positions: number[] = [];
    const colors: number[] = [];
    for (const [width, height, depth, role] of parts)
    {
        const box = new BoxGeometry(width * pixelWidth, height * pixelHeight, depth * pixelWidth).toNonIndexed();
        const array = box.getAttribute("position").array;
        positions.push(...array);
        const tone = new Color(color(role));
        for (let i = 0; i < array.length / 3; i++) {colors.push(tone.r, tone.g, tone.b);}
        box.dispose();
    }
    const geometry = new BufferGeometry();
    geometry.setAttribute("position", new BufferAttribute(new Float32Array(positions), 3));
    geometry.setAttribute("color", new BufferAttribute(new Float32Array(colors), 3));
    return geometry;
}

const crateMesh = new InstancedMesh(crateGeometry(), new MeshBasicMaterial({ vertexColors: true }), cap);
crateMesh.count = 0;
// Instances move every frame; a bounding sphere cached from old ones would cull new ones.
crateMesh.frustumCulled = false;
const glow = [new Color(1, 1, 1), new Color(color("crateDim"))] as const;
const tint = new Color();
for (let i = 0; i < cap; i++) {crateMesh.setColorAt(i, glow[0]);}

/** The mesh that draws the crates; add it to the scene once. */
export const crateMeshes = [crateMesh];

/** Rolls whether a killed enemy of this kind, at height `z`, leaves a crate where it showed; the oldest makes room at the cap. */
export function dropCrate(kind: EnemyKind, x: number, y: number, z: number): void
{
    const roll = random();
    const angle = random() * Math.PI * 2;
    if (roll >= odds[kind]) {return;}
    if (crates.length >= cap) {crates.shift();}
    // A ground enemy's crate rises to the air layer where the enemy shows on screen.
    const lift = screenOffsetToWorld(0, airAltitude - z);
    [x, y] = [x + lift.x, y + lift.y];
    const drift = screenOffsetToWorld(cos(angle) * driftSpeed, sin(angle) * driftSpeed);
    crates.push({ x, y, px: x, py: y, vx: drift.x, vy: drift.y, age: 0, phase: angle });
}

/**
 * Moves the crates one step and drops expired ones. While the ship is `alive`, one near it pulls
 * toward it and one it reaches restocks the rack (`collect` gets where and how many went in); with
 * the rack full they stay put.
 */
export function updateCrates(dt: number, ship: { x: number; y: number }, alive: boolean, collect: (x: number, y: number, added: number) => void): void
{
    const collecting = alive && rocketAmmo() < maxRockets;
    for (let i = crates.length - 1; i >= 0; i--)
    {
        const crate = crates[i];
        if (!crate) {continue;}
        crate.px = crate.x;
        crate.py = crate.y;
        crate.age += dt;
        if (crate.age >= lifeSeconds)
        {
            crates.splice(i, 1);
            continue;
        }
        const to = screenOffset(crate.x, crate.y, ship.x, ship.y);
        const distance = hypot(to.x, to.y);
        if (collecting && distance <= pullReach && distance > 0)
        {
            const pull = Math.min(distance, pullSpeed * dt);
            const move = screenOffsetToWorld((to.x / distance) * pull, (to.y / distance) * pull);
            crate.x += move.x;
            crate.y += move.y;
        }
        else
        {
            crate.x += crate.vx * dt;
            crate.y += crate.vy * dt;
        }
        if (collecting && hypot(ship.x - crate.x, ship.y - crate.y) <= reach)
        {
            crates.splice(i, 1);
            collect(crate.x, crate.y, stockRockets(crateRockets));
        }
    }
}

/** Removes every crate, as on a cut to a stage or the title. */
export function clearCrates(): void
{
    crates.length = 0;
}

/** Crates waiting in the air. */
export function crateCount(): number
{
    return crates.length;
}

/** A copy of the crates, for a saved scene. */
export function saveCrates(): Crate[]
{
    return structuredClone(crates);
}

/** Puts back the crates a saved scene had; a scene from before crates has none. */
export function restoreCrates(saved: readonly Crate[] | undefined): void
{
    crates.splice(0, crates.length, ...structuredClone(saved ?? []));
}

const matrix = new Matrix4();
const position = new Vector3();
const rotation = new Quaternion();
const up = new Vector3(0, 1, 0);
const one = new Vector3(1, 1, 1);

/** Poses the crates `blend` of the way through the last step, bobbing, spinning and glowing at `time`, blinking near their end, each with a blob shadow. */
export function drawCrates(blend: number, time: number, shadows: AirShadow[]): void
{
    let shown = 0;
    for (const crate of crates)
    {
        if (crate.age >= blinkFrom && Math.floor(crate.age * blinkRate * 2) % 2 === 1) {continue;}
        const x = crate.px + (crate.x - crate.px) * blend;
        const y = crate.py + (crate.y - crate.py) * blend;
        shadows.push({ x, y, radius: shadowRadius, key: crate });
        snapToView(toScene(x, y, airAltitude + bobHeight * sin(time * bobRate + crate.phase), position));
        rotation.setFromAxisAngle(up, time * spinRate + crate.phase);
        crateMesh.setMatrixAt(shown, matrix.compose(position, rotation, one));
        crateMesh.setColorAt(shown, tint.lerpColors(glow[0], glow[1], 0.5 - 0.5 * sin(time * glowRate * Math.PI * 2 + crate.phase)));
        shown++;
    }
    crateMesh.count = shown;
    crateMesh.instanceMatrix.needsUpdate = true;
    if (crateMesh.instanceColor) {crateMesh.instanceColor.needsUpdate = true;}
}
