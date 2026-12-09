import type { BufferGeometry } from "three";
import { BoxGeometry, Color, ConeGeometry, CylinderGeometry, Euler, IcosahedronGeometry, InstancedBufferAttribute, InstancedMesh, Matrix4, Quaternion, SphereGeometry, Vector3 } from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

import { shadeByClouds } from "./clouds.ts";
import { effects } from "./effects.ts";
import { pixelHeight } from "./iso.ts";
import { atlas, skins } from "./kit-atlas.ts";
import { color } from "./palette.ts";
import type { Shape, StructurePart } from "./structures.ts";
import { toon } from "./toon.ts";
import { lotPitch } from "./world.ts";

// The structure kit: a fixed set of shared geometries, made once, and one shared material that
// skins every part from the atlas. A chunk holds one instanced mesh per shape it uses and nothing
// else, so draw calls and geometries stay flat whatever stands on it.
//
// Per-instance data rides in the mesh's own `instanceColor` (an instanced attribute the mesh
// owns, unlike a geometry's, which would need a geometry per chunk), packed into three floats:
// the colour as a 24-bit sRGB number, the wall and roof layers (wall + 256 × roof), and the wall
// pattern's shift in 64ths of a layer (u + 64 × v). Wall patterns repeat by the part's size,
// read back from its instance matrix, so windows keep their size on every part.

// Every shape spans a unit footprint centred on its origin, from y = 0 up to y = 1.
function lattice(): BufferGeometry
{
    const pieces: BufferGeometry[] = [];
    const bar = 0.12;
    for (const [x, z] of [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const)
    {
        pieces.push(new BoxGeometry(bar, 1, bar).translate(x * (0.5 - bar / 2), 0.5, z * (0.5 - bar / 2)));
    }
    const levels = 4;
    for (let level = 0; level < levels; level++)
    {
        const [low, high] = [level / levels, (level + 1) / levels];
        const tilt = Math.atan2(high - low, 1);
        const length = Math.hypot(1, high - low);
        for (let side = 0; side < 4; side++)
        {
            const brace = new BoxGeometry(length, bar * 0.6, bar * 0.6).rotateZ(level % 2 === 0 ? tilt : -tilt).translate(0, (low + high) / 2, 0.5 - bar / 2);
            pieces.push(brace.rotateY((side * Math.PI) / 2));
            pieces.push(new BoxGeometry(1, bar * 0.6, bar * 0.6).translate(0, high, 0.5 - bar / 2).rotateY((side * Math.PI) / 2));
        }
    }
    const merged = mergeGeometries(pieces);
    for (const piece of pieces) {piece.dispose();}
    return merged;
}

const shapes: Record<Shape, BufferGeometry> = {
    box: new BoxGeometry(1, 1, 1).translate(0, 0.5, 0),
    cylinder: new CylinderGeometry(0.5, 0.5, 1, 6).translate(0, 0.5, 0),
    dome: new SphereGeometry(0.5, 10, 4, 0, Math.PI * 2, 0, Math.PI / 2).scale(1, 2, 1),
    cone: new ConeGeometry(0.5, 1, 7).translate(0, 0.5, 0),
    ball: new IcosahedronGeometry(0.5, 1).translate(0, 0.5, 0),
    lump: new IcosahedronGeometry(0.5, 0).translate(0, 0.5, 0),
    mast: lattice(),
    pipe: new CylinderGeometry(0.5, 0.5, 1, 6).rotateZ(Math.PI / 2).translate(0, 0.5, 0),
};
const shapeOrder = Object.keys(shapes) as Shape[];

// Windows per tile along a wall, and floors per scene unit of height, against a layer's 8 × 8.
const windowsPerTile = 4.4;
const floorsPerPixel = 0.175;

// Parts skinned as flames flicker on the scene clock: taller and shorter, swaying and dimming, each
// out of step with the others by its position.
const time = { value: 0 };
const flameLayer = skins.indexOf("flame");
// Acid pulses slowly, each plate a little out of step with its neighbours.
const acidLayer = skins.indexOf("acid");
// Warning lights fade slowly up and down, all those on one lot together, each lot in its own time.
const blinkLayer = skins.indexOf("blink");
const pulse = { value: 1 };
// A searchlight's beam is a cone turned tip first, so the part stands at its lamp and leans down
// to where it shines: it sweeps to and fro round the lamp, and draws in an ordered dither that
// thins away from the lamp and gathers again where it meets the ground, so it reads as light.
const beamLayer = skins.indexOf("beam");

/** The one material every kit part is drawn with. */
const material = toon({ color: "untinted", emissive: "untinted" });
material.onBeforeCompile = shader =>
{
    shader.uniforms.kitAtlas = { value: atlas[0] };
    shader.uniforms.kitGlow = { value: atlas[1] };
    shader.uniforms.kitTime = time;
    shader.uniforms.kitPulse = pulse;
    shader.vertexShader = [
        "uniform float kitTime;",
        "uniform float kitPulse;",
        "varying vec2 vKitUv;",
        "flat varying float vKitLayer;",
        "varying float vKitFlicker;",
        "varying float vKitAlong;",
        "vec3 kitLinear(vec3 c) { return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(0.04045, c)); }",
        shader.vertexShader.replace("#include <color_vertex>", [
            "float kitRgb = instanceColor.x;",
            "vColor = vec4(kitLinear(vec3(floor(kitRgb / 65536.0), mod(floor(kitRgb / 256.0), 256.0), mod(kitRgb, 256.0)) / 255.0), 1.0);",
            "vec3 kitScale = vec3(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz), length(instanceMatrix[2].xyz));",
            "if (normal.y > 0.5)",
            "{",
            "    vKitLayer = floor(instanceColor.y / 256.0);",
            "    vKitUv = (uv - 0.5) * kitScale.xz + 0.5;",
            "}",
            "else",
            "{",
            "    vKitLayer = mod(instanceColor.y, 256.0);",
            "    vec2 kitShift = vec2(mod(instanceColor.z, 64.0), floor(instanceColor.z / 64.0)) / 64.0;",
            `    vKitUv = uv * vec2((abs(normal.x) > 0.5 ? kitScale.z : kitScale.x) * ${(windowsPerTile / 8).toFixed(6)}, kitScale.y * ${(floorsPerPixel / pixelHeight / 8).toFixed(6)}) + kitShift;`,
            "}",
        ].join("\n")).replace("#include <begin_vertex>", [
            "#include <begin_vertex>",
            "vKitFlicker = 1.0;",
            `if (abs(mod(instanceColor.y, 256.0) - ${flameLayer.toFixed(1)}) < 0.5)`,
            "{",
            "    float kitPhase = dot(instanceMatrix[3].xz, vec2(12.9898, 78.233));",
            "    float kitWave = sin(kitTime * 17.0 + kitPhase) * 0.6 + sin(kitTime * 29.0 + kitPhase * 1.7) * 0.4;",
            "    transformed.y *= 0.85 + 0.2 * kitWave;",
            "    transformed.x += transformed.y * 0.12 * sin(kitTime * 11.0 + kitPhase);",
            "    vKitFlicker = 0.85 + 0.15 * kitWave;",
            "}",
            `if (abs(mod(instanceColor.y, 256.0) - ${blinkLayer.toFixed(1)}) < 0.5)`,
            "{",
            `    vec2 kitLot = floor(instanceMatrix[3].xz / ${lotPitch.toFixed(1)});`,
            "    float kitSpan = 2.6 + 1.2 * fract(dot(kitLot, vec2(0.37, 0.73)));",
            "    float kitWave = 0.5 + 0.5 * sin(6.2832 * (kitTime / kitSpan + fract(dot(kitLot, vec2(0.618, 0.414)))));",
            "    vKitFlicker = mix(1.0, 0.1 + 0.9 * kitWave * kitWave, kitPulse);",
            "}",
            "vKitAlong = position.y;",
            `if (abs(mod(instanceColor.y, 256.0) - ${beamLayer.toFixed(1)}) < 0.5)`,
            "{",
            "    transformed.y = 1.0 - transformed.y;",
            "    vKitAlong = 1.0 - position.y;",
            "    vec3 kitApex = instanceMatrix[3].xyz;",
            "    vec3 kitBeam = (instanceMatrix * vec4(transformed, 1.0)).xyz - kitApex;",
            "    float kitAngle = sin(kitTime * 0.45 + dot(kitApex.xz, vec2(3.1, 1.7))) * 0.75;",
            "    kitBeam.xz = mat2(cos(kitAngle), sin(kitAngle), -sin(kitAngle), cos(kitAngle)) * kitBeam.xz;",
            "    transformed = (inverse(instanceMatrix) * vec4(kitBeam + kitApex, 1.0)).xyz;",
            "}",
            `if (abs(floor(instanceColor.y / 256.0) - ${acidLayer.toFixed(1)}) < 0.5)`,
            "{",
            "    vKitFlicker = 0.8 + 0.2 * sin(kitTime * 1.6 + dot(instanceMatrix[3].xz, vec2(0.7, 0.45)));",
            "}",
        ].join("\n")),
    ].join("\n");
    shader.fragmentShader = [
        "varying vec2 vKitUv;",
        "flat varying float vKitLayer;",
        "varying float vKitFlicker;",
        "varying float vKitAlong;",
        "const float kitBayer[16] = float[16](0.0, 8.0, 2.0, 10.0, 12.0, 4.0, 14.0, 6.0, 3.0, 11.0, 1.0, 9.0, 15.0, 7.0, 13.0, 5.0);",
        "uniform highp sampler2DArray kitAtlas;",
        "uniform highp sampler2DArray kitGlow;",
        shader.fragmentShader
            .replace("#include <map_fragment>", [
                `if (abs(vKitLayer - ${beamLayer.toFixed(1)}) < 0.5)`,
                "{",
                "    ivec2 kitCell = ivec2(mod(floor(gl_FragCoord.xy), 4.0));",
                "    float kitKeep = vKitAlong < 0.12 ? 0.3 : 0.04 + 0.26 * vKitAlong;",
                "    if (kitBayer[kitCell.y * 4 + kitCell.x] / 16.0 >= kitKeep) discard;",
                "}",
                "diffuseColor *= texture(kitAtlas, vec3(vKitUv, vKitLayer));",
            ].join("\n"))
            .replace("#include <emissivemap_fragment>", "totalEmissiveRadiance *= texture(kitGlow, vec3(vKitUv, vKitLayer)).rgb * vColor.rgb * vKitFlicker;"),
    ].join("\n");
    shadeByClouds(shader);
};

const position = new Vector3();
const size = new Vector3();
const turn = new Quaternion();
const euler = new Euler();
const matrix = new Matrix4();
const tint = new Color();

function layer(skin: StructurePart["wall"]): number
{
    return skins.indexOf(skin ?? "plain");
}

// Writes one part into slot `i` of an instanced mesh and its packed per-instance data.
function place(instances: InstancedMesh, data: Float32Array, i: number, part: StructurePart): void
{
    position.set(part.x, part.z * pixelHeight, part.y);
    size.set(part.width, part.height * pixelHeight, part.depth);
    turn.setFromEuler(euler.set(part.tilt ?? 0, part.yaw ?? 0, 0, "YXZ"));
    instances.setMatrixAt(i, matrix.compose(position, turn, size));
    const [u, v] = part.shift ?? [0, 0];
    data.set([tint.set(color(part.colour)).getHex(), layer(part.wall) + 256 * layer(part.roof), (Math.round(u * 64) % 64) + 64 * (Math.round(v * 64) % 64)], i * 3);
}

function mesh(shape: Shape, parts: StructurePart[], shadow: boolean): InstancedMesh
{
    const instances = new InstancedMesh(shapes[shape], material, parts.length);
    const data = new Float32Array(parts.length * 3);
    parts.forEach((part, i) => { place(instances, data, i, part); });
    instances.instanceColor = new InstancedBufferAttribute(data, 3);
    instances.castShadow = shadow;
    instances.receiveShadow = true;
    instances.computeBoundingSphere();
    return instances;
}

/** An empty kit mesh of one shape with room for `capacity` parts, for parts that move every frame (see `setKitParts`). */
export function kitLayer(shape: Shape, capacity: number, shadow: boolean): InstancedMesh
{
    const instances = new InstancedMesh(shapes[shape], material, capacity);
    instances.instanceColor = new InstancedBufferAttribute(new Float32Array(capacity * 3), 3);
    instances.castShadow = shadow;
    instances.receiveShadow = true;
    instances.frustumCulled = false;
    instances.count = 0;
    return instances;
}

/** Fills a kit layer with parts, as many as it has room for. */
export function setKitParts(instances: InstancedMesh, parts: readonly StructurePart[]): void
{
    const colours = instances.instanceColor;
    if (!colours) {return;}
    const count = Math.min(parts.length, colours.count);
    for (let i = 0; i < count; i++) {place(instances, colours.array as Float32Array, i, parts[i] as StructurePart);}
    instances.count = count;
    instances.instanceMatrix.needsUpdate = true;
    colours.needsUpdate = true;
}

/** Moves the flames, the acid's pulse, the warning lights' fade and the searchlights' sweep to a time on the scene clock. */
export function animateKit(seconds: number): void
{
    time.value = seconds;
    pulse.value = effects.lights ? 1 : 0;
}

/** Turns structure parts into instanced meshes, one per shape used (two if some of its parts cast no shadow); they share every geometry and the material. */
export function kitMeshes(parts: readonly StructurePart[]): InstancedMesh[]
{
    const groups = new Map<string, StructurePart[]>();
    for (const part of parts)
    {
        const key = part.shape + (part.shadow === false ? ":flat" : "");
        const list = groups.get(key) ?? [];
        list.push(part);
        groups.set(key, list);
    }
    return shapeOrder.flatMap(shape => [true, false].flatMap(shadow =>
    {
        const list = groups.get(shape + (shadow ? "" : ":flat"));
        return list ? [mesh(shape, list, shadow)] : [];
    }));
}
