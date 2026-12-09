import { Color, Mesh, PlaneGeometry, ShaderMaterial, Vector3 } from "three";

import { atmosphere, atmosphereChunk, atmosphereUniforms } from "./atmosphere.ts";
import { effects } from "./effects.ts";
import { pixelHeight, viewBox } from "./iso.ts";
import { color } from "./palette.ts";
import { hidesAir, solidsIn } from "./solids.ts";
import { tallest } from "./structures.ts";
import { airAltitude } from "./world.ts";

// Keeps air things in sight behind the spires wide enough to hide them, a colony's reactor and an
// outpost's launch tower: wherever the air mask has one but the frame shows such a spire, it draws as
// a faint silhouette with an outline. Everything in the air shares one altitude, so whatever covers
// it lies higher than the air layer, and where that stands says whether it is one of those spires.
// Slim masts and a mine's open frames get none. Enemies get what the ship gets. Visual only.

// Game pixels over the air layer that the ship's fins and a banked wing may reach themselves. Its
// wings also reach this many tiles over a spire's edge as it slides along; further in, anything over
// the layer by the lower height is the spire.
const ownHeight = 9;
const ownReach = 0.2;
const spireHeight = 2;
// A spire's corners and cap may stick out of its solid by this many tiles.
const overhang = 0.2;
// Settlements lie far apart, so few of their landmarks come near one view.
const spireCap = 4;
// Both ends of each spire's hull as (x, y, radius), in tiles.
const spires = { value: Array.from({ length: spireCap * 2 }, () => new Vector3()) };
const spireCount = { value: 0 };
const overLayer = (pixels: number): string => ((airAltitude + pixels) * pixelHeight).toFixed(6);

const material = new ShaderMaterial({
    uniforms: { ...atmosphereUniforms, spires, spireCount, shipTone: { value: new Color(color("airXray")) }, enemyTone: { value: new Color(color("airXrayEnemy")) } },
    transparent: true,
    depthTest: false,
    depthWrite: false,
    vertexShader: "void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }",
    fragmentShader: [
        atmosphereChunk,
        "uniform mat4 airUnproject;",
        "uniform vec3 shipTone;",
        "uniform vec3 enemyTone;",
        `uniform vec3 spires[${String(spireCap * 2)}];`,
        "uniform int spireCount;",
        // How far a point on the ground lies from the nearest spire's edge, in tiles; below 0 inside.
        "float spireEdge(vec2 p)",
        "{",
        "    float edge = 1e6;",
        "    for (int i = 0; i < spireCount; i++)",
        "    {",
        "        vec3 a = spires[i * 2];",
        "        vec3 b = spires[i * 2 + 1];",
        "        vec2 d = b.xy - a.xy;",
        "        float t = clamp(dot(p - a.xy, d) / max(dot(d, d), 1e-6), 0.0, 1.0);",
        "        edge = min(edge, distance(p, a.xy + d * t) - mix(a.z, b.z, t));",
        "    }",
        "    return edge;",
        "}",
        "void main()",
        "{",
        "    vec2 c = airTexel();",
        "    if (maskAt(c) < 0.5) discard;",
        "    vec3 cover = (airUnproject * vec4(c / airFrame * 2.0 - 1.0, depthAt(c) * 2.0 - 1.0, 1.0)).xyz;",
        "    float edge = spireEdge(cover.xz);",
        `    if (edge > ${overhang.toFixed(2)} || cover.y < (edge < ${(-ownReach).toFixed(2)} ? ${overLayer(spireHeight)} : ${overLayer(ownHeight)})) discard;`,
        "    float around = min(min(maskAt(c + vec2(1.0, 0.0)), maskAt(c - vec2(1.0, 0.0))), min(maskAt(c + vec2(0.0, 1.0)), maskAt(c - vec2(0.0, 1.0))));",
        "    vec3 tone = texture2D(airMask, c / airFrame).r > 0.5 ? shipTone : enemyTone;",
        // Mostly outline: a solid fill would look as if the air thing flew over what covers it.
        "    gl_FragColor = vec4(tone, around < 0.5 ? 0.6 : 0.12);",
        "}",
    ].join("\n"),
});
const mesh = new Mesh(new PlaneGeometry(2, 2), material);
mesh.frustumCulled = false;
// Over the smoke and the haze.
mesh.renderOrder = 1;
atmosphere.add(mesh);

/** Shows or hides the silhouettes by the x-ray switch and hands the shader the spires round the view. */
export function updateSilhouettes(): void
{
    const box = viewBox(tallest);
    const near = solidsIn(box.x0, box.y0, box.x1, box.y1).filter(hidesAir).slice(0, spireCap);
    near.forEach((spire, i) =>
    {
        spires.value[i * 2]?.set(spire.x0, spire.y0, spire.r0);
        spires.value[i * 2 + 1]?.set(spire.x1, spire.y1, spire.r1);
    });
    spireCount.value = near.length;
    mesh.visible = effects.xray && near.length > 0;
}
