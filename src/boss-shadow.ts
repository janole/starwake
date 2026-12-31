import type { BufferGeometry } from "three";
import { CanvasTexture, Color, LinearFilter, Mesh, MultiplyBlending, PlaneGeometry, ShaderMaterial, Vector2 } from "three";

import { atmosphere, atmosphereChunk, atmosphereUniforms } from "./atmosphere.ts";
import { shadowSlant } from "./clouds.ts";
import { cos } from "./exact.ts";
import { camera, isPortrait, pixelWidth, playCentre, screenOffsetToWorld, tileWidth, viewHeight, viewWidth } from "./iso.ts";
import { color } from "./palette.ts";
import { whaleSolids } from "./whale.ts";

// The intro's shadow of something huge: the hive whale's, far larger than the boss is, as if it
// swam high above the view. The whale itself never shows. One full-screen draw traces each texel
// back to the surface it shows through the frame's depth and from there towards the moon, so the
// shadow climbs over roofs and trees as the clouds' shadows do. Visual only.

// The whale's plan is painted this many texels to its pixel, in a sheet of these pixels round it,
// with a rim this wide for the shadow's soft edge.
const paintScale = 2;
const sheet = { length: 156, width: 84 } as const;
const rimWidth = 5;
// How much larger than the whale its shadow is, still seen whole in the narrow portrait view.
const grown = { landscape: 3.4, portrait: 2.6 } as const;

const uniforms = {
    ...atmosphereUniforms,
    plan: { value: null as CanvasTexture | null },
    centre: { value: new Vector2() },
    size: { value: new Vector2() },
    beat: { value: 1 },
    slant: { value: shadowSlant },
    tint: { value: new Color(color("bossShadow")) },
};
const material = new ShaderMaterial({
    uniforms,
    transparent: true,
    premultipliedAlpha: true,
    blending: MultiplyBlending,
    depthTest: false,
    depthWrite: false,
    vertexShader: "void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }",
    fragmentShader: [
        atmosphereChunk,
        "uniform mat4 airUnproject;",
        "uniform sampler2D plan;",
        "uniform vec2 centre;",
        "uniform vec2 size;",
        "uniform float beat;",
        "uniform vec2 slant;",
        "uniform vec3 tint;",
        "void main()",
        "{",
        "    vec2 c = airTexel();",
        "    vec3 surface = (airUnproject * vec4(c / airFrame * 2.0 - 1.0, depthAt(c) * 2.0 - 1.0, 1.0)).xyz;",
        "    vec2 off = surface.xz - slant * surface.y - centre;",
        // It swims along -z; its fluke, behind the pivot, looks shorter as it beats up and down.
        "    vec2 at = vec2(-off.y, off.x) / size;",
        "    at.x = at.x < -0.3 ? -0.3 + (at.x + 0.3) / beat : at.x;",
        "    if (max(abs(at.x), abs(at.y)) > 0.5) discard;",
        "    float shade = texture2D(plan, at + 0.5).r;",
        // Two steps, like the clouds' shadows.
        "    gl_FragColor = vec4(mix(vec3(1.0), tint, 0.5 * step(0.25, shade) + 0.5 * step(0.75, shade)), 1.0);",
        "}",
    ].join("\n"),
});
const mesh = new Mesh(new PlaneGeometry(2, 2), material);
mesh.frustumCulled = false;
mesh.visible = false;
// Under the haze and the smoke.
mesh.renderOrder = -1;
atmosphere.add(mesh);

// The whale seen from above, nose to the right: solid, in a rim of half the strength.
function paintPlan(solids: readonly BufferGeometry[]): CanvasTexture
{
    const canvas = document.createElement("canvas");
    canvas.width = sheet.length * paintScale;
    canvas.height = sheet.width * paintScale;
    const g = canvas.getContext("2d");
    if (!g) {throw new Error("Starwake needs a 2D canvas for the shadow.");}
    g.fillStyle = "#000";
    g.fillRect(0, 0, canvas.width, canvas.height);
    g.setTransform(paintScale, 0, 0, paintScale, canvas.width / 2, canvas.height / 2);
    const outline = new Path2D();
    for (const solid of solids)
    {
        const flat = solid.index ? solid.toNonIndexed() : solid;
        const position = flat.getAttribute("position");
        for (let i = 0; i < position.count; i += 3)
        {
            // All wound the same way, so overlapping faces add up instead of cutting holes.
            const [a, b, c] = [i, i + 1, i + 2].map(k => [position.getX(k), position.getZ(k)]) as [[number, number], [number, number], [number, number]];
            const area = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
            const [p, q] = area < 0 ? [c, b] : [b, c];
            outline.moveTo(...a);
            outline.lineTo(...p);
            outline.lineTo(...q);
            outline.closePath();
        }
    }
    g.strokeStyle = "#808080";
    g.lineWidth = rimWidth;
    g.lineJoin = "round";
    g.stroke(outline);
    g.fillStyle = "#fff";
    g.fill(outline);
    const texture = new CanvasTexture(canvas);
    texture.generateMipmaps = false;
    texture.minFilter = LinearFilter;
    return texture;
}

/** Whether the shadow is over the view, for the renderer to draw its scene. */
export function bossShadowShown(): boolean
{
    return mesh.visible;
}

/** Puts the shadow `pass` of its way across the view, from off its lower left (0) to off its upper right (1), or nowhere (null). */
export function updateBossShadow(pass: number | null): void
{
    mesh.visible = pass !== null;
    if (pass === null) {return;}
    uniforms.plan.value ??= paintPlan(whaleSolids());
    const scale = (isPortrait() ? grown.portrait : grown.landscape) * pixelWidth;
    const [length, width] = [sheet.length * scale, sheet.width * scale];
    uniforms.size.value.set(length, width);
    // A tile along its way is half a tile's width across the screen, whichever the frame.
    const reach = viewWidth / tileWidth + (length + width) / 2;
    const middle = screenOffsetToWorld(0, playCentre - viewHeight / 2);
    uniforms.centre.value.set(camera.x + middle.x, camera.y + middle.y + reach * (1 - 2 * pass));
    uniforms.beat.value = 0.85 + 0.15 * cos(pass * 4 * Math.PI);
}
