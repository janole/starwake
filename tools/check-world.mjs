// Checks the world without a browser: the zone layout and every structure on a large square of
// tiles, read straight from the pure world modules (Node runs their TypeScript as is). Fast, and
// cool enough to run on every change; the checks against the built game in a browser are manual.
import { readFileSync } from "node:fs";

// The scenery switches read the page's address when they load; there is none here.
globalThis.location = { search: "" };

const { airAltitude, heightCap, overheadClear, zoneAt } = await import("../src/world.ts");
const { structureAt, tallest } = await import("../src/structures.ts");
const { loopsOf, parkedTruck, squareTiles, truckPose } = await import("../src/routes.ts");
const { creaturesOf, territoryTiles, wanderPose } = await import("../src/wander.ts");
const { woodsPartsAt } = await import("../src/woods.ts");
const { edgeOf, hidesAir, pushOut, shipReach, shotStop, solidsIn } = await import("../src/solids.ts");
const { fly, slide, topSpeed } = await import("../src/flight.ts");

// Ground chunks live in the renderer's half of the code, so read their size from the source.
const chunkTiles = Number(/export const chunkTiles = (\d+);/.exec(readFileSync(new URL("../src/ground.ts", import.meta.url), "utf8"))?.[1]);
if (!Number.isInteger(chunkTiles) || chunkTiles <= 0) throw new Error("Couldn't read chunkTiles from src/ground.ts.");

// A square round the origin wide enough to hold every zone kind (cells are 128 tiles).
const half = 192;
const zones = ["colony", "refinery", "mining", "outpost", "woods", "wasteland"];
// Spires are rare: at most this share of the tiles with structures has a part above the cap.
const spireShare = 0.06;
// In a mine only legs, stays, ropes and cables, at most this many tiles across, may stand in the air layer.
const legWidth = 0.25;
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
            if (zone === "mining" && top > heightCap + slack && part.z < overheadClear - slack && Math.max(part.width, part.depth) > legWidth) {
                throw new Error(`${where}: it fills the air layer (${part.z} to ${top} px), where the ship should fly under or between.`);
            }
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

// Haul trucks drive only over mine ground with nothing standing on it lower than a truck's top
// (belts cross the avenues overhead; a pit's acid pool is flat), and every pose is a real place.
const truckTop = 9;
let loops = 0;
let pitLoops = 0;
for (let sy = -half / squareTiles; sy < half / squareTiles; sy++) {
    for (let sx = -half / squareTiles; sx < half / squareTiles; sx++) {
        for (const { route } of loopsOf(sx, sy)) {
            if (!route) continue;
            loops++;
            if (route.stops.some(stop => stop.flip)) pitLoops++;
            for (let i = 1; i < route.points.length; i++) {
                const [a, b] = [route.points[i - 1], route.points[i]];
                const steps = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 0.1);
                for (let k = 0; k <= steps; k++) {
                    const [tx, ty] = [Math.floor(a[0] + (b[0] - a[0]) * k / steps), Math.floor(a[1] + (b[1] - a[1]) * k / steps)];
                    const blocking = (structureAt(tx, ty)?.parts ?? []).filter(part => part.z < truckTop && part.wall !== "acid");
                    if (zoneAt(tx, ty) !== "mining" || blocking.length > 0) {
                        throw new Error(`A truck route in square (${sx}, ${sy}) crosses tile (${tx}, ${ty}) (${zoneAt(tx, ty)}, ${blocking.map(part => part.shape).join(", ") || "nothing"} in the way).`);
                    }
                }
            }
            for (let t = 0; t < route.period; t += route.period / 50) {
                const pose = truckPose(route, 0, t);
                if (![pose.x, pose.y, pose.headingX, pose.headingY].every(Number.isFinite)) throw new Error(`A truck in square (${sx}, ${sy}) has no pose at ${t} s.`);
            }
        }
    }
}
for (let y = -half; y < half; y += 16) {
    for (let x = -half; x < half; x += 16) {
        for (const alongX of [true, false]) {
            const pose = parkedTruck(x, y, alongX);
            if (pose && zoneAt(Math.floor(pose.x), Math.floor(pose.y)) !== "mining") throw new Error(`A parked truck at (${pose.x}, ${pose.y}) stands off a mine.`);
        }
    }
}
if (loops === 0 || pitLoops === 0) throw new Error(`Only ${loops} truck loops, ${pitLoops} of them into a pit.`);

// Creatures stay in the woods and inside their territory, never walk through a trunk (beetles and
// grazers), and move smoothly: no member jumps between two frames, the lap's end included.
const creatureGroups = { grazer: 0, beetle: 0, drifter: 0 };
const maxStride = 0.2;
for (let ty = -half / territoryTiles; ty < half / territoryTiles; ty++) {
    for (let tx = -half / territoryTiles; tx < half / territoryTiles; tx++) {
        const group = creaturesOf(tx, ty);
        if (!group) continue;
        creatureGroups[group.kind]++;
        const { path, count, seed } = group;
        const where = `A ${group.kind} in territory (${tx}, ${ty})`;
        if ((count - 1) * path.gait.spacing >= path.length) throw new Error(`${where}: the group is longer than its loop of ${path.length} tiles.`);
        for (let i = 0; i < count; i++) {
            let last = wanderPose(path, i, seed, 0);
            for (let t = 0.1; t < path.period + 0.2; t += 0.1) {
                const pose = wanderPose(path, i, seed, t);
                if (!Object.values(pose).every(Number.isFinite)) throw new Error(`${where} has no pose at ${t} s.`);
                const [x, y] = [Math.floor(pose.x), Math.floor(pose.y)];
                if (zoneAt(x, y) !== "woods" || Math.floor(x / territoryTiles) !== tx || Math.floor(y / territoryTiles) !== ty) throw new Error(`${where} strays to (${pose.x}, ${pose.y}) (${zoneAt(x, y)}).`);
                const moved = Math.hypot(pose.x - last.x, pose.y - last.y);
                if (moved > maxStride) throw new Error(`${where} jumps ${moved} tiles at ${t} s.`);
                last = pose;
            }
        }
        if (group.kind === "drifter") continue;
        for (const step of path.steps) {
            const [x, y] = [Math.floor(step.x), Math.floor(step.y)];
            for (let ny = y - 1; ny <= y + 1; ny++) {
                for (let nx = x - 1; nx <= x + 1; nx++) {
                    if (zoneAt(nx, ny) !== "woods") continue;
                    const hit = woodsPartsAt(nx, ny).find(part => part.z === 0 && Math.hypot(part.x - step.x, part.y - step.y) < part.width / 2);
                    if (hit) throw new Error(`${where} walks through a ${hit.shape} at (${step.x}, ${step.y}).`);
                }
            }
        }
    }
}
for (const [kind, count] of Object.entries(creatureGroups)) {
    if (count === 0) throw new Error(`No group of ${kind}s in the woods.`);
}

// Solids: every upright part that stands right through the ship's height, ropes and lights aside, is inside one.
const solids = solidsIn(-half, -half, half - 1, half - 1);
const lights = ["glow", "blink", "beam", "flame"];
for (let y = -half; y < half; y++) {
    for (let x = -half; x < half; x++) {
        for (const part of structureAt(x, y)?.parts ?? []) {
            if (part.tilt || part.z > airAltitude || part.z + part.height < airAltitude || part.width < 0.05 || lights.includes(part.wall)) continue;
            if (!solidsIn(x, y, x, y).some(solid => edgeOf(solid, part.x, part.y).distance < 0)) throw new Error(`The ${part.shape} at (${part.x}, ${part.y}) stands in the air layer but isn't solid.`);
        }
    }
}
// Each kind is there, and only spires stop shots. A winding tower's leg and the stay beside it are one solid.
const solidKinds = { reactor: [], mast: [], flare: [], launch: [], strut: [], "leg and stay": [] };
const kindOf = (zone, solid) => {
    if (zone === "mining") return solid.x0 === solid.x1 && solid.y0 === solid.y1 ? "strut" : "leg and stay";
    if (zone === "colony") return hidesAir(solid) ? "reactor" : "mast";
    return { refinery: "flare", outpost: "launch" }[zone];
};
for (const solid of solids) {
    const zone = zoneAt(Math.floor(solid.x0), Math.floor(solid.y0));
    const kind = kindOf(zone, solid);
    const where = `${kind} at (${solid.x0}, ${solid.y0})`;
    if (!kind) throw new Error(`Something solid stands in the ${zone} at (${solid.x0}, ${solid.y0}).`);
    solidKinds[kind].push(solid);
    if (solid.stopsShots !== (zone !== "mining")) throw new Error(`The ${where} ${solid.stopsShots ? "stops" : "doesn't stop"} shots.`);
    if (hidesAir(solid) !== (kind === "reactor" || kind === "launch")) throw new Error(`Air things hidden behind the ${where} ${hidesAir(solid) ? "get" : "don't get"} an outline.`);
    if (edgeOf(solid, 0, 0).distance < 2) throw new Error(`The ${where} stands where the combat check fights.`);
}
for (const [kind, list] of Object.entries(solidKinds)) {
    if (list.length === 0) throw new Error(`No ${kind} is solid.`);
}
// The ship fits between any two solids with room to spare: walks along one and measures to the other.
const spare = 0.2;
let narrowest = Infinity;
for (const a of solids) {
    for (const b of solids) {
        if (a === b || Math.hypot(a.x0 - b.x0, a.y0 - b.y0) > 8) continue;
        for (let i = 0; i <= 10; i++) {
            const gap = edgeOf(b, a.x0 + (a.x1 - a.x0) * i / 10, a.y0 + (a.y1 - a.y0) * i / 10).distance - (a.r0 + (a.r1 - a.r0) * i / 10);
            narrowest = Math.min(narrowest, gap);
            if (gap < 2 * shipReach + spare) throw new Error(`Only ${gap.toFixed(2)} tiles between the solids at (${a.x0}, ${a.y0}) and (${b.x0}, ${b.y0}); the ship needs ${2 * shipReach + spare}.`);
        }
    }
}
// A ship held at top speed towards each kind, in all 8 directions and from dead centre to a graze,
// never ends a step inside anything solid and always gets past.
let slowest = 0;
const flyPast = (kind, solid, dx, dy, wx, wy, aside) => {
    const [mx, my] = [(solid.x0 + solid.x1) / 2, (solid.y0 + solid.y1) / 2];
    const ship = { x: mx - wx * 5 - wy * aside, y: my - wy * 5 + wx * aside, altitude: airAltitude, angle: 0, bank: 0, bankRate: 0 };
    pushOut(ship, shipReach);
    const diagonal = dx !== 0 && dy !== 0;
    const velocity = diagonal ? { x: 2 * dx * topSpeed / Math.sqrt(5), y: dy * topSpeed / Math.sqrt(5) } : { x: dx * topSpeed, y: dy * topSpeed };
    const where = `A ship flown (${dx}, ${dy}) at the ${kind} at (${mx.toFixed(1)}, ${my.toFixed(1)}), ${aside} tiles aside,`;
    let steps = 0;
    while ((ship.x - mx) * wx + (ship.y - my) * wy < 3) {
        if (++steps > 120) throw new Error(`${where} is stuck at (${ship.x}, ${ship.y}).`);
        fly(ship, velocity, dx, dy, 1 / 60);
        slide(ship, velocity);
        if (Math.hypot(velocity.x, velocity.y) > topSpeed + slack) throw new Error(`${where} slides faster than it flies.`);
        if (solidsIn(ship.x - 1, ship.y - 1, ship.x + 1, ship.y + 1).some(other => edgeOf(other, ship.x, ship.y).distance < shipReach - slack)) throw new Error(`${where} ends a step inside something solid.`);
    }
    slowest = Math.max(slowest, steps / 60);
};
for (const [kind, list] of Object.entries(solidKinds)) {
    for (const solid of list.slice(0, 8)) {
        const [mx, my] = [(solid.x0 + solid.x1) / 2, (solid.y0 + solid.y1) / 2];
        for (const [dx, dy] of [[1, 0], [-1, 1], [0, -1], [1, 1], [-1, 0], [1, -1], [0, 1], [-1, -1]]) {
            // The direction on the ground: a diagonal on screen follows a tile axis.
            const [gx, gy] = dx !== 0 && dy !== 0 ? [dx + dy, dy - dx] : [dx + 2 * dy, 2 * dy - dx];
            const [wx, wy] = [gx / Math.hypot(gx, gy), gy / Math.hypot(gx, gy)];
            for (let aside = -2; aside <= 2; aside += 0.25) flyPast(kind, solid, dx, dy, wx, wy, aside);
            // A shot straight through it stops on its near side, or not at all.
            const stop = shotStop(mx - wx * 3, my - wy * 3, mx + wx * 3, my + wy * 3);
            if ((stop !== null) !== solid.stopsShots) throw new Error(`A shot through the ${kind} at (${mx}, ${my}) ${stop ? "stops" : "flies on"}.`);
            if (stop && (Math.abs(edgeOf(solid, stop.x, stop.y).distance) > 0.01 || (stop.x - mx) * wx + (stop.y - my) * wy > 0)) throw new Error(`A shot at the ${kind} at (${mx}, ${my}) stops at (${stop.x}, ${stop.y}), not on its near side.`);
        }
    }
}

for (const zone of zones) {
    if (!zoneCounts[zone]) throw new Error(`No ${zone} tile in the ${2 * half} × ${2 * half} square round the origin.`);
}
if (built === 0) throw new Error("Nothing stands anywhere.");
if (spires / built > spireShare) throw new Error(`${spires} of ${built} built tiles rise above the cap, more than ${spireShare * 100}%.`);

console.log(
    `world: ok, ${(2 * half) ** 2} tiles in ${Math.round(performance.now() - started)} ms, ${built} built with ${parts} parts, ` +
    `${spires} with spires (${(100 * spires / built).toFixed(1)}%), solids ${Object.entries(solidKinds).map(([kind, list]) => `${kind} ${list.length}`).join(", ")} (at least ${narrowest.toFixed(2)} tiles apart, flown past within ${slowest.toFixed(2)} s), ${loops} truck loops (${pitLoops} into a pit), creature groups ${Object.entries(creatureGroups).map(([kind, count]) => `${kind} ${count}`).join(", ")}; tiles by zone ${zones.map(zone => `${zone} ${zoneCounts[zone]}`).join(", ")}`);
