// Options C and "pixel 3D": the shared scene as real 3D in Three.js, viewed through an orthographic
// camera at the game's 2:1 isometric angle (30° down, 45° round). "full" renders at screen
// resolution with glow and haze; "pixel" renders at 480 × 270 or 640 × 360 with banded toon light,
// edge outlines and a camera snapped to whole texels, then scales up by whole pixels.
import * as THREE from "three";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { RenderPixelatedPass } from "three/examples/jsm/postprocessing/RenderPixelatedPass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";

import type { Material, Shape } from "./scene.ts";
import { isSmooth, margin, place, stage } from "./stage.ts";
import { center, hash, props, radius, shipAltitude, shipLength, shipPath, shipShapes, tiles } from "./scene.ts";

// Game pixels to world units: a tile is 1 unit; 32 px of tile width is √2 units across the screen.
const pxH = 1 / 22.63; // horizontal game pixels
const pxV = 1 / 19.6; // vertical game pixels (heights foreshortened by cos 30°)

export interface ThreeOptions { mode: "full" | "pixel"; base?: number }

export function startThree(view: HTMLCanvasElement, options: ThreeOptions): void
{
    const pixel = options.mode === "pixel";
    const baseW = options.base ?? 480, baseH = (baseW * 9) / 16;
    const renderer = new THREE.WebGLRenderer({ canvas: view, antialias: !pixel });
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = pixel ? THREE.BasicShadowMap : THREE.PCFShadowMap;
    renderer.toneMapping = pixel ? THREE.NoToneMapping : THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.1;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color("#0b0a12");
    if (!pixel) { scene.fog = new THREE.Fog("#1a1230", 46, 74); }

    // Banded light for the pixel look: four flat steps instead of a smooth falloff.
    const steps = new THREE.DataTexture(new Uint8Array([95, 95, 95, 255, 150, 150, 150, 255, 205, 205, 205, 255, 255, 255, 255, 255]), 4, 1);
    steps.minFilter = steps.magFilter = THREE.NearestFilter;
    steps.needsUpdate = true;
    const mat = (p: { color: string; emissive?: string; emissiveIntensity?: number; map?: THREE.Texture; emissiveMap?: THREE.Texture; metalness?: number; roughness?: number; flat?: boolean }) =>
        pixel
            ? new THREE.MeshToonMaterial({ color: p.color, gradientMap: steps, emissive: p.emissive ?? "#000", emissiveIntensity: p.emissiveIntensity ?? 1, map: p.map ?? null, emissiveMap: p.emissiveMap ?? null })
            : new THREE.MeshStandardMaterial({ color: p.color, emissive: p.emissive ?? "#000", emissiveIntensity: p.emissiveIntensity ?? 1, map: p.map ?? null, emissiveMap: p.emissiveMap ?? null, metalness: p.metalness ?? 0, roughness: p.roughness ?? 0.85, flatShading: p.flat ?? false });

    // ----- Ground: one plane with a painted texture, 32 texels per tile. -----
    const span = radius * 2 + 1, tpx = 32;
    const groundCanvas = document.createElement("canvas");
    groundCanvas.width = groundCanvas.height = span * tpx;
    const g = groundCanvas.getContext("2d")!;
    for (const t of tiles)
    {
        const x0 = (t.x - center.x + radius) * tpx, y0 = (t.y - center.y + radius) * tpx;
        if (t.biome === "city" && !t.street)
        {
            g.fillStyle = "#1c1f2b"; g.fillRect(x0, y0, tpx, tpx);
            g.fillStyle = "#2a2f40"; g.fillRect(x0, y0, tpx, 1); g.fillRect(x0, y0, 1, tpx);
            g.fillStyle = "#222634"; g.fillRect(x0 + tpx / 2, y0, 1, tpx); g.fillRect(x0, y0 + tpx / 2, tpx, 1);
        }
        else if (t.street)
        {
            g.fillStyle = "#14161f"; g.fillRect(x0, y0, tpx, tpx);
            g.fillStyle = "#5a5f72";
            const alongX = t.y % 4 === 0 && t.x % 4 !== 0;
            for (let d = 2; d < tpx; d += 16) { if (alongX) { g.fillRect(x0 + d, y0 + tpx / 2 - 1, 8, 2); } else { g.fillRect(x0 + tpx / 2 - 1, y0 + d, 2, 8); } }
        }
        else
        {
            const woods = t.biome === "woods";
            g.fillStyle = woods ? (t.patch ? "#1a3521" : "#22432a") : (t.patch ? "#3f3123" : "#4d3d2b");
            g.fillRect(x0, y0, tpx, tpx);
            for (let i = 0; i < 40; i++)
            {
                const h = hash(t.x * 64 + i, t.y, 9);
                g.fillStyle = woods ? (h < 0.5 ? "#2b5233" : "#183019") : (h < 0.5 ? "#5a4834" : "#3a2d20");
                g.fillRect(x0 + Math.floor(hash(t.x, t.y * 64 + i, 10) * tpx), y0 + Math.floor(hash(t.x + i, t.y, 11) * tpx), 2, 2);
            }
        }
    }
    const groundTexture = new THREE.CanvasTexture(groundCanvas);
    groundTexture.colorSpace = THREE.SRGBColorSpace;
    groundTexture.anisotropy = 8;
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(span, span), mat({ color: "#ffffff", map: groundTexture }));
    ground.rotation.x = -Math.PI / 2;
    ground.position.set(center.x + 0.5, 0, center.y + 0.5);
    ground.receiveShadow = true;
    scene.add(ground);

    // ----- Towers: boxes with a tiling window texture, lit windows emissive. -----
    const facadeCanvas = document.createElement("canvas"), glowCanvas = document.createElement("canvas");
    facadeCanvas.width = glowCanvas.width = 64;
    facadeCanvas.height = glowCanvas.height = 256;
    const fg = facadeCanvas.getContext("2d")!, gg = glowCanvas.getContext("2d")!;
    fg.fillStyle = "#8a93ad"; fg.fillRect(0, 0, 64, 256);
    gg.fillStyle = "#000"; gg.fillRect(0, 0, 64, 256);
    for (let row = 0; row < 16; row++)
    {
        fg.fillStyle = "#9aa3bd"; fg.fillRect(0, row * 16 + 15, 64, 1);
        for (let col = 0; col < 4; col++)
        {
            const roll = hash(col, row, 77);
            fg.fillStyle = "#30364a"; fg.fillRect(col * 16 + 3, row * 16 + 4, 10, 8);
            if (roll < 0.45)
            {
                const c = roll < 0.06 ? "#9fe4ff" : roll < 0.09 ? "#fff4d6" : "#ffc560";
                fg.fillStyle = c; fg.fillRect(col * 16 + 3, row * 16 + 4, 10, 8);
                gg.fillStyle = c; gg.fillRect(col * 16 + 3, row * 16 + 4, 10, 8);
            }
        }
    }
    const facade = new THREE.CanvasTexture(facadeCanvas), glow = new THREE.CanvasTexture(glowCanvas);
    for (const t of [facade, glow]) { t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8; }
    const roofMaterial = mat({ color: "#525d7c" });
    const neonMaterials = { pink: mat({ color: "#ff4fa3", emissive: "#ff4fa3", emissiveIntensity: pixel ? 1 : 1.6 }), cyan: mat({ color: "#4ff0ff", emissive: "#4ff0ff", emissiveIntensity: pixel ? 1 : 1.6 }) };
    const beacon = mat({ color: "#ff3b3b", emissive: "#ff3b3b", emissiveIntensity: pixel ? 1 : 4 });
    const towerMaterials = new Map<string, THREE.Material>();
    const leaf = mat({ color: "#3a7a42", flat: true }), trunk = mat({ color: "#4a3324" });
    const coneGeos = [0, 1, 2].map(s => new THREE.ConeGeometry((4 + s) * pxH * 1.2, (8 + s * 4) * pxV, 7));
    const blobGeos = [0, 1].map(s => new THREE.IcosahedronGeometry((4 + s * 2) * pxH * 1.1, 1));
    const trunkGeo = new THREE.CylinderGeometry(0.03, 0.04, 3 * pxV, 5);

    for (const { x, y, prop } of props)
    {
        if (prop.kind === "tower")
        {
            const side = prop.halfWidth / 16, h = prop.height * pxV;
            const floors = prop.height / 4 / 16;
            const key = `${prop.halfWidth}:${prop.height}:${prop.variant}`;
            let wall = towerMaterials.get(key);
            if (!wall)
            {
                const f = facade.clone(), e = glow.clone();
                for (const t of [f, e]) { t.repeat.set(side * (pixel ? 1.1 : 1.6), floors * (pixel ? 0.7 : 1)); t.offset.set(prop.variant * 0.25, prop.variant * 0.37); t.needsUpdate = true; }
                wall = mat({ color: "#4a5470", map: f, emissive: "#ffffff", emissiveMap: e, emissiveIntensity: pixel ? 1 : 0.9, roughness: 0.6, metalness: 0.2 });
                towerMaterials.set(key, wall);
            }
            const box = new THREE.Mesh(new THREE.BoxGeometry(side, h, side), [wall, wall, roofMaterial, wall, wall, wall]);
            box.position.set(x + 0.5, h / 2, y + 0.5);
            box.castShadow = box.receiveShadow = true;
            scene.add(box);
            if (prop.neon)
            {
                const m = prop.variant % 2 === 0 ? neonMaterials.pink : neonMaterials.cyan;
                const th = 0.035;
                for (const [dx, dz, w, d] of [[0, side / 2, side, th], [0, -side / 2, side, th], [side / 2, 0, th, side], [-side / 2, 0, th, side]] as const)
                {
                    const rim = new THREE.Mesh(new THREE.BoxGeometry(w + th, th, d + th), m);
                    rim.position.set(x + 0.5 + dx, h + th / 2, y + 0.5 + dz);
                    scene.add(rim);
                }
            }
            if (prop.height >= 56 && hash(x, y, 40) < 0.6)
            {
                const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.55, 4), roofMaterial);
                mast.position.set(x + 0.5, h + 0.275, y + 0.5);
                scene.add(mast);
                const light = new THREE.Mesh(new THREE.SphereGeometry(0.03, 6, 4), beacon);
                light.position.set(x + 0.5, h + 0.56, y + 0.5);
                scene.add(light);
            }
        }
        else
        {
            const ox = prop.dx / 32 + prop.dy / 16, oy = prop.dy / 16 - prop.dx / 32;
            const cone = prop.shape < 3;
            const crownGeo = cone ? coneGeos[prop.shape]! : blobGeos[prop.shape - 3]!;
            crownGeo.computeBoundingBox();
            const crownH = crownGeo.boundingBox!.max.y - crownGeo.boundingBox!.min.y;
            const crown = new THREE.Mesh(crownGeo, leaf);
            const trunkH = 3 * pxV;
            crown.position.set(x + 0.5 + ox, trunkH + crownH / 2, y + 0.5 + oy);
            crown.rotation.y = hash(x, y, 60) * 6;
            crown.castShadow = true;
            const stem = new THREE.Mesh(trunkGeo, trunk);
            stem.position.set(x + 0.5 + ox, trunkH / 2, y + 0.5 + oy);
            scene.add(crown, stem);
        }
    }

    // ----- Ship: meshes built from the same shapes the pixel renderer samples. -----
    const shipMaterials: Record<Material, THREE.Material> = {
        hull: mat({ color: "#9aa5bf", metalness: 0.3, roughness: 0.5 }),
        hullDark: mat({ color: "#525b78", metalness: 0.5, roughness: 0.5 }),
        canopy: mat({ color: "#3fb6d9", emissive: "#0d4a60", metalness: 0.1, roughness: 0.1 }),
        trim: mat({ color: "#ff7a3d", roughness: 0.5 }),
        glow: mat({ color: "#fff1a8", emissive: "#ffcf6a", emissiveIntensity: pixel ? 1.2 : 3 }),
    };
    const model = new THREE.Group();
    for (const s of shipShapes) { model.add(shapeMesh(s, shipMaterials[s.material])); }
    model.scale.setScalar(shipLength * pxH);
    model.traverse(o => { if (o instanceof THREE.Mesh) { o.castShadow = true; } });
    const ship = new THREE.Group();
    const bankGroup = new THREE.Group();
    bankGroup.add(model);
    ship.add(bankGroup);
    scene.add(ship);
    const engineLight = new THREE.PointLight("#ffb050", pixel ? 0 : 0.6, 1.0, 2);
    engineLight.position.set(-0.6 * shipLength * pxH, 0, 0);
    bankGroup.add(engineLight);

    // ----- Light: a cold moon with shadows, a dim purple sky fill. -----
    scene.add(new THREE.HemisphereLight("#6a70b0", "#2a2030", pixel ? 1.6 : 1.8));
    const moon = new THREE.DirectionalLight("#b4c0ff", pixel ? 2.4 : 2.4);
    moon.castShadow = true;
    moon.shadow.mapSize.set(2048, 2048);
    Object.assign(moon.shadow.camera, { left: -16, right: 16, top: 16, bottom: -16, near: 0.5, far: 60 });
    moon.shadow.bias = -0.0008;
    scene.add(moon, moon.target);

    // ----- Camera and output. -----
    const frustumH = 270 * pxH; // the same framing as the 480 × 270 game
    const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 1, 200);
    const offset = new THREE.Vector3(1, Math.SQRT2 * Math.tan(Math.PI / 6), 1).normalize().multiplyScalar(55);
    const composer = new EffectComposer(renderer);
    let pixelPass: RenderPixelatedPass | null = null;
    if (pixel)
    {
        pixelPass = new RenderPixelatedPass(1, scene, camera, { normalEdgeStrength: 0.35, depthEdgeStrength: 0.5 });
        composer.addPass(pixelPass);
    }
    else
    {
        composer.addPass(new RenderPass(scene, camera));
        composer.addPass(new UnrealBloomPass(new THREE.Vector2(256, 256), 0.45, 0.35, 0.9));
    }
    composer.addPass(new OutputPass());

    const box = pixel ? stage(view) : null;
    let px = 1;
    const fit = () =>
    {
        let w: number, h: number;
        if (pixel)
        {
            const s = Math.max(1, Math.floor(Math.min(innerWidth / baseW, innerHeight / baseH)));
            w = (baseW + 2 * margin) * s; h = (baseH + 2 * margin) * s;
            px = s;
            box!.style.width = baseW * s + "px";
            box!.style.height = baseH * s + "px";
            renderer.setPixelRatio(1);
            pixelPass!.setPixelSize(s);
        }
        else
        {
            const aspect = 16 / 9;
            w = Math.min(innerWidth, innerHeight * aspect); h = w / aspect;
            renderer.setPixelRatio(devicePixelRatio);
        }
        renderer.setSize(w, h);
        composer.setPixelRatio(renderer.getPixelRatio());
        composer.setSize(w, h);
        // Pixel mode renders a one-texel margin round the frame for the smooth camera to shift into.
        const extra = pixel ? (frustumH / baseH) * margin : 0;
        const halfH = frustumH / 2 + extra, halfW = (frustumH / 2) * (16 / 9) + extra;
        Object.assign(camera, { left: -halfW, right: halfW, top: halfH, bottom: -halfH });
        camera.updateProjectionMatrix();
    };
    fit();
    addEventListener("resize", fit);

    let lastYaw: number | null = null, bank = 0;
    const right = new THREE.Vector3(), up = new THREE.Vector3(), forward = new THREE.Vector3();
    const frame = (now: number) =>
    {
        const t = window.spikeTime ?? now / 1000;
        const p = shipPath(t);
        const yaw = Math.atan2(-p.vy, p.vx);
        if (lastYaw !== null)
        {
            const turn = Math.atan2(Math.sin(yaw - lastYaw), Math.cos(yaw - lastYaw));
            bank += (THREE.MathUtils.clamp(-turn * 25, -0.5, 0.5) - bank) * 0.1;
        }
        lastYaw = yaw;
        if (window.spikeTime !== undefined) { bank = 0.25; }
        const bob = (Math.sin(t * 2.5) + 1) / 2 * pxV;
        ship.position.set(p.x, shipAltitude * pxV + bob, p.y);
        ship.rotation.y = yaw;
        bankGroup.rotation.x = bank;

        const target = new THREE.Vector3(p.x + p.vx * 1.2, 0, p.y + p.vy * 1.2);
        camera.position.copy(target).add(offset);
        camera.lookAt(target);
        camera.updateMatrixWorld();
        if (pixel)
        {
            // Snap the camera to the low-res texel grid along its own axes, so the world never shimmers.
            camera.matrixWorld.extractBasis(right, up, forward);
            const texel = frustumH / baseH;
            const r = camera.position.dot(right) / texel, u = camera.position.dot(up) / texel, f = camera.position.dot(forward);
            camera.position.copy(right.clone().multiplyScalar(Math.round(r) * texel))
                .add(up.clone().multiplyScalar(Math.round(u) * texel))
                .add(forward.clone().multiplyScalar(f));
            camera.updateMatrixWorld();
            // Smooth: shift the scaled-up frame by what the snap left out (camera right → world left, up → down).
            const dr = isSmooth() ? r - Math.round(r) : 0, du = isSmooth() ? u - Math.round(u) : 0;
            place(view, -(margin + dr) * px, -(margin - du) * px);
        }
        moon.position.copy(target).add(new THREE.Vector3(-9, 12, -2));
        moon.target.position.copy(target);
        composer.render();
        requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
}

function shapeMesh(s: Shape, material: THREE.Material): THREE.Mesh
{
    // Ship units: x forward, y right, z up. Three: X forward, Y up, Z = ship y.
    if (s.kind === "ellipsoid")
    {
        const m = new THREE.Mesh(new THREE.SphereGeometry(1, 24, 16), material);
        m.scale.set(s.r[0], s.r[2], s.r[1]);
        m.position.set(s.c[0], s.c[2], s.c[1]);
        return m;
    }
    if (s.kind === "tube")
    {
        const m = new THREE.Mesh(new THREE.CylinderGeometry(s.radius, s.radius * 0.9, s.length, 16), material);
        m.rotation.z = Math.PI / 2;
        m.position.set(s.c[0], s.c[2], s.c[1]);
        return m;
    }
    const outline = new THREE.Shape(s.poly.map(([a, b]) => new THREE.Vector2(a, b)));
    if (s.kind === "plate")
    {
        const m = new THREE.Mesh(new THREE.ExtrudeGeometry(outline, { depth: s.z1 - s.z0, bevelEnabled: false }), material);
        m.rotation.x = Math.PI / 2; // shape (x, y) → (X, Z); extrusion runs down from z1
        m.position.y = s.z1;
        return m;
    }
    const m = new THREE.Mesh(new THREE.ExtrudeGeometry(outline, { depth: s.y1 - s.y0, bevelEnabled: false }), material);
    m.position.z = s.y0;
    return m;
}
