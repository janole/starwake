// Option A: the same pixel-art renderer at a pixel density k (1 = 480 × 270, 4/3 = 640 × 360,
// 2 = 960 × 540). Every painter draws to the resolution it gets, so more pixels mean more detail,
// not bigger pixels.
import type { Tower, Tree } from "../src/world.ts";
import type { Material } from "./scene.ts";
import { isSmooth, margin, place, stage } from "./stage.ts";
import { center, hash, props, screenHeading, shipAltitude, shipLength, shipMaterial, shipPath, shipZ, tileAt } from "./scene.ts";

const rgb = (hex: string): [number, number, number] => [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)];

const C = {
    bg: "#0b0a12",
    plaza: "#1c1f2b", plazaSeam: "#2a2f40", plazaTile: "#222634", plazaDark: "#171a24",
    street: "#14161f", streetGrain: "#191c26", streetLine: "#5a5f72", curb: "#30354a",
    grass: "#22432a", grassDark: "#1a3521", grassLight: "#2b5233", grassTuft: "#356b3d",
    earth: "#4d3d2b", earthDark: "#3f3123", earthLight: "#5a4834", pebble: "#6b5c47",
    rock: "#7a7064", rockLight: "#958a7c", rockShadow: "#2e251b",
    tower: "#3d4660", towerDark: "#323a52", towerShadow: "#252a3c", towerShadowDark: "#1e2232", towerEdge: "#56617f",
    towerBand: "#444e6a", towerBandShadow: "#2a3045",
    roof: "#525d7c", roofDark: "#454f6b", roofUnit: "#68749a",
    windowWarm: "#ffd27a", windowWarmDim: "#c99a4f", windowCool: "#9fe4ff", windowHot: "#fff4d6", windowOff: "#2b3042",
    neon: "#ff4fa3", neonCyan: "#4ff0ff", beacon: "#ff3b3b",
    leafLit: "#56a457", leaf: "#3a7a42", leafShadow: "#215230", leafDeep: "#163a22", trunk: "#4a3324", treeLine: "#0f2416",
    outline: "#0b0a14",
};
type Key = keyof typeof C;
const RGB = Object.fromEntries(Object.entries(C).map(([k, v]) => [k, rgb(v)])) as Record<Key, [number, number, number]>;

const shipTones: Record<Material, string[]> = {
    hull: ["#4a5370", "#7d89a8", "#b8c2d8", "#e8eef9"],
    hullDark: ["#23283a", "#353d55", "#525b78", "#6e7895"],
    canopy: ["#0f3f55", "#1f7ea3", "#3fb6d9", "#c8f6ff"],
    trim: ["#7a2a12", "#c4501f", "#ff7a3d", "#ffc09a"],
    glow: ["#fff1a8", "#fff1a8", "#fff1a8", "#fff1a8"],
};

function canvas(width: number, height: number): [HTMLCanvasElement, CanvasRenderingContext2D]
{
    const c = document.createElement("canvas");
    c.width = width;
    c.height = height;
    return [c, c.getContext("2d")!];
}

// A 4 × 4 Bayer matrix for ordered dithering between two tones.
const bayer = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];
const dither = (x: number, y: number, amount: number): boolean => bayer[(y & 3) * 4 + (x & 3)]! / 16 < amount;

// ---------- Ground: painted pixel by pixel from the inverse projection. ----------
function paintGround(k: number): { image: HTMLCanvasElement; ox: number; oy: number }
{
    const r = 22;
    const halfW = Math.ceil(r * 2 * 16 * k) + 2, halfH = Math.ceil(r * 2 * 8 * k) + 2;
    const ox = halfW, oy = halfH; // canvas position of the screen origin (x - y = 0, x + y = 0) relative to centre
    const [image, g] = canvas(halfW * 2, halfH * 2);
    const data = g.createImageData(image.width, image.height);
    const px = data.data;
    const fine = k >= 1.3;
    const c0x = (center.x - center.y) * 16 * k, c0y = (center.x + center.y) * 8 * k;
    for (let sy = 0; sy < image.height; sy++)
    {
        for (let sx = 0; sx < image.width; sx++)
        {
            const X = (sx + 0.5 - ox + c0x) / (16 * k), Y = (sy + 0.5 - oy + c0y) / (8 * k);
            const wx = (Y + X) / 2, wy = (Y - X) / 2;
            const tile = tileAt(wx, wy);
            let key: Key = "bg";
            if (tile)
            {
                const fx = wx - tile.x, fy = wy - tile.y;
                const n = hash(sx, sy, 3);
                // Distance to the tile's edges in screen pixels, so lines stay one pixel wide.
                const edge = Math.min(fx, 1 - fx, fy, 1 - fy) * 17.9 * k;
                if (tile.biome === "city" && !tile.street)
                {
                    key = edge < 1 ? "plazaSeam" : "plaza";
                    if (fine && key === "plaza")
                    {
                        const sub = Math.min(Math.abs(fx - 0.5), Math.abs(fy - 0.5)) * 17.9 * k;
                        if (sub < 0.6) { key = "plazaTile"; }
                        else if (n < 0.08) { key = "plazaDark"; }
                    }
                }
                else if (tile.street)
                {
                    key = n < (fine ? 0.18 : 0.1) ? "streetGrain" : "street";
                    // Dashed centre line along the street; curbs where it meets a block.
                    const alongX = tile.y % 4 === 0 && tile.x % 4 !== 0;
                    const across = alongX ? fy : fx, along = alongX ? wx : wy;
                    if (Math.abs(across - 0.5) * 17.9 * k < 0.6 && (along * 2) % 1 < 0.5) { key = "streetLine"; }
                    if (fine)
                    {
                        const nb = (dx: number, dy: number) => tileAt(wx + dx, wy + dy);
                        const block = (t: ReturnType<typeof nb>) => t !== undefined && t.biome === "city" && !t.street;
                        if ((fx * 17.9 * k < 1.2 && block(nb(-1, 0))) || ((1 - fx) * 17.9 * k < 1.2 && block(nb(1, 0)))
                            || (fy * 17.9 * k < 1.2 && block(nb(0, -1))) || ((1 - fy) * 17.9 * k < 1.2 && block(nb(0, 1)))) { key = "curb"; }
                    }
                }
                else if (tile.biome === "woods")
                {
                    key = tile.patch ? "grassDark" : "grass";
                    const tuft = hash(Math.floor(sx / (fine ? 1 : 2)), Math.floor(sy / (fine ? 1 : 2)), 4);
                    if (tuft < 0.07) { key = "grassLight"; }
                    else if (fine && tuft > 0.965) { key = "grassTuft"; }
                    else if (tuft > 0.93 && !tile.patch) { key = "grassDark"; }
                }
                else
                {
                    key = tile.patch ? "earthDark" : "earth";
                    if (n < 0.05) { key = "earthLight"; }
                    else if (fine && n > 0.985) { key = "pebble"; }
                    // A rock on some fallow tiles, flat enough to bake into the ground.
                    if (hash(tile.x, tile.y, 30) < 0.12)
                    {
                        const rx = (fx - 0.5 - (fy - 0.5)) * 16 * k, ry = (fx - 0.5 + fy - 0.5) * 8 * k;
                        const rr = (1.6 + hash(tile.x, tile.y, 31) * 1.6) * k;
                        const d = Math.hypot(rx, ry * 1.6);
                        if (d < rr) { key = rx + ry * 1.6 < -rr * 0.3 ? "rockLight" : "rock"; }
                        else if (d < rr + 1 && ry > 0) { key = "rockShadow"; }
                    }
                }
            }
            const [cr, cg, cb] = RGB[key];
            const i = (sy * image.width + sx) * 4;
            px[i] = cr; px[i + 1] = cg; px[i + 2] = cb; px[i + 3] = 255;
        }
    }
    g.putImageData(data, 0, 0);
    return { image, ox, oy };
}

// ---------- Towers ----------
interface Sprite { image: HTMLCanvasElement; ax: number; ay: number }

function paintTower(t: Tower, k: number, x: number, y: number): Sprite
{
    const hw = 2 * Math.round((t.halfWidth * k) / 2);
    const halfH = hw / 2;
    const h = Math.round(t.height * k);
    const fine = k >= 1.3, rich = k >= 1.9;
    const antenna = rich && t.height >= 56 && hash(x, y, 40) < 0.6;
    const top = antenna ? Math.round(12 * k) : 0;
    const [image, g] = canvas(hw * 2, top + halfH * 2 + h);
    const set = (key: Key, px: number, py: number, w = 1, hh = 1) => { g.fillStyle = C[key]; g.fillRect(px, py + top, w, hh); };
    const P = Math.round(4 * k), Q = Math.round(4 * k);
    const wh = Math.max(1, Math.round(P * 0.4)), ww = Math.max(2, Math.round(Q / 2));
    const rim: Key = t.variant % 2 === 0 ? "neon" : "neonCyan";
    for (let c = 0; c < hw * 2; c++)
    {
        const left = c < hw;
        const u = left ? c : hw * 2 - 1 - c;
        const rise = Math.floor(u / 2);
        const roofTop = halfH - 1 - rise, faceTop = halfH + rise + 1;
        set(fine && dither(c, 0, 0) ? "roofDark" : "roof", c, roofTop, 1, faceTop - roofTop);
        if (rich && faceTop - roofTop > 4) { set("roofDark", c, roofTop + 1); set("roofDark", c, faceTop - 2); }
        if (t.neon) { set(rim, c, roofTop); set(rim, c, faceTop - 1); }
        for (let yy = 0; yy < h; yy++)
        {
            let key: Key = left ? "tower" : "towerShadow";
            // Darker towards the street, dithered, once there are enough pixels to carry it.
            if (fine && dither(c, yy, (yy / h - 0.55) * 1.6)) { key = left ? "towerDark" : "towerShadowDark"; }
            if (rich && yy % P === P - 1) { key = left ? "towerBand" : "towerBandShadow"; }
            if (fine && left && c === hw - 1) { key = "towerEdge"; }
            set(key, c, faceTop + yy);
        }
        // Windows: a grid that follows the face's slant, cells Q columns wide and P rows tall.
        const cell = Math.floor(u / Q), inCell = u % Q;
        if (inCell >= 1 && inCell <= ww && u >= 2 && u <= hw - 2)
        {
            for (let floor = 0, yy = 2; yy + wh < h - 1; floor++, yy += P)
            {
                const roll = hash(cell * (left ? 1 : -1) + x * 7, floor + y * 13, 20 + t.variant);
                let key: Key = "windowOff";
                if (roll < 0.36) { key = left ? "windowWarm" : "windowWarmDim"; }
                else if (roll < 0.42) { key = "windowCool"; }
                else if (roll < 0.44) { key = "windowHot"; }
                if (!fine && key === "windowOff") { continue; }
                set(key, c, faceTop + yy, 1, wh);
                if (rich && key !== "windowOff" && inCell === 1) { set("windowHot", c, faceTop + yy); }
            }
        }
    }
    if (rich)
    {
        // A rooftop unit: a small iso box near the back of the roof.
        const uw = Math.max(4, Math.round(hw * 0.35)), uh = Math.round(3 * k);
        const cx = hw + Math.round(hw * 0.15), cy = halfH - 1;
        for (let c = -uw; c < uw; c++)
        {
            const fromEdge = c < 0 ? uw + c : uw - 1 - c;
            const rise = Math.floor(fromEdge / 2);
            set("roofUnit", cx + c, cy - uh - rise, 1, uh + rise * 2 - Math.floor(uw / 2) + uh);
            set(c < 0 ? "tower" : "towerShadow", cx + c, cy + rise - Math.floor(uw / 2) + uh, 1, uh);
        }
        if (antenna)
        {
            set("towerEdge", hw - 1, -top + 2, 1, top + halfH - 2);
            set("beacon", hw - 1, -top + 1, 1, 2);
        }
    }
    return { image, ax: hw, ay: top + h + halfH };
}

function paintTree(t: Tree, k: number): Sprite
{
    const cone = t.shape < 3;
    const radius = Math.round((cone ? 4 + t.shape : 4 + (t.shape - 3) * 2) * k);
    const crown = Math.round((cone ? 8 + t.shape * 4 : (4 + (t.shape - 3) * 2) * 2) * k);
    const trunkH = Math.round(3 * k), trunkW = Math.max(2, Math.round(2 * k));
    const fine = k >= 1.3;
    const pad = fine ? 1 : 0;
    const [image, g] = canvas(radius * 2 + pad * 2, crown + trunkH + pad * 2);
    const data = g.createImageData(image.width, image.height);
    const put = (key: Key, x: number, y: number) =>
    {
        const i = (y * image.width + x) * 4;
        const [r, gg, b] = RGB[key];
        data.data[i] = r; data.data[i + 1] = gg; data.data[i + 2] = b; data.data[i + 3] = 255;
    };
    for (let y = 0; y < trunkH; y++) { for (let x = 0; x < trunkW; x++) { put("trunk", pad + radius - Math.floor(trunkW / 2) + x, pad + crown + y); } }
    const tier = Math.max(3, Math.round(4 * k));
    for (let row = 0; row < crown; row++)
    {
        let half: number;
        if (cone)
        {
            half = 1 + Math.floor((row * (radius - 1)) / (crown - 1));
            // Tiers: each one starts a pixel narrower than the one above ends.
            if (fine && row % tier === 0 && row > 2) { half -= 1; }
        }
        else { const dy = row + 0.5 - radius; half = Math.round(Math.sqrt(Math.max(0, radius * radius - dy * dy))); }
        for (let col = radius - half; col < radius + half; col++)
        {
            // Light from the upper left; noise in clumps that shrink with the pixel size.
            const nx = (col + 0.5 - radius) / radius, ny = (row + 0.5 - crown / 2) / (crown / 2);
            const clump = hash(Math.floor(col / (fine ? 2 : 1)), Math.floor(row / (fine ? 2 : 1)), 50 + t.shape);
            const light = -nx * 0.7 - ny * 0.45 + (clump - 0.5) * (fine ? 0.9 : 0.5);
            let key: Key = light > 0.45 ? "leafLit" : light > -0.05 ? "leaf" : light > -0.6 ? "leafShadow" : "leafDeep";
            if (!fine && key === "leafDeep") { key = "leafShadow"; }
            if (!fine && key === "leafLit") { key = "leaf"; }
            if (cone && fine && row % tier === tier - 1) { key = key === "leafLit" ? "leaf" : "leafShadow"; }
            put(key, pad + col, pad + row);
        }
    }
    if (fine) { outline(data, RGB.treeLine); }
    g.putImageData(data, 0, 0);
    return { image, ax: pad + radius, ay: pad + crown + trunkH };
}

function outline(data: ImageData, colour: [number, number, number]): void
{
    const { width, height } = data;
    const src = new Uint8ClampedArray(data.data);
    const opaque = (x: number, y: number) => x >= 0 && y >= 0 && x < width && y < height && src[(y * width + x) * 4 + 3]! > 0;
    for (let y = 0; y < height; y++)
    {
        for (let x = 0; x < width; x++)
        {
            if (opaque(x, y)) { continue; }
            if (opaque(x - 1, y) || opaque(x + 1, y) || opaque(x, y - 1) || opaque(x, y + 1))
            {
                const i = (y * width + x) * 4;
                data.data[i] = colour[0]; data.data[i + 1] = colour[1]; data.data[i + 2] = colour[2]; data.data[i + 3] = 255;
            }
        }
    }
}

// ---------- Ship: the shared model sampled into voxels and sprite-stacked, lit per heading. ----------
const headings = 64;
const matIds: Material[] = ["hull", "hullDark", "canopy", "trim", "glow"];

function paintShip(k: number): { sprites: Sprite[]; shadows: Sprite[] }
{
    const S = Math.round(shipLength * k);
    const N = Math.ceil((shipZ.max - shipZ.min) * S);
    const v = 1 / S;
    const grid = new Int8Array(S * S * N).fill(-1);
    const at = (ix: number, iy: number, iz: number) => (ix < 0 || iy < 0 || iz < 0 || ix >= S || iy >= S || iz >= N ? -1 : grid[(iz * S + iy) * S + ix]!);
    for (let iz = 0; iz < N; iz++)
    {
        for (let iy = 0; iy < S; iy++)
        {
            for (let ix = 0; ix < S; ix++)
            {
                const m = shipMaterial(-0.5 + (ix + 0.5) * v, -0.5 + (iy + 0.5) * v, shipZ.min + (iz + 0.5) * v, v * 0.5);
                grid[(iz * S + iy) * S + ix] = m ? matIds.indexOf(m) : -1;
            }
        }
    }
    // Normals from the occupancy gradient over a 5³ neighbourhood.
    const normals = new Float32Array(S * S * N * 3);
    for (let iz = 0; iz < N; iz++)
    {
        for (let iy = 0; iy < S; iy++)
        {
            for (let ix = 0; ix < S; ix++)
            {
                if (at(ix, iy, iz) < 0) { continue; }
                let nx = 0, ny = 0, nz = 0;
                for (let dz = -2; dz <= 2; dz++)
                {
                    for (let dy = -2; dy <= 2; dy++)
                    {
                        for (let dx = -2; dx <= 2; dx++)
                        {
                            if (at(ix + dx, iy + dy, iz + dz) < 0) { nx += dx; ny += dy; nz += dz; }
                        }
                    }
                }
                const l = Math.hypot(nx, ny, nz);
                const i = ((iz * S + iy) * S + ix) * 3;
                if (l === 0) { normals[i + 2] = 1; continue; }
                normals[i] = nx / l; normals[i + 1] = ny / l; normals[i + 2] = nz / l;
            }
        }
    }
    const L = (() => { const l = [-0.55, -0.4, 0.75]; const n = Math.hypot(...l); return l.map(c => c / n) as [number, number, number]; })();
    const W = S + 4, Hs = Math.ceil(S / 2) + 4;
    const sprites: Sprite[] = [], shadows: Sprite[] = [];
    for (let h = 0; h < headings; h++)
    {
        const th = (h / headings) * Math.PI * 2, cos = Math.cos(th), sin = Math.sin(th);
        const [image, g] = canvas(W, Hs + N);
        const data = g.createImageData(W, Hs + N);
        const [simg, sg] = canvas(W, Hs);
        const sdata = sg.createImageData(W, Hs);
        for (let iz = 0; iz < N; iz++)
        {
            for (let v2 = 0; v2 < Hs; v2++)
            {
                for (let u = 0; u < W; u++)
                {
                    const dx = u + 0.5 - W / 2, dy = (v2 + 0.5 - Hs / 2) * 2;
                    const mx = (dx * cos + dy * sin) / S, my = (-dx * sin + dy * cos) / S;
                    const ix = Math.floor((mx + 0.5) * S), iy = Math.floor((my + 0.5) * S);
                    const m = at(ix, iy, iz);
                    if (m < 0) { continue; }
                    const ni = ((iz * S + iy) * S + ix) * 3;
                    const nx = normals[ni]!, ny = normals[ni + 1]!, nz = normals[ni + 2]!;
                    const sx = nx * cos - ny * sin, sy = nx * sin + ny * cos;
                    const d = sx * L[0] + sy * L[1] + nz * L[2];
                    const tone = d < -0.15 ? 0 : d < 0.35 ? 1 : d < 0.8 ? 2 : 3;
                    const mat = matIds[m]!;
                    const [r, gg, b] = rgb(shipTones[mat][mat === "trim" || mat === "hullDark" ? Math.min(tone, 2) : tone]!);
                    const i = ((v2 + N - 1 - iz) * W + u) * 4;
                    data.data[i] = r; data.data[i + 1] = gg; data.data[i + 2] = b; data.data[i + 3] = 255;
                    const si = (v2 * W + u) * 4;
                    sdata.data[si] = 5; sdata.data[si + 1] = 4; sdata.data[si + 2] = 12; sdata.data[si + 3] = 140;
                }
            }
        }
        outline(data, RGB.outline);
        g.putImageData(data, 0, 0);
        sg.putImageData(sdata, 0, 0);
        sprites.push({ image, ax: Math.floor(W / 2), ay: N - 1 + Math.floor(Hs / 2) });
        shadows.push({ image: simg, ax: Math.floor(W / 2), ay: Math.floor(Hs / 2) });
    }
    return { sprites, shadows };
}

// ---------- The frame ----------
export function startPixel(k: number, view: HTMLCanvasElement): void
{
    const W = Math.round(480 * k), H = Math.round(270 * k), M = margin;
    view.width = W + 2 * M;
    view.height = H + 2 * M;
    const g = view.getContext("2d", { alpha: false })!;
    g.imageSmoothingEnabled = false;
    // Smooth mode only: the ship on its own layer at its exact position, props in front of it on another.
    const box = stage(view);
    const [front, f] = canvas(view.width, view.height);
    const ship = paintShip(k);
    const [shipLayer, sg] = canvas(Math.max(...ship.sprites.map(s => s.image.width)), Math.max(...ship.sprites.map(s => s.image.height)));
    box.append(shipLayer, front);
    let px = 1;
    const fit = () =>
    {
        px = Math.max(1, Math.floor(Math.min(innerWidth / W, innerHeight / H)));
        box.style.width = W * px + "px";
        box.style.height = H * px + "px";
        for (const c of [view, front, shipLayer]) { c.style.width = c.width * px + "px"; c.style.height = c.height * px + "px"; }
    };
    fit();
    addEventListener("resize", fit);

    const ground = paintGround(k);
    const placed = props.map(p => ({
        x: p.x, y: p.y, depth: p.x + p.y + 1,
        sprite: p.prop.kind === "tower" ? paintTower(p.prop, k, p.x, p.y) : paintTree(p.prop, k),
        dx: p.prop.kind === "tree" ? p.prop.dx : 0, dy: p.prop.kind === "tree" ? p.prop.dy : 0,
    }));
    const proj = (x: number, y: number) => ({ x: (x - y) * 16 * k, y: (x + y) * 8 * k });
    const c0 = proj(center.x, center.y);

    const frame = (now: number) =>
    {
        const smooth = isSmooth();
        const t = window.spikeTime ?? now / 1000;
        const p = shipPath(t);
        const heading = screenHeading(p.vx, p.vy);
        const sp = proj(p.x, p.y);
        const lead = proj(p.vx * 1.2, p.vy * 1.2);
        // The exact camera, and the whole-texel camera the frame is drawn with.
        const camFX = sp.x + lead.x - W / 2, camFY = sp.y + lead.y - H / 2;
        const camX = smooth ? Math.floor(camFX) : Math.round(camFX), camY = smooth ? Math.floor(camFY) : Math.round(camFY);
        const fx = smooth ? camFX - camX : 0, fy = smooth ? camFY - camY : 0;
        g.fillStyle = C.bg;
        g.fillRect(0, 0, view.width, view.height);
        f.clearRect(0, 0, front.width, front.height);
        g.drawImage(ground.image, Math.round(c0.x - ground.ox - camX) + M, Math.round(c0.y - ground.oy - camY) + M);
        const hIndex = ((Math.round((heading / (Math.PI * 2)) * headings) % headings) + headings) % headings;
        const bx = Math.round(sp.x - camX) + M, by = Math.round(sp.y - camY) + M;
        const shadow = ship.shadows[hIndex]!;
        g.drawImage(shadow.image, bx - shadow.ax, by - shadow.ay);
        const shipDepth = p.x + p.y;
        const s = ship.sprites[hIndex]!;
        const bob = (Math.sin(t * 2.5) + 1) / 2 * k;
        if (smooth)
        {
            sg.clearRect(0, 0, shipLayer.width, shipLayer.height);
            sg.drawImage(s.image, 0, 0);
            place(shipLayer, (sp.x - camFX - s.ax) * px, (sp.y - camFY - shipAltitude * k - bob - s.ay) * px);
        }
        shipLayer.style.visibility = front.style.visibility = smooth ? "visible" : "hidden";
        const drawShip = () => g.drawImage(s.image, bx - s.ax, by - Math.round(shipAltitude * k) - Math.round(bob) - s.ay);
        let shipPassed = false;
        for (const q of placed)
        {
            if (!shipPassed && q.depth > shipDepth) { if (!smooth) { drawShip(); } shipPassed = true; }
            const sp2 = proj(q.x + 0.5, q.y + 0.5);
            const x = Math.round(sp2.x - camX + q.dx * k) + M, y = Math.round(sp2.y - camY + q.dy * k) + M;
            if (x + q.sprite.image.width < -10 || x - q.sprite.image.width > W + 10 || y - q.sprite.image.height > H + 10 || y < -10) { continue; }
            (smooth && shipPassed ? f : g).drawImage(q.sprite.image, x - q.sprite.ax, y - q.sprite.ay);
        }
        if (!shipPassed && !smooth) { drawShip(); }
        place(view, -(M + fx) * px, -(M + fy) * px);
        place(front, -(M + fx) * px, -(M + fy) * px);
        requestAnimationFrame(frame);
    };
    placed.sort((a, b) => a.depth - b.depth);
    requestAnimationFrame(frame);
}

declare global { interface Window { spikeTime?: number; spikeReady?: boolean } }
