import type { BufferGeometry, Material, Object3D } from "three";
import { BoxGeometry, CanvasTexture, Color, ConeGeometry, CylinderGeometry, Euler, IcosahedronGeometry, InstancedBufferAttribute, InstancedMesh, Matrix4, Quaternion, RepeatWrapping, SphereGeometry, SRGBColorSpace, Vector3 } from "three";

import { pixelHeight, pixelWidth, screenOffsetToWorld } from "./iso.ts";
import type { Role } from "./palette.ts";
import { color } from "./palette.ts";
import { toon } from "./toon.ts";
import type { SettlementKind, Tower, Tree } from "./world.ts";
import { hash, heightCap, propAt } from "./world.ts";

// Towers and trees are instanced meshes per chunk, one per kind of part, so draw calls stay flat
// however many props a chunk holds. Geometries and materials are shared; only the instance data
// and the tower bodies' per-instance window layout belong to a chunk.

/** The tallest prop rises this many game pixels above its tile (a 96 px spire and its mast). */
export const tallest = 110;

// The window texture: 16 floors of 4 windows; lit windows are copied into an emissive twin.
function paintFacade(): [CanvasTexture, CanvasTexture]
{
    const [wall, glow] = [document.createElement("canvas"), document.createElement("canvas")];
    const [w, g] = [wall.getContext("2d"), glow.getContext("2d")];
    if (!w || !g) {throw new Error("Starwake requires Canvas 2D.");}
    for (const surface of [wall, glow])
    {
        surface.width = 64;
        surface.height = 256;
    }
    // The emissive twin is a mask: black glows not at all.
    const fill = (target: CanvasRenderingContext2D, role: Role | "noGlow", x: number, y: number, width: number, height: number): void =>
    {
        target.fillStyle = role === "noGlow" ? "#000" : color(role);
        target.fillRect(x, y, width, height);
    };
    fill(w, "facade", 0, 0, 64, 256);
    fill(g, "noGlow", 0, 0, 64, 256);
    for (let row = 0; row < 16; row++)
    {
        fill(w, "facadeLedge", 0, row * 16 + 15, 64, 1);
        for (let column = 0; column < 4; column++)
        {
            const roll = hash(column, row, 77);
            const lit: Role = roll < 0.06 ? "windowCool" : roll < 0.09 ? "windowWhite" : "window";
            fill(w, roll < 0.45 ? lit : "windowDark", column * 16 + 3, row * 16 + 4, 10, 8);
            if (roll < 0.45) {fill(g, lit, column * 16 + 3, row * 16 + 4, 10, 8);}
        }
    }
    return [new CanvasTexture(wall), new CanvasTexture(glow)];
}

const facade = paintFacade();
for (const texture of facade)
{
    texture.colorSpace = SRGBColorSpace;
    texture.wrapS = RepeatWrapping;
    texture.wrapT = RepeatWrapping;
    texture.anisotropy = 8;
}

// Each tower body scales a unit box; its `facade` attribute (repeat x, y, offset x, y) keeps the
// windows the same size on every tower and shifts the pattern by look variant.
const wall = toon({ color: "tower", map: facade[0], emissive: "untinted", emissiveMap: facade[1] });
wall.onBeforeCompile = shader =>
{
    shader.vertexShader = "attribute vec4 facade;\n" + shader.vertexShader.replace(
        "#include <uv_vertex>",
        "#include <uv_vertex>\nvMapUv = vMapUv * facade.xy + facade.zw;\nvEmissiveMapUv = vEmissiveMapUv * facade.xy + facade.zw;",
    );
};
const roof = toon({ color: "towerRoof" });
// Box faces in order +X, -X, +Y, -Y, +Z, -Z: the top is roof, the rest walls.
const towerMaterials = [wall, wall, roof, wall, wall, wall];
const neon = { pink: toon({ color: "neon", emissive: "neon" }), cyan: toon({ color: "neonCyan", emissive: "neonCyan" }) };
const beacon = toon({ color: "beacon", emissive: "beacon" });
const leaf = toon({ color: "leaf" });
// Until each zone has its own structures, the placeholder towers take a tint per zone.
const tints: Record<SettlementKind, Color> = {
    colony: new Color(color("colonyTint")),
    refinery: new Color(color("refineryTint")),
    mining: new Color(color("miningTint")),
    outpost: new Color(color("outpostTint")),
};
const trunk = toon({ color: "trunk" });

const unitBox = new BoxGeometry(1, 1, 1);
const mastHeight = 0.55;
const mast = new CylinderGeometry(0.012, 0.012, mastHeight, 4);
const beaconBall = new SphereGeometry(0.03, 6, 4);
const rimThickness = 0.035;
// Trees 0–2 are cones of growing size, 3–4 round blobs.
const crowns: BufferGeometry[] = [
    ...[0, 1, 2].map(size => new ConeGeometry((4 + size) * pixelWidth * 1.2, (8 + size * 4) * pixelHeight, 7)),
    ...[0, 1].map(size => new IcosahedronGeometry((4 + size * 2) * pixelWidth * 1.1, 1)),
];
const crownHeights = crowns.map(crown =>
{
    crown.computeBoundingBox();
    const box = crown.boundingBox;
    return box ? box.max.y - box.min.y : 0;
});
const trunkHeight = 3 * pixelHeight;
const stem = new CylinderGeometry(0.03, 0.04, trunkHeight, 5);

const position = new Vector3();
const size = new Vector3();
const turn = new Quaternion();
const upright = new Quaternion();
const matrix = new Matrix4();

/** One instance of a part: where it stands, how big it is and how far it is turned round. */
interface Part {
    x: number;
    y: number;
    z: number;
    width: number;
    height: number;
    depth: number;
    yaw?: number;
}

function instanced(geometry: BufferGeometry, material: Material | Material[], parts: Part[], shadow: boolean): InstancedMesh
{
    const mesh = new InstancedMesh(geometry, material, parts.length);
    parts.forEach((part, i) =>
    {
        position.set(part.x, part.y, part.z);
        size.set(part.width, part.height, part.depth);
        const rotation = part.yaw ? turn.setFromEuler(new Euler(0, part.yaw, 0)) : upright;
        mesh.setMatrixAt(i, matrix.compose(position, rotation, size));
    });
    mesh.castShadow = shadow;
    mesh.receiveShadow = shadow;
    mesh.computeBoundingSphere();
    return mesh;
}

/** The instanced meshes of one chunk's props, and how to free what belongs to the chunk alone. */
export interface ChunkProps {
    meshes: Object3D[];
    dispose(): void;
}

// Every part of a chunk's props, gathered by the instanced mesh it goes into.
interface Parts {
    bodies: Part[];
    /** The tower bodies' `facade` attribute, four numbers per body. */
    layout: number[];
    /** The tower bodies' tints, one per body. */
    tints: Color[];
    pink: Part[];
    cyan: Part[];
    masts: Part[];
    beacons: Part[];
    stems: Part[];
    crowns: Part[][];
}

function addTower(parts: Parts, x: number, y: number, tower: Tower): void
{
    const side = tower.halfWidth / 16;
    const height = tower.height * pixelHeight;
    const [cx, cz] = [x + 0.5, y + 0.5];
    parts.bodies.push({ x: cx, y: height / 2, z: cz, width: side, height, depth: side });
    parts.tints.push(tints[tower.zone]);
    parts.layout.push(side * 1.1, (tower.height / 64) * 0.7, tower.variant * 0.25, tower.variant * 0.37);
    if (tower.neon)
    {
        const t = rimThickness;
        const top = height + t / 2;
        parts[tower.variant % 2 === 0 ? "pink" : "cyan"].push(
            { x: cx, y: top, z: cz + side / 2, width: side + t, height: t, depth: 2 * t },
            { x: cx, y: top, z: cz - side / 2, width: side + t, height: t, depth: 2 * t },
            { x: cx + side / 2, y: top, z: cz, width: 2 * t, height: t, depth: side + t },
            { x: cx - side / 2, y: top, z: cz, width: 2 * t, height: t, depth: side + t },
        );
    }
    if (tower.height > heightCap)
    {
        parts.masts.push({ x: cx, y: height + mastHeight / 2, z: cz, width: 1, height: 1, depth: 1 });
        parts.beacons.push({ x: cx, y: height + mastHeight + 0.01, z: cz, width: 1, height: 1, depth: 1 });
    }
}

function addTree(parts: Parts, x: number, y: number, tree: Tree): void
{
    const nudge = screenOffsetToWorld(tree.dx, tree.dy);
    const [cx, cz] = [x + 0.5 + nudge.x, y + 0.5 + nudge.y];
    const crownHeight = crownHeights[tree.shape] ?? 0;
    parts.crowns[tree.shape]?.push({ x: cx, y: trunkHeight + crownHeight / 2, z: cz, width: 1, height: 1, depth: 1, yaw: hash(x, y, 60) * 6 });
    parts.stems.push({ x: cx, y: trunkHeight / 2, z: cz, width: 1, height: 1, depth: 1 });
}

/** Builds the towers and trees on the square of tiles starting at (x0, y0). */
export function buildProps(x0: number, y0: number, tiles: number): ChunkProps
{
    const parts: Parts = { bodies: [], layout: [], tints: [], pink: [], cyan: [], masts: [], beacons: [], stems: [], crowns: crowns.map(() => []) };
    for (let y = y0; y < y0 + tiles; y++)
    {
        for (let x = x0; x < x0 + tiles; x++)
        {
            const prop = propAt(x, y);
            if (prop?.kind === "tower") {addTower(parts, x, y, prop);}
            else if (prop) {addTree(parts, x, y, prop);}
        }
    }

    const meshes: InstancedMesh[] = [];
    let body: BoxGeometry | null = null;
    if (parts.bodies.length)
    {
        body = new BoxGeometry(1, 1, 1);
        body.setAttribute("facade", new InstancedBufferAttribute(new Float32Array(parts.layout), 4));
        const bodies = instanced(body, towerMaterials, parts.bodies, true);
        parts.tints.forEach((tint, i) => { bodies.setColorAt(i, tint); });
        meshes.push(bodies);
    }
    const groups: [BufferGeometry, Material, Part[], boolean][] = [
        [unitBox, neon.pink, parts.pink, false],
        [unitBox, neon.cyan, parts.cyan, false],
        [mast, roof, parts.masts, false],
        [beaconBall, beacon, parts.beacons, false],
        [stem, trunk, parts.stems, false],
        ...crowns.map((crown, i): [BufferGeometry, Material, Part[], boolean] => [crown, leaf, parts.crowns[i] ?? [], true]),
    ];
    for (const [geometry, material, list, shadow] of groups)
    {
        if (list.length) {meshes.push(instanced(geometry, material, list, shadow));}
    }
    return {
        meshes,
        dispose: () =>
        {
            for (const mesh of meshes) {mesh.dispose();}
            body?.dispose();
        },
    };
}
