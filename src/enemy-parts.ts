import type { BufferGeometry, MeshToonMaterial } from "three";
import { Color, InstancedBufferAttribute, InstancedMesh } from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

import { hypot } from "./exact.ts";
import { playBottom, playTop, viewWidth, worldToScreen } from "./iso.ts";
import type { Role } from "./palette.ts";
import { color } from "./palette.ts";

// What every enemy kind shares: the hit report, instanced part meshes that flash white per
// instance, and a few screen measures. Each kind's own module builds its parts from these.

/** The kinds of enemy there are: two in the air, the rooftop turret and the woods' venom bug on the ground, the stage 2 carrier, stage 3 serpent, stage 4 crawler and stage 5 hive whale bosses. */
export type EnemyKind = "drone" | "gunship" | "turret" | "bug" | "carrier" | "serpent" | "crawler" | "whale";

/** Where an enemy appears: tile position, and heading in the ship's convention (0 screen-right, clockwise). */
export interface EnemyPose {
    x: number;
    y: number;
    angle?: number;
    /** A stage boss: it never leaves and carries more hit points. */
    boss?: boolean;
}

// How much tougher the enemies are than at first: speed, fire rate and hit points all scale by it.
let toughness = 1;

/** How much tougher the enemies are than in stage 1: 1, then +20% for each loop. */
export function enemyToughness(): number
{
    return toughness;
}

/** Sets how tough the enemies are; spawned ones keep the speed and hit points they had. */
export function setEnemyToughness(value: number): void
{
    toughness = value;
}

/** What a bolt (or the ship ramming) did to the enemy it struck: where, and whether it destroyed it. */
export interface Hit {
    kind: EnemyKind;
    x: number;
    y: number;
    z: number;
    killed: boolean;
    points: number;
    /** How big the explosion is, 1 for a drone. */
    power?: number;
    /** The enemy's colours, for its debris. */
    colours: readonly Role[];
    /** Part of a stage's end boss. */
    boss?: boolean;
    /** Where a beaten boss's chain of blasts goes off, in order (tiles); a scatter round the hit if left out. */
    blasts?: readonly { x: number; y: number }[];
}

/** An enemy a bolt's path crosses, how far along the path (tiles), and what striking it does: kept apart, so only the nearest of several is struck. */
export interface Strike {
    along: number;
    apply: () => Hit;
}

/** Strikes the nearest of the enemies a bolt's path crosses, if any, and reports the hit. */
export function nearest(strikes: readonly (Strike | null)[]): Hit | null
{
    let best: Strike | null = null;
    for (const found of strikes)
    {
        if (found && (!best || found.along < best.along)) {best = found;}
    }
    return best?.apply() ?? null;
}

/** A live enemy as a homing rocket sees it: the air-layer point it shows at, how near counts as a hit (tiles), and how to hurt it by an amount, pushed along (ux, uy). */
export interface Target {
    kind: EnemyKind;
    x: number;
    y: number;
    radius: number;
    hurt: (amount: number, ux: number, uy: number) => Hit;
}

/** An enemy's gun: fires an orb from a point at a height towards the ship, turned `turn` radians on screen, at `pace` game pixels a second (the usual by default). */
export type Shoot = (x: number, y: number, z: number, targetX: number, targetY: number, turn?: number, pace?: number) => void;

/** One kind's parts: an instanced mesh per part, all posed alike, and the per-instance flash every part reads. */
export interface PartMeshes {
    meshes: InstancedMesh[];
    flashes: InstancedBufferAttribute;
}

const hitFlash = { value: new Color(color("hitFlash")) };

function flashing(material: MeshToonMaterial): MeshToonMaterial
{
    material.onBeforeCompile = shader =>
    {
        Object.assign(shader.uniforms, { hitFlash });
        shader.vertexShader = "attribute float flash;\nvarying float vFlash;\n" + shader.vertexShader.replace(
            "#include <begin_vertex>",
            "#include <begin_vertex>\nvFlash = flash;",
        );
        shader.fragmentShader = "uniform vec3 hitFlash;\nvarying float vFlash;\n" + shader.fragmentShader.replace(
            "#include <opaque_fragment>",
            "#include <opaque_fragment>\ngl_FragColor.rgb = mix(gl_FragColor.rgb, hitFlash, vFlash);",
        );
    };
    return material;
}

/** Bakes several shapes into one geometry; indexed and unindexed ones mix. */
export function merge(geometries: readonly BufferGeometry[]): BufferGeometry
{
    return mergeGeometries(geometries.map(geometry => geometry.index ? geometry.toNonIndexed() : geometry));
}

/** Instanced meshes for one kind's parts, capped at `cap` each, casting shadows, empty until drawn. */
export function partMeshes(cap: number, parts: readonly (readonly [BufferGeometry, MeshToonMaterial])[]): PartMeshes
{
    const flashes = new InstancedBufferAttribute(new Float32Array(cap), 1);
    const meshes = parts.map(([geometry, material]) =>
    {
        geometry.setAttribute("flash", flashes);
        const mesh = new InstancedMesh(geometry, flashing(material), cap);
        mesh.count = 0;
        mesh.castShadow = true;
        // Instances move every frame; a bounding sphere cached from old ones would cull new ones.
        mesh.frustumCulled = false;
        return mesh;
    });
    return { meshes, flashes };
}

/** The screen offset from one world point to another at the same height, in game pixels. */
export function screenOffset(fromX: number, fromY: number, toX: number, toY: number): { x: number; y: number }
{
    const from = worldToScreen(fromX, fromY);
    const to = worldToScreen(toX, toY);
    return { x: to.x - from.x, y: to.y - from.y };
}

/** How far outside the playable area a point at height `z` is, in game pixels; 0 or less is inside. */
export function outside(x: number, y: number, z: number): number
{
    const screen = worldToScreen(x, y, z);
    return Math.max(-screen.x, screen.x - viewWidth, playTop - screen.y, screen.y - playBottom);
}

/** How far along a path from (x0, y0) to (x1, y1) it comes closest to a point, and how close. */
export function closest(x0: number, y0: number, x1: number, y1: number, px: number, py: number): { along: number; distance: number }
{
    const dx = x1 - x0;
    const dy = y1 - y0;
    const length = hypot(dx, dy);
    if (length === 0) {return { along: 0, distance: hypot(px - x0, py - y0) };}
    const along = Math.max(0, Math.min(length, ((px - x0) * dx + (py - y0) * dy) / length));
    return { along, distance: hypot(px - x0 - (dx / length) * along, py - y0 - (dy / length) * along) };
}
