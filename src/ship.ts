import type { Material, MeshToonMaterial } from "three";
import { BackSide, Color, CylinderGeometry, ExtrudeGeometry, Group, Mesh, MeshBasicMaterial, Shape as Outline, SphereGeometry, Vector2 } from "three";

import { atan2, cos, sin } from "./exact.ts";
import type { WorldPoint } from "./iso.ts";
import { frameHeight, frameWidth, margin, pixelHeight, pixelWidth, snapToView, toScene } from "./iso.ts";
import { color } from "./palette.ts";
import { toon } from "./toon.ts";

// The ship is a handful of solid shapes in ship units (nose at +x, right wing at +y, up at +z,
// length 1), built into meshes once and posed every frame.

/** The flying ship: position in tile units, altitude in game pixels, heading and bank. */
export interface Ship {
    x: number;
    y: number;
    altitude: number;
    /** Where the nose points on screen: 0 is screen-right, growing clockwise, ignoring the 2:1 squash. */
    angle: number;
    /** -1 banks fully left, 0 flies level, 1 banks fully right; a turn's lean overshoots a little. */
    bank: number;
    /** How fast the bank is changing, per second. */
    bankRate: number;
}

type Part = "hull" | "wing" | "hullDark" | "canopy" | "trim" | "glow";

type Shape =
    | { kind: "ellipsoid"; part: Part; c: [number, number, number]; r: [number, number, number] }
    | { kind: "plate"; part: Part; poly: [number, number][]; z0: number; z1: number }
    | { kind: "fin"; part: Part; poly: [number, number][]; y0: number; y1: number }
    | { kind: "tube"; part: Part; c: [number, number, number]; radius: number; length: number };

const wing: [number, number][] = [[0.1, 0.06], [-0.27, 0.47], [-0.37, 0.47], [-0.3, 0.06]];
const wingTip: [number, number][] = [[-0.22, 0.4], [-0.27, 0.47], [-0.37, 0.47], [-0.355, 0.4]];
const fin: [number, number][] = [[-0.2, 0.02], [-0.43, 0.02], [-0.47, 0.19], [-0.39, 0.19]];
const mirror = (poly: [number, number][]): [number, number][] => poly.map(([x, y]) => [x, -y]);

const shapes: Shape[] = [
    { kind: "plate", part: "wing", poly: wing, z0: -0.025, z1: 0.012 },
    { kind: "plate", part: "wing", poly: mirror(wing), z0: -0.025, z1: 0.012 },
    { kind: "plate", part: "trim", poly: wingTip, z0: -0.03, z1: 0.018 },
    { kind: "plate", part: "trim", poly: mirror(wingTip), z0: -0.03, z1: 0.018 },
    { kind: "tube", part: "hullDark", c: [-0.34, 0.13, -0.005], radius: 0.055, length: 0.28 },
    { kind: "tube", part: "hullDark", c: [-0.34, -0.13, -0.005], radius: 0.055, length: 0.28 },
    { kind: "tube", part: "glow", c: [-0.485, 0.13, -0.005], radius: 0.038, length: 0.03 },
    { kind: "tube", part: "glow", c: [-0.485, -0.13, -0.005], radius: 0.038, length: 0.03 },
    { kind: "ellipsoid", part: "hull", c: [0.02, 0, 0], r: [0.48, 0.105, 0.08] },
    { kind: "ellipsoid", part: "hull", c: [-0.08, 0, 0.035], r: [0.3, 0.085, 0.06] },
    { kind: "fin", part: "hullDark", poly: fin, y0: 0.105, y1: 0.125 },
    { kind: "fin", part: "hullDark", poly: fin, y0: -0.125, y1: -0.105 },
    { kind: "ellipsoid", part: "canopy", c: [0.14, 0, 0.065], r: [0.14, 0.05, 0.048] },
];

// Ship length in game pixels.
const length = 26;
// How far a bank rolls the ship, in radians.
const bankRoll = 0.4;

// Ship units: x forward, y right, z up. Three: X forward, Y up, Z = ship y.
function shapeMesh(shape: Shape, material: Material): Mesh
{
    if (shape.kind === "ellipsoid")
    {
        const mesh = new Mesh(new SphereGeometry(1, 24, 16), material);
        mesh.scale.set(shape.r[0], shape.r[2], shape.r[1]);
        mesh.position.set(shape.c[0], shape.c[2], shape.c[1]);
        return mesh;
    }
    if (shape.kind === "tube")
    {
        const mesh = new Mesh(new CylinderGeometry(shape.radius, shape.radius * 0.9, shape.length, 16), material);
        mesh.rotation.z = Math.PI / 2;
        mesh.position.set(shape.c[0], shape.c[2], shape.c[1]);
        return mesh;
    }
    const outline = new Outline(shape.poly.map(([a, b]) => new Vector2(a, b)));
    if (shape.kind === "plate")
    {
        const mesh = new Mesh(new ExtrudeGeometry(outline, { depth: shape.z1 - shape.z0, bevelEnabled: false }), material);
        // The outline lies in (X, Z); the extrusion runs down from z1.
        mesh.rotation.x = Math.PI / 2;
        mesh.position.y = shape.z1;
        return mesh;
    }
    const mesh = new Mesh(new ExtrudeGeometry(outline, { depth: shape.y1 - shape.y0, bevelEnabled: false }), material);
    mesh.position.z = shape.y0;
    return mesh;
}

// The wing tips hold the guns; sustained fire heats the wings like forged iron, from the tips
// inwards. Each point's temperature is the guns' heat less its distance from the tip, banded
// and coloured through dull red, red and orange to white, fading the metal's own colour as it
// rises; cold metal is untouched.
const heat = { value: 0 };
const heatRamp = { value: (["heatDull", "heatRed", "heatOrange", "heatWhite"] as const).map(role => new Color(color(role))) };
// Wing span in ship units, root to tip, for the distance from the tip.
const root = 0.06;
const tip = 0.47;

// A hit flashes the whole ship white: every ship material mixes towards the flash colour.
const flash = { value: 0 };
const flashTone = { value: new Color(color("hitFlash")) };

function forge(fragmentShader: string): string
{
    return "uniform float heat;\nuniform vec3 heatRamp[4];\nvarying float vSpan;\n" + fragmentShader.replace(
        "#include <emissivemap_fragment>",
        `#include <emissivemap_fragment>
        float fromTip = clamp((${tip.toFixed(2)} - vSpan) / ${(tip - root).toFixed(2)}, 0.0, 1.0);
        // Eight bands from cold to white-hot, for the pixel look.
        float t = floor(clamp(heat * 1.4 - fromTip * 1.1, 0.0, 1.0) * 8.0) / 8.0 * 4.0;
        // Hot metal loses its own colour to the glow, so the glow doesn't bleach it white.
        diffuseColor.rgb *= 1.0 - min(1.0, t * 0.4);
        vec3 glow = t < 1.0 ? heatRamp[0] * t
            : t < 2.0 ? mix(heatRamp[0], heatRamp[1], t - 1.0)
            : t < 3.0 ? mix(heatRamp[1], heatRamp[2], t - 2.0)
            : mix(heatRamp[2], heatRamp[3], t - 3.0);
        totalEmissiveRadiance += glow;`,
    );
}

// Makes a material flash with the ship; `forged` ones also glow with the guns' heat.
function shipMaterial(material: MeshToonMaterial, forged = false): MeshToonMaterial
{
    material.onBeforeCompile = shader =>
    {
        Object.assign(shader.uniforms, { heat, heatRamp, shipFlash: flash, shipFlashTone: flashTone });
        if (forged)
        {
            // Plate outlines lie in the geometry's (x, y): y is the span.
            shader.vertexShader = "varying float vSpan;\n" + shader.vertexShader.replace(
                "#include <begin_vertex>",
                "#include <begin_vertex>\nvSpan = abs(position.y);",
            );
            shader.fragmentShader = forge(shader.fragmentShader);
        }
        shader.fragmentShader = "uniform float shipFlash;\nuniform vec3 shipFlashTone;\n" + shader.fragmentShader.replace(
            "#include <opaque_fragment>",
            "#include <opaque_fragment>\ngl_FragColor.rgb = mix(gl_FragColor.rgb, shipFlashTone, shipFlash);",
        );
    };
    // The two variants share one compile hook, so the cache key tells them apart.
    material.customProgramCacheKey = () => forged ? "ship-forged" : "ship";
    return material;
}

// One texel of the rendered frame in clip space; it follows the frame's height.
const rimTexel = { value: new Vector2() };

// A dark rim one texel wide round the ship, so it reads over every ground: each part again, back
// faces only, pushed out along its normals in screen space by a texel of the rendered frame.
function rimMaterial(): MeshBasicMaterial
{
    const material = new MeshBasicMaterial({ color: color("airOutline"), side: BackSide });
    material.onBeforeCompile = shader =>
    {
        shader.uniforms.rimTexel = rimTexel;
        shader.vertexShader = "uniform vec2 rimTexel;\n" + shader.vertexShader.replace(
            "#include <project_vertex>",
            `#include <project_vertex>
            vec2 rimNormal = (normalMatrix * normal).xy;
            gl_Position.xy += normalize(rimNormal + vec2(1e-6)) * rimTexel * gl_Position.w;`,
        );
    };
    return material;
}

// Short bursts stay cold; the glow starts past this much heat.
const glowFrom = 0.2;

/** Builds the ship model; pose it each frame with `poseShip`. */
export function buildShip(): Group
{
    const materials: Record<Part, Material> = {
        hull: shipMaterial(toon({ color: "hull" })),
        wing: shipMaterial(toon({ color: "hull" }), true),
        hullDark: shipMaterial(toon({ color: "hullDark" })),
        canopy: shipMaterial(toon({ color: "canopy", emissive: "canopyGlow" })),
        trim: shipMaterial(toon({ color: "wingTrim" }), true),
        glow: shipMaterial(toon({ color: "engineHot", emissive: "engine", emissiveIntensity: 1.2 })),
    };
    const rim = rimMaterial();
    const model = new Group();
    for (const shape of shapes)
    {
        const mesh = shapeMesh(shape, materials[shape.part]);
        mesh.castShadow = true;
        const outline = new Mesh(mesh.geometry, rim);
        outline.position.copy(mesh.position);
        outline.rotation.copy(mesh.rotation);
        outline.scale.copy(mesh.scale);
        model.add(mesh, outline);
    }
    model.scale.setScalar(length * pixelWidth);
    const banked = new Group();
    banked.add(model);
    const ship = new Group();
    ship.add(banked);
    return ship;
}

/** Heats the wings by the guns' heat (0 cold, 1 white-hot); the glow spreads in from the tips. */
export function heatWings(gunHeat: number): void
{
    heat.value = Math.max(0, (gunHeat - glowFrom) / (1 - glowFrom));
}

/** Flashes the ship white (1) or shows its own colours (0). */
export function flashShip(amount: number): void
{
    flash.value = amount;
}

/** How high the hovering ship bobs above its altitude at a time, in game pixels. */
export function hover(time: number): number
{
    return (sin(time * 2.5) + 1) / 2;
}

/** Where a point of the ship (ship units: forward, right) is in the world, turned and banked with it. */
export function shipPoint(ship: Ship, forward: number, right: number): WorldPoint
{
    const c = cos(ship.angle);
    const s = sin(ship.angle);
    const roll = ship.bank * bankRoll;
    // Ship units to tiles; the heading's ground direction is (c + s, s - c) / √2, its right (c - s, c + s) / √2.
    const tiles = length * pixelWidth / Math.SQRT2;
    const side = right * cos(roll);
    return {
        x: ship.x + tiles * (forward * (c + s) + side * (c - s)),
        y: ship.y + tiles * (forward * (s - c) + side * (c + s)),
        // Banking right drops the right wing; heights are foreshortened against widths.
        z: ship.altitude - right * sin(roll) * length * pixelWidth / pixelHeight,
    };
}

/** Places the model on the ship's position, whole texels from the camera, with its heading, bank and hover. */
export function poseShip(model: Group, ship: Ship, time: number): void
{
    rimTexel.value.set(2 / (frameWidth + 2 * margin), 2 / (frameHeight + 2 * margin));
    snapToView(toScene(ship.x, ship.y, ship.altitude + hover(time), model.position));
    // The screen heading as a ground direction: screen-right is world (1, -1), screen-down (1, 1).
    const c = cos(ship.angle);
    const s = sin(ship.angle);
    model.rotation.y = atan2(c - s, c + s);
    const banked = model.children[0];
    if (banked) {banked.rotation.x = ship.bank * bankRoll;}
}
