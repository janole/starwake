// Checks the world without a browser: the zone layout and every structure on a large square of
// tiles, read straight from the pure world modules (Node runs their TypeScript as is). Fast, and
// cool enough to run on every change; the checks against the built game in a browser are manual.
import { readFileSync } from "node:fs";

// The scenery switches read the page's address when they load; there is none here.
globalThis.location = { search: "" };

const { heightCap, zoneAt } = await import("../src/world.ts");
const { structureAt, tallest } = await import("../src/structures.ts");

// Ground chunks live in the renderer's half of the code, so read their size from the source.
const chunkTiles = Number(/export const chunkTiles = (\d+);/.exec(readFileSync(new URL("../src/ground.ts", import.meta.url), "utf8"))?.[1]);
if (!Number.isInteger(chunkTiles) || chunkTiles <= 0) throw new Error("Couldn't read chunkTiles from src/ground.ts.");

// A square round the origin wide enough to hold every zone kind (cells are 128 tiles).
const half = 192;
const zones = ["colony", "refinery", "mining", "outpost", "woods", "wasteland"];
// Spires are rare: at most this share of the tiles with structures has a part above the cap.
const spireShare = 0.06;
const slack = 1e-6;

const started = performance.now();
const zoneCounts = {};
let built = 0;
let spires = 0;
let parts = 0;
for (let y = -half; y < half; y++) {
    for (let x = -half; x < half; x++) {
        const zone = zoneAt(x, y);
        zoneCounts[zone] = (zoneCounts[zone] ?? 0) + 1;
        const structure = structureAt(x, y);
        if (!structure) continue;
        built++;
        const [cx, cy] = [Math.floor(x / chunkTiles) * chunkTiles, Math.floor(y / chunkTiles) * chunkTiles];
        let spire = false;
        for (const part of structure.parts) {
            parts++;
            const where = `${part.shape} on tile (${x}, ${y}) in ${zone}`;
            for (const key of ["x", "y", "z", "width", "depth", "height"]) {
                if (!Number.isFinite(part[key])) throw new Error(`${where}: ${key} is ${part[key]}.`);
            }
            if (part.width <= 0 || part.depth <= 0 || part.height <= 0) throw new Error(`${where}: a size is not positive.`);
            // A leaning part reaches only as high as its lean allows; one leaning down tops out at its base.
            const top = part.z + Math.max(0, part.height * Math.cos(part.tilt ?? 0));
            if (top > tallest + slack) throw new Error(`${where}: its top at ${top} px is above tallest (${tallest} px).`);
            if (top > heightCap + slack) spire = true;
            // A searchlight's beam is light, not a structure: it may shine across the border.
            if (part.wall === "beam") continue;
            // A part turned a quarter (pipes along y) swaps its footprint; others stay axis-aligned.
            const turned = Math.abs(Math.sin(part.yaw ?? 0)) > 0.5;
            const [w, d] = turned ? [part.depth, part.width] : [part.width, part.depth];
            if (part.x - w / 2 < cx - slack || part.x + w / 2 > cx + chunkTiles + slack || part.y - d / 2 < cy - slack || part.y + d / 2 > cy + chunkTiles + slack) {
                throw new Error(`${where}: its footprint crosses the border of its ground chunk at (${cx}, ${cy}).`);
            }
        }
        if (spire) spires++;
    }
}

// The same tiles must always give the same world.
for (let i = 0; i < 2000; i++) {
    const [x, y] = [((i * 7919) % (2 * half)) - half, ((i * 104729) % (2 * half)) - half];
    if (zoneAt(x, y) !== zoneAt(x, y) || JSON.stringify(structureAt(x, y)) !== JSON.stringify(structureAt(x, y))) {
        throw new Error(`Tile (${x}, ${y}) changed between two reads.`);
    }
}

for (const zone of zones) {
    if (!zoneCounts[zone]) throw new Error(`No ${zone} tile in the ${2 * half} × ${2 * half} square round the origin.`);
}
if (built === 0) throw new Error("Nothing stands anywhere.");
if (spires / built > spireShare) throw new Error(`${spires} of ${built} built tiles rise above the cap, more than ${spireShare * 100}%.`);

console.log(
    `world: ok, ${(2 * half) ** 2} tiles in ${Math.round(performance.now() - started)} ms, ${built} built with ${parts} parts, ` +
    `${spires} with spires (${(100 * spires / built).toFixed(1)}%); tiles by zone ${zones.map(zone => `${zone} ${zoneCounts[zone]}`).join(", ")}`);
