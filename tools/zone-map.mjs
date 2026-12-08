// Paints the zone map for docs/WORLD.md straight from the pure world modules, with no browser:
// `pnpm run media:map` writes docs/media/zone-map.png. It shows a few cells round the start from
// the game's own angle (the isometric diamond, x down-right and y down-left on screen), in flat
// map colours rather than the game's: one per zone, its avenues darker, water, open pits and the
// lines between settlements, the colony arcologies and outpost launch towers in white, the cell
// borders, and a ring where every run starts.
import { writeFileSync } from "node:fs";
import { crc32, deflateSync } from "node:zlib";

// The scenery switches read the page's address when they load; there is none here.
globalThis.location = { search: "" };

const { avenueAt, cellTiles, inLandmark, isStreet, isWater, launchLotOf, nearPit, zoneAt } = await import("../src/world.ts");
const { linesAt } = await import("../src/corridors.ts");

const out = new URL("../docs/media/zone-map.png", import.meta.url);
const [width, height] = [1280, 720];
// Image pixels per tile along the screen diagonal; the camera centres on this tile.
const zoom = 2;
const centre = { x: 0, y: 0 };

// Flat map colours, close to the coloured squares the doc's legend uses.
const colours = {
    colony: [232, 140, 48],
    refinery: [236, 200, 84],
    mining: [84, 160, 220],
    outpost: [208, 60, 72],
    woods: [96, 150, 76],
    wasteland: [160, 104, 80],
    water: [176, 140, 255],
    line: [36, 36, 44],
    border: [255, 255, 255],
};
const darker = ([r, g, b], share) => [r * share, g * share, b * share];

function paint(x, y)
{
    const zone = zoneAt(x, y);
    const settled = zone !== "woods" && zone !== "wasteland";
    const lot = launchLotOf(x, y);
    if (inLandmark(x, y) || (lot && x >= lot.x && x < lot.x + 3 && y >= lot.y && y < lot.y + 3)) {return colours.border;}
    if (isWater(x, y, zone) && !isStreet(x, y)) {return colours.water;}
    if (settled && zone === "mining" && nearPit(x, y)) {return darker(colours.mining, 0.45);}
    if (settled && avenueAt(x, y) !== null) {return darker(colours[zone], 0.6);}
    if (!settled && linesAt(x, y).length > 0) {return colours.line;}
    return colours[zone];
}

const pixels = Buffer.alloc(width * height * 3);
for (let py = 0; py < height; py++)
{
    for (let px = 0; px < width; px++)
    {
        // Screen to tiles: screen x runs along x - y, screen y along (x + y) / 2.
        const sx = (px - width / 2) / zoom;
        const sy = (py - height / 2) / zoom;
        const tx = centre.x + sy + sx / 2;
        const ty = centre.y + sy - sx / 2;
        const [x, y] = [Math.floor(tx), Math.floor(ty)];
        let colour = paint(x, y);
        // A cell border is a thin pale line; the start is a white ring round tile (0, 0).
        const edge = Math.min(Math.abs(tx - Math.round(tx / cellTiles) * cellTiles), Math.abs(ty - Math.round(ty / cellTiles) * cellTiles));
        if (edge < 0.5 / zoom) {colour = colour.map(c => c + (255 - c) * 0.35);}
        const ring = Math.hypot(tx, ty);
        if (ring > 4 && ring < 6) {colour = colours.border;}
        pixels.set(colour.map(Math.round), (py * width + px) * 3);
    }
}

// A minimal PNG: 8-bit RGB, every row with filter 0.
function chunk(type, data)
{
    const head = Buffer.alloc(8);
    head.writeUInt32BE(data.length, 0);
    head.write(type, 4, "ascii");
    const tail = Buffer.alloc(4);
    tail.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])), 0);
    return Buffer.concat([head, data, tail]);
}
const header = Buffer.alloc(13);
header.writeUInt32BE(width, 0);
header.writeUInt32BE(height, 4);
header.set([8, 2, 0, 0, 0], 8);
const rows = Buffer.alloc((width * 3 + 1) * height);
for (let y = 0; y < height; y++) {pixels.copy(rows, y * (width * 3 + 1) + 1, y * width * 3, (y + 1) * width * 3);}
const png = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(rows, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
]);
writeFileSync(out, png);
console.log(`painted zone-map.png (${String(width)} × ${String(height)}, ${String(Math.round(png.length / 1024))} KB)`);
