import type { Material } from "three";
import { Color, CylinderGeometry, ExtrudeGeometry, Group, Mesh, Shape as Outline, SphereGeometry, Vector2 } from "three";

import type { WorldPoint } from "./iso.ts";
import { pixelHeight, pixelWidth, snapToView, toScene } from "./iso.ts";
import type { Role } from "./palette.ts";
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

type Part = "hull" | "hullDark" | "canopy" | "trim" | "glow";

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
    { kind: "plate", part: "hull", poly: wing, z0: -0.025, z1: 0.012 },
    { kind: "plate", part: "hull", poly: mirror(wing), z0: -0.025, z1: 0.012 },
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

// The wing tips hold the guns; sustained fire heats them like forged iron, so their trim has
// its own material whose emissive glow follows the guns' heat.
const trim = toon({ color: "wingTrim" });
// Short bursts stay cold; past this heat the tips glow through dull red, red and orange to white.
const glowFrom = 0.2;
const heatRamp: Role[] = ["heatDull", "heatRed", "heatOrange", "heatWhite"];
const from = new Color();
const to = new Color();

/** Builds the ship model; pose it each frame with `poseShip`. */
export function buildShip(): Group
{
    const materials: Record<Part, Material> = {
        hull: toon({ color: "hull" }),
        hullDark: toon({ color: "hullDark" }),
        canopy: toon({ color: "canopy", emissive: "canopyGlow" }),
        trim,
        glow: toon({ color: "engineHot", emissive: "engine", emissiveIntensity: 1.2 }),
    };
    const model = new Group();
    for (const shape of shapes)
    {
        const mesh = shapeMesh(shape, materials[shape.part]);
        mesh.castShadow = true;
        model.add(mesh);
    }
    model.scale.setScalar(length * pixelWidth);
    const banked = new Group();
    banked.add(model);
    const ship = new Group();
    ship.add(banked);
    return ship;
}

/** Makes the wing tips glow by the guns' heat (0 cold, 1 white-hot). */
export function heatWingTips(heat: number): void
{
    const glow = Math.max(0, (heat - glowFrom) / (1 - glowFrom));
    // Black below the ramp, then along its roles: 0 is black, 1 the first role, n the last.
    const position = glow * heatRamp.length;
    const index = Math.min(Math.floor(position), heatRamp.length - 1);
    from.set(index === 0 ? 0 : color(heatRamp[index - 1] ?? "heatDull"));
    to.set(color(heatRamp[index] ?? "heatWhite"));
    trim.emissive.lerpColors(from, to, Math.min(1, position - index));
}

/** How high the hovering ship bobs above its altitude at a time, in game pixels. */
export function hover(time: number): number
{
    return (Math.sin(time * 2.5) + 1) / 2;
}

/** Where a point of the ship (ship units: forward, right) is in the world, turned and banked with it. */
export function shipPoint(ship: Ship, forward: number, right: number): WorldPoint
{
    const c = Math.cos(ship.angle);
    const s = Math.sin(ship.angle);
    const roll = ship.bank * bankRoll;
    // Ship units to tiles; the heading's ground direction is (c + s, s - c) / √2, its right (c - s, c + s) / √2.
    const tiles = length * pixelWidth / Math.SQRT2;
    const side = right * Math.cos(roll);
    return {
        x: ship.x + tiles * (forward * (c + s) + side * (c - s)),
        y: ship.y + tiles * (forward * (s - c) + side * (c + s)),
        // Banking right drops the right wing; heights are foreshortened against widths.
        z: ship.altitude - right * Math.sin(roll) * length * pixelWidth / pixelHeight,
    };
}

/** Places the model on the ship's position, whole texels from the camera, with its heading, bank and hover. */
export function poseShip(model: Group, ship: Ship, time: number): void
{
    snapToView(toScene(ship.x, ship.y, ship.altitude + hover(time), model.position));
    // The screen heading as a ground direction: screen-right is world (1, -1), screen-down (1, 1).
    const c = Math.cos(ship.angle);
    const s = Math.sin(ship.angle);
    model.rotation.y = Math.atan2(c - s, c + s);
    const banked = model.children[0];
    if (banked) {banked.rotation.x = ship.bank * bankRoll;}
}
