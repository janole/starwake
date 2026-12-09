import { Color, DataArrayTexture, LinearFilter, LinearMipmapLinearFilter, RepeatWrapping, SRGBColorSpace } from "three";

import type { Role } from "./palette.ts";
import { color } from "./palette.ts";
import type { Skin } from "./structures.ts";
import { hash } from "./world.ts";

// The structure kit's skins, painted in code: one layer each in two texture arrays, the surface
// and its emissive twin (black glows not at all). A wall layer is 8 floors of 8 windows and
// repeats along walls; a roof layer is one tile, centred on the roof, with its marks kept to the
// middle so smaller roofs still show them.

/** Texels along each side of an atlas layer. */
const size = 128;
const cell = size / 8;

/** The atlas layers in order; a part's skin is its layer index. */
export const skins: readonly Skin[] = ["plain", "glow", "windows", "windowsSparse", "windowsDense", "hall", "hab", "core", "sign", "roof", "vents", "fans", "helipad", "solar", "skylight", "hazard", "rails", "flame", "tank", "ribs", "shed", "shedRoof", "plant", "plantRoof", "acid", "bunker", "bunkerRoof", "wall", "hangarDoor", "stripes", "beam", "blink"];

type Paint = Role | "white";

interface Brush {
    rect(paint: Paint, x: number, y: number, width: number, height: number): void;
    disc(paint: Paint, x: number, y: number, radius: number): void;
    glowRect(paint: Paint, x: number, y: number, width: number, height: number): void;
}

function wallTone(role: Role): string
{
    return "#" + new Color(color("tower")).multiply(new Color(color(role))).getHexString();
}

// Wall layers are lit as the placeholder towers were: every texel times the tower colour.
const wallSkins = new Set<Skin>(["windows", "windowsSparse", "windowsDense", "hall"]);

function style(paint: Paint, wall: boolean): string
{
    if (paint === "white") {return "#fff";}
    return wall ? wallTone(paint) : color(paint);
}

function windows(brush: Brush, lit: number, salt: number): void
{
    brush.rect("facade", 0, 0, size, size);
    for (let row = 0; row < 8; row++)
    {
        brush.rect("facadeLedge", 0, row * cell + cell - 1, size, 1);
        for (let column = 0; column < 8; column++)
        {
            const roll = hash(column, row, salt);
            const glow: Role = roll < lit * 0.13 ? "windowCool" : roll < lit * 0.2 ? "windowWhite" : "window";
            brush.rect(roll < lit ? glow : "windowDark", column * cell + 3, row * cell + 4, 10, 8);
            if (roll < lit) {brush.glowRect(glow, column * cell + 3, row * cell + 4, 10, 8);}
        }
    }
}

// Each layer paints onto a white surface and a black glow; walls fill themselves.
const painters: Record<Skin, (brush: Brush) => void> = {
    plain: () => undefined,
    glow: brush => { brush.glowRect("white", 0, 0, size, size); },
    // Glows like `glow`; the kit's shader makes parts in this layer flicker on the scene clock.
    flame: brush => { brush.glowRect("white", 0, 0, size, size); },
    // Glows like `glow`; the kit's shader fades parts in this layer slowly up and down, as warning lights.
    blink: brush => { brush.glowRect("white", 0, 0, size, size); },
    // Tank shell: welded rings of panels, streaked with rust below the seams.
    tank: brush =>
    {
        brush.rect("refineryTankPanel", 0, 0, size, size);
        for (let y = 0; y < size; y += 2 * cell)
        {
            brush.rect("refineryTankSeam", 0, y, size, 3);
            for (let x = (y / cell) % 4 === 0 ? 0 : cell; x < size; x += 2 * cell) {brush.rect("refineryTankSeam", x, y, 1, 2 * cell);}
        }
        for (let i = 0; i < 26; i++)
        {
            const [x, y] = [Math.floor(hash(i, 0, 84) * size), Math.floor(hash(i, 1, 84) * 8) * 2 * cell + 2];
            brush.rect("refineryTankStreak", x, y, 2 + Math.floor(hash(i, 2, 84) * 3), 4 + Math.floor(hash(i, 3, 84) * 18));
        }
    },
    // A refinery shed: corrugated panels with a strip of small sodium windows every two floors.
    shed: brush =>
    {
        brush.rect("refineryShed", 0, 0, size, size);
        for (let x = 0; x < size; x += 4) {brush.rect("refineryShedSeam", x, 0, 1, size);}
        for (let y = 0; y < size; y += 2 * cell)
        {
            brush.rect("refineryShedSeam", 0, y + 2 * cell - 2, size, 2);
            for (let x = 3; x < size; x += 10)
            {
                const lit = hash(x, y, 85) < 0.55;
                brush.rect(lit ? "refineryWindow" : "colonyWindowDark", x, y + 5, 6, 4);
                if (lit) {brush.glowRect("refineryWindow", x, y + 5, 6, 4);}
            }
        }
    },
    // A shed roof: corrugated sheet in ridges, with a ridge vent along the middle.
    shedRoof: brush =>
    {
        brush.rect("refineryShed", 0, 0, size, size);
        for (let y = 0; y < size; y += 6) {brush.rect(y % 12 === 0 ? "refineryShedRidge" : "refineryShedSeam", 0, y, size, 2);}
        brush.rect("refineryShedSeam", 0, 58, size, 12);
        brush.rect("refineryShedRidge", 0, 62, size, 4);
    },
    // Corrugated sheet: vertical ribs, for containers.
    ribs: brush =>
    {
        for (let x = 0; x < size; x += 8) {brush.rect("refineryRibDark", x, 0, 3, size);}
        brush.rect("refineryRibDark", 0, 0, size, 2);
    },
    // Mine plant concrete: big panels streaked with rust, and a few small sodium windows.
    plant: brush =>
    {
        brush.rect("miningPanel", 0, 0, size, size);
        for (let x = 0; x < size; x += 2 * cell) {brush.rect("miningPanelSeam", x, 0, 2, size);}
        for (let row = 0; row < 8; row++)
        {
            brush.rect("miningPanelSeam", 0, row * cell + cell - 2, size, 2);
            for (let column = 0; column < 8; column++)
            {
                const roll = hash(column, row, 86);
                if (roll < 0.12)
                {
                    brush.rect("miningPanelRust", column * cell + 2, row * cell, 3, cell + Math.floor(hash(column, row, 87) * cell));
                }
                if (column % 2 === 1 || roll > 0.5) {continue;}
                const lit = roll < 0.3;
                brush.rect(lit ? "miningWindow" : "colonyWindowDark", column * cell + 5, row * cell + 5, 7, 5);
                if (lit) {brush.glowRect("miningWindow", column * cell + 5, row * cell + 5, 7, 5);}
            }
        }
    },
    // Mine plant roof: concrete slabs with seams and a couple of dark stains.
    plantRoof: brush =>
    {
        brush.rect("miningPlantRoof", 0, 0, size, size);
        for (let i = 16; i < size; i += 32)
        {
            brush.rect("miningPlantRoofDark", i, 0, 2, size);
            brush.rect("miningPlantRoofDark", 0, i, size, 2);
        }
        brush.rect("miningPlantRoofDark", 40, 52, 22, 14);
        brush.rect("miningPlantRoofDark", 74, 30, 12, 10);
    },
    // Acid: a smooth glowing body with a few ripple rings and bubbles, glow and surface alike.
    acid: brush =>
    {
        const both = (paint: Paint, x: number, y: number, width: number, height: number): void =>
        {
            brush.rect(paint, x, y, width, height);
            brush.glowRect(paint, x, y, width, height);
        };
        brush.rect("miningAcidBody", 0, 0, size, size);
        brush.glowRect("miningAcidGlow", 0, 0, size, size);
        for (let i = 0; i < 2; i++)
        {
            // A ripple ring of short dashes.
            const [cx, cy, radius] = [24 + hash(i, 0, 88) * 80, 24 + hash(i, 1, 88) * 80, 10 + hash(i, 2, 88) * 10];
            for (let a = 0; a < 16; a++)
            {
                const angle = (a / 16) * Math.PI * 2;
                both("miningAcid", Math.round(cx + Math.cos(angle) * radius * 1.4), Math.round(cy + Math.sin(angle) * radius * 0.8), 3, 2);
            }
        }
        for (let i = 0; i < 5; i++)
        {
            both("miningAcidFoam", 4 + Math.floor(hash(i, 3, 88) * (size - 8)), 4 + Math.floor(hash(i, 4, 88) * (size - 8)), 3, 3);
        }
    },
    // Outpost concrete: big panels with narrow slit windows every other floor, a few lit cold white.
    bunker: brush =>
    {
        brush.rect("outpostPanel", 0, 0, size, size);
        for (let x = 0; x < size; x += 2 * cell) {brush.rect("outpostPanelSeam", x, 0, 2, size);}
        for (let row = 0; row < 8; row++)
        {
            brush.rect("outpostPanelSeam", 0, row * cell + cell - 2, size, 2);
            if (row % 2 === 1) {continue;}
            for (let column = 0; column < 8; column++)
            {
                const roll = hash(column, row, 89);
                if (roll > 0.4) {continue;}
                const lit = roll < 0.12;
                brush.rect(lit ? "outpostSlit" : "outpostSlitDark", column * cell + 2, row * cell + 6, 12, 3);
                if (lit) {brush.glowRect("outpostSlit", column * cell + 2, row * cell + 6, 12, 3);}
            }
        }
    },
    // Outpost roof: dark slabs with seams and a hatch.
    bunkerRoof: brush =>
    {
        brush.rect("outpostRoof", 0, 0, size, size);
        for (let i = 0; i < size; i += 32)
        {
            brush.rect("outpostRoofSeam", i, 0, 2, size);
            brush.rect("outpostRoofSeam", 0, i, size, 2);
        }
        brush.rect("outpostRoofSeam", 70, 40, 16, 16);
        brush.rect("outpostWallTop", 72, 42, 12, 12);
    },
    // The perimeter wall: tall concrete panels, now and then one slashed with red warning stripes.
    wall: brush =>
    {
        brush.rect("outpostPanel", 0, 0, size, size);
        for (let x = 0; x < size; x += 32)
        {
            brush.rect("outpostPanelSeam", x, 0, 3, size);
            for (let y = 0; y < size; y += 32)
            {
                brush.rect("outpostPanelSeam", x, y + 30, 32, 2);
                if (hash(x, y, 90) > 0.2) {continue;}
                for (let d = 0; d < 3; d++)
                {
                    for (let t = 0; t < 14; t++) {brush.rect("outpostStripe", x + 6 + d * 8 + t / 2, y + 8 + t, 4, 1);}
                }
            }
        }
    },
    // A hangar door: dark slats, with a dim warm strip of light along its foot.
    hangarDoor: brush =>
    {
        brush.rect("outpostSlitDark", 0, 0, size, size);
        for (let y = 0; y < size; y += 8) {brush.rect("outpostHangarDoor", 0, y + 2, size, 5);}
        brush.rect("outpostHangarStrip", 0, size - 6, size, 4);
        brush.glowRect("outpostHangarStrip", 0, size - 6, size, 4);
    },
    // Hazard stripes over a whole layer, for barriers and bands.
    stripes: brush =>
    {
        for (let y = 0; y < size; y++)
        {
            for (let x = 0; x < size; x++) {brush.rect((x + y) % 16 < 8 ? "outpostHazard" : "outpostHazardDark", x, y, 1, 1);}
        }
    },
    // Glows like `glow`; the kit's shader sweeps parts in this layer round their tip and draws them in a sparse dither, as a searchlight's beam.
    beam: brush =>
    {
        brush.rect("outpostSlitDark", 0, 0, size, size);
        brush.glowRect("white", 0, 0, size, size);
    },
    windows: brush => { windows(brush, 0.45, 77); },
    windowsSparse: brush => { windows(brush, 0.2, 78); },
    windowsDense: brush => { windows(brush, 0.7, 79); },
    // Corrugated panels with a strip of small high windows every two floors.
    hall: brush =>
    {
        for (let x = 0; x < size; x += 4) {brush.rect(x % 8 === 0 ? "facadeLedge" : "facade", x, 0, 4, size);}
        for (let y = 0; y < size; y += 2 * cell)
        {
            brush.rect("facadeLedge", 0, y + 2 * cell - 1, size, 1);
            for (let x = 2; x < size; x += 8)
            {
                const lit = hash(x, y, 80) < 0.3;
                brush.rect(lit ? "window" : "windowDark", x, y + 4, 4, 3);
                if (lit) {brush.glowRect("window", x, y + 4, 4, 3);}
            }
        }
    },
    // Colony wall panels with small sodium windows, some panels blank.
    hab: brush =>
    {
        brush.rect("colonyPanel", 0, 0, size, size);
        for (let x = 0; x < size; x += 2 * cell) {brush.rect("colonyPanelSeam", x, 0, 1, size);}
        for (let row = 0; row < 8; row++)
        {
            brush.rect("colonyPanelSeam", 0, row * cell + cell - 2, size, 2);
            for (let column = 0; column < 8; column++)
            {
                const roll = hash(column, row, 82);
                if (roll > 0.85) {continue;}
                const glow: Role = roll < 0.06 ? "colonyWindowHot" : "colonyWindow";
                brush.rect(roll < 0.4 ? glow : "colonyWindowDark", column * cell + 4, row * cell + 4, 8, 7);
                if (roll < 0.4) {brush.glowRect(glow, column * cell + 4, row * cell + 4, 8, 7);}
            }
        }
    },
    // The reactor core: glowing bars between dark frames and rings.
    core: brush =>
    {
        brush.rect("colonyCoreFrame", 0, 0, size, size);
        for (let y = 0; y < size; y += 2 * cell)
        {
            for (let x = 0; x < size; x += cell)
            {
                brush.rect("colonyCore", x + 2, y + 2, 12, 2 * cell - 4);
                brush.glowRect("colonyCore", x + 2, y + 2, 12, 2 * cell - 4);
                brush.rect("colonyCoreHot", x + 5, y + 2, 6, 2 * cell - 4);
                brush.glowRect("colonyCoreHot", x + 5, y + 2, 6, 2 * cell - 4);
            }
        }
    },
    // A magenta sign in glowing diagonal stripes.
    sign: brush =>
    {
        brush.rect("colonySignDark", 0, 0, size, size);
        for (let y = 0; y < size; y++)
        {
            for (let x = 0; x < size; x++)
            {
                if ((x + y) % 16 >= 9) {continue;}
                brush.rect("neon", x, y, 1, 1);
                brush.glowRect("neon", x, y, 1, 1);
            }
        }
    },
    roof: brush =>
    {
        brush.rect("towerRoof", 0, 0, size, size);
        for (let i = 0; i < 6; i++) {brush.rect("roofStain", 30 + hash(i, 0, 81) * 60, 30 + hash(i, 1, 81) * 60, 6 + hash(i, 2, 81) * 10, 4 + hash(i, 3, 81) * 6);}
    },
    vents: brush =>
    {
        brush.rect("towerRoof", 0, 0, size, size);
        for (const [x, y] of [[34, 36], [70, 36], [34, 72]] as const)
        {
            brush.rect("roofRidge", x - 1, y - 1, 26, 22);
            brush.rect("roofVent", x, y, 24, 20);
            for (let i = 2; i < 20; i += 4) {brush.rect("roofRidge", x + 2, y + i, 20, 1);}
        }
    },
    fans: brush =>
    {
        brush.rect("towerRoof", 0, 0, size, size);
        for (const [x, y] of [[46, 46], [82, 82]] as const)
        {
            brush.disc("roofRidge", x, y, 15);
            brush.disc("roofVent", x, y, 13);
            brush.rect("roofFan", x - 12, y - 1, 24, 3);
            brush.rect("roofFan", x - 1, y - 12, 3, 24);
            brush.disc("roofRidge", x, y, 3);
        }
    },
    helipad: brush =>
    {
        brush.rect("towerRoof", 0, 0, size, size);
        brush.disc("outpostPadMark", 64, 64, 30);
        brush.disc("towerRoof", 64, 64, 26);
        brush.rect("outpostPadMark", 50, 48, 6, 32);
        brush.rect("outpostPadMark", 72, 48, 6, 32);
        brush.rect("outpostPadMark", 50, 61, 28, 6);
    },
    solar: brush =>
    {
        brush.rect("towerRoof", 0, 0, size, size);
        for (let y = 30; y < 98; y += 17)
        {
            brush.rect("roofSolarLine", 28, y, 72, 15);
            for (let x = 28; x < 100; x += 18) {brush.rect("roofSolar", x + 1, y + 1, 16, 13);}
        }
    },
    skylight: brush =>
    {
        brush.rect("towerRoof", 0, 0, size, size);
        for (let y = 34; y < 94; y += 20)
        {
            brush.rect("roofRidge", 32, y - 1, 64, 10);
            brush.rect("roofSkylight", 33, y, 62, 8);
            brush.glowRect("roofSkylight", 33, y, 62, 8);
        }
    },
    hazard: brush =>
    {
        brush.rect("towerRoof", 0, 0, size, size);
        for (let y = 26; y < 102; y++)
        {
            for (let x = 26; x < 102; x++) {brush.rect((x + y) % 12 < 6 ? "outpostHazard" : "outpostHazardDark", x, y, 1, 1);}
        }
        brush.rect("towerRoof", 34, 34, 60, 60);
    },
    // A rail deck half a tile wide: two rails on ties, and sodium lights along both edges.
    rails: brush =>
    {
        brush.rect("colonyRailDeck", 0, 0, size, size);
        for (let x = 4; x < size; x += 16) {brush.rect("colonyRailTie", x, 46, 6, 36);}
        brush.rect("colonyRail", 0, 50, size, 6);
        brush.rect("colonyRail", 0, 72, size, 6);
        for (let x = 8; x < size; x += 32)
        {
            for (const y of [33, 87])
            {
                brush.rect("colonyLamp", x, y, 16, 8);
                brush.glowRect("colonyLamp", x, y, 16, 8);
            }
        }
    },
};

function layers(): [DataArrayTexture, DataArrayTexture]
{
    const canvases = [document.createElement("canvas"), document.createElement("canvas")];
    const [surface, glow] = canvases.map(canvas =>
    {
        canvas.width = size;
        canvas.height = size;
        const context = canvas.getContext("2d", { willReadFrequently: true });
        if (!context) {throw new Error("Starwake requires Canvas 2D.");}
        return context;
    });
    if (!surface || !glow) {throw new Error("Starwake requires Canvas 2D.");}
    const layerBytes = size * size * 4;
    const data = [new Uint8Array(layerBytes * skins.length), new Uint8Array(layerBytes * skins.length)];
    skins.forEach((skin, layer) =>
    {
        surface.fillStyle = "#fff";
        surface.fillRect(0, 0, size, size);
        glow.fillStyle = "#000";
        glow.fillRect(0, 0, size, size);
        const wall = wallSkins.has(skin);
        const fill = (target: CanvasRenderingContext2D, paint: Paint, x: number, y: number, width: number, height: number): void =>
        {
            target.fillStyle = style(paint, wall && target === surface);
            target.fillRect(Math.round(x), Math.round(y), Math.round(width), Math.round(height));
        };
        painters[skin]({
            rect: (paint, x, y, width, height) => { fill(surface, paint, x, y, width, height); },
            glowRect: (paint, x, y, width, height) => { fill(glow, paint, x, y, width, height); },
            disc: (paint, x, y, radius) =>
            {
                surface.fillStyle = style(paint, wall);
                for (let dy = -radius; dy <= radius; dy++)
                {
                    const half = Math.round(Math.sqrt(radius * radius - dy * dy));
                    surface.fillRect(x - half, y + dy, 2 * half, 1);
                }
            },
        });
        // Rows go bottom-up, so v = 0 is the layer's bottom edge as on a flipped canvas texture.
        [surface, glow].forEach((context, i) =>
        {
            const pixels = context.getImageData(0, 0, size, size).data;
            for (let row = 0; row < size; row++)
            {
                data[i]?.set(pixels.subarray(row * size * 4, (row + 1) * size * 4), layer * layerBytes + (size - 1 - row) * size * 4);
            }
        });
    });
    const [surfaceData, glowData] = data;
    if (!surfaceData || !glowData) {throw new Error("Atlas data missing.");}
    return [texture(surfaceData), texture(glowData)];
}

function texture(data: Uint8Array): DataArrayTexture
{
    const array = new DataArrayTexture(data, size, size, skins.length);
    array.colorSpace = SRGBColorSpace;
    array.wrapS = RepeatWrapping;
    array.wrapT = RepeatWrapping;
    array.magFilter = LinearFilter;
    array.minFilter = LinearMipmapLinearFilter;
    array.generateMipmaps = true;
    array.anisotropy = 8;
    array.needsUpdate = true;
    return array;
}

/** The kit's surface atlas and its emissive twin, painted once at boot. */
export const atlas = layers();
