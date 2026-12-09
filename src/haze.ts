import { Color, DataTexture, LinearFilter, Mesh, PlaneGeometry, RepeatWrapping, RGBAFormat, ShaderMaterial } from "three";

import { atmosphere, atmosphereChunk, atmosphereUniforms } from "./atmosphere.ts";
import { wind } from "./clouds.ts";
import { effects } from "./effects.ts";
import { camera, pixelHeight } from "./iso.ts";
import type { Role } from "./palette.ts";
import { color } from "./palette.ts";
import type { Zone } from "./world.ts";
import { isWater, nearPit, settlementAt, valueNoise, zoneAt } from "./world.ts";

// A thin haze that lies in the low places and takes their light: over the canal, acid and open pits,
// in hollows of the woods, and faintly along a settlement's streets. One full-screen draw traces
// each texel back to the surface it shows through the frame's depth, so roofs and trees rise out of
// it and nothing at the height of the air layer is ever in it. A small map round the camera says how
// much haze each tile holds and in what colour; it wraps round, so moving on only works out the
// tiles that come into it.

// The map's side in tiles, one texel each: wide enough for the view (about 32) and what stands in it.
const mapTiles = 64;
const data = new Uint8Array(mapTiles * mapTiles * 4);
const map = new DataTexture(data, mapTiles, mapTiles, RGBAFormat);
map.wrapS = RepeatWrapping;
map.wrapT = RepeatWrapping;
map.magFilter = LinearFilter;
map.minFilter = LinearFilter;

const hazeLight: Record<Zone, Role> = {
    colony: "hazeColony",
    refinery: "hazeRefinery",
    mining: "hazeMining",
    outpost: "hazeOutpost",
    woods: "hazeWoods",
    wasteland: "hazeWasteland",
};
// Haze everywhere in a zone, and the most its hollows add.
const hazeDepth: Record<Zone, readonly [number, number]> = {
    colony: [0.08, 0.2],
    refinery: [0.03, 0.18],
    mining: [0, 0.12],
    outpost: [0.05, 0.3],
    woods: [0, 0.7],
    wasteland: [0, 0.25],
};

// How much haze a tile holds, 0–1.
function hazeAt(x: number, y: number, zone: Zone): number
{
    const [base, more] = hazeDepth[zone];
    const hollow = Math.min(1, Math.max(0, (valueNoise(x, y, 14, 60) - 0.5) * 3.5));
    let amount = base + more * hollow;
    if (zone === "mining" && nearPit(x, y)) {amount = Math.max(amount, 0.45);}
    if (zone === "mining" || zone === "colony")
    {
        // Water fills its own tile and half the ones round it.
        const wet = [[-1, 0], [1, 0], [0, -1], [0, 1]].some(([dx = 0, dy = 0]) => isWater(x + dx, y + dy, zone));
        if (isWater(x, y, zone)) {amount = Math.max(amount, zone === "mining" ? 0.8 : 0.4);}
        else if (wet) {amount = Math.max(amount, zone === "mining" ? 0.5 : 0.25);}
    }
    // It thins out towards a settlement's edge, where the in-between land's takes over.
    const depth = settlementAt(x, y)?.depth ?? -1;
    return amount * Math.min(1, Math.abs(depth) / 0.12);
}

const tone = new Color();

function fillTile(x: number, y: number): void
{
    const zone = zoneAt(x, y);
    tone.set(color(hazeLight[zone]));
    const k = (((y % mapTiles) + mapTiles) % mapTiles * mapTiles + ((x % mapTiles) + mapTiles) % mapTiles) * 4;
    data[k] = Math.round(tone.r * 255);
    data[k + 1] = Math.round(tone.g * 255);
    data[k + 2] = Math.round(tone.b * 255);
    data[k + 3] = Math.round(hazeAt(x, y, zone) * 255);
}

const material = new ShaderMaterial({
    uniforms: { ...atmosphereUniforms, hazeMap: { value: map }, hazeWind: { value: wind } },
    transparent: true,
    depthTest: false,
    depthWrite: false,
    vertexShader: "void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }",
    fragmentShader: [
        atmosphereChunk,
        "uniform mat4 airUnproject;",
        "uniform sampler2D hazeMap;",
        "uniform vec2 hazeWind;",
        "void main()",
        "{",
        "    vec2 c = airTexel();",
        "    vec3 at = (airUnproject * vec4(c / airFrame * 2.0 - 1.0, depthAt(c) * 2.0 - 1.0, 1.0)).xyz;",
        // Full on the ground and gone 22 game pixels up, well under the air layer.
        `    float low = 1.0 - smoothstep(0.0, 1.0, at.y / ${(22 * pixelHeight).toFixed(6)});`,
        "    if (low <= 0.0 || inAir(c)) discard;",
        `    vec4 here = texture2D(hazeMap, at.xz / ${mapTiles.toFixed(1)});`,
        "    vec2 p = at.xz - hazeWind * airTime * 0.8;",
        "    float drift = airNoise(p / 3.2) * 0.65 + airNoise(p / 1.3 + 7.0 - hazeWind * airTime * 0.5) * 0.35;",
        "    float amount = here.a * low * smoothstep(0.15, 0.75, drift);",
        // Four flat steps, dithered where one gives way to the next.
        "    float steps = floor(amount * 4.0 + dither(c));",
        "    if (steps <= 0.0) discard;",
        "    gl_FragColor = vec4(here.rgb, steps * 0.07);",
        "}",
    ].join("\n"),
});
const mesh = new Mesh(new PlaneGeometry(2, 2), material);
mesh.frustumCulled = false;
atmosphere.add(mesh);

// The first tile the map holds, once it has been filled.
let held: { x: number; y: number } | null = null;

/** Keeps the haze's map round the camera, working out only the tiles that are new to it. */
export function updateHaze(): void
{
    mesh.visible = effects.haze;
    if (!effects.haze) {return;}
    const x0 = Math.floor(camera.x) - mapTiles / 2;
    const y0 = Math.floor(camera.y) - mapTiles / 2;
    if (held?.x === x0 && held.y === y0) {return;}
    const old = held;
    for (let y = y0; y < y0 + mapTiles; y++)
    {
        const kept = old !== null && y >= old.y && y < old.y + mapTiles;
        for (let x = x0; x < x0 + mapTiles; x++)
        {
            if (!kept || x < old.x || x >= old.x + mapTiles) {fillTile(x, y);}
        }
    }
    held = { x: x0, y: y0 };
    map.needsUpdate = true;
}
