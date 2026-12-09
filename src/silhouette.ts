import { Color, Mesh, PlaneGeometry, ShaderMaterial } from "three";

import { atmosphere, atmosphereChunk, atmosphereUniforms } from "./atmosphere.ts";
import { effects } from "./effects.ts";
import { pixelHeight } from "./iso.ts";
import { color } from "./palette.ts";
import { airAltitude } from "./world.ts";

// Keeps air things in sight under a crane's girder or behind a spire: wherever the air mask has
// one but the frame shows something else, it draws as a faint silhouette with an outline. The
// camera looks down and everything in the air shares one altitude, so whatever covers it is simply
// what lies higher than the air layer there. Enemies get what the ship gets. Visual only.

// Game pixels over the air layer that the ship's fins and a banked wing may reach themselves.
const ownHeight = 9;

const material = new ShaderMaterial({
    uniforms: { ...atmosphereUniforms, shipTone: { value: new Color(color("airXray")) }, enemyTone: { value: new Color(color("airXrayEnemy")) } },
    transparent: true,
    depthTest: false,
    depthWrite: false,
    vertexShader: "void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }",
    fragmentShader: [
        atmosphereChunk,
        "uniform mat4 airUnproject;",
        "uniform vec3 shipTone;",
        "uniform vec3 enemyTone;",
        "void main()",
        "{",
        "    vec2 c = airTexel();",
        "    if (maskAt(c) < 0.5) discard;",
        "    float height = (airUnproject * vec4(c / airFrame * 2.0 - 1.0, depthAt(c) * 2.0 - 1.0, 1.0)).y;",
        `    if (height < ${((airAltitude + ownHeight) * pixelHeight).toFixed(6)}) discard;`,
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

/** Shows or hides the silhouettes by the x-ray switch. */
export function updateSilhouettes(): void
{
    mesh.visible = effects.xray;
}
