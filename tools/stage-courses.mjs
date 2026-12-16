// Finds and reports stage courses without a browser, from the same pure world and scroll modules
// the game flies them with. A course is a start tile and legs; the tool walks it the way
// `coursePoint` in src/stage.ts does and reads the zone under the view's centre (where the ship
// starts and mostly flies) second by second.
//
//   pnpm run courses                                    stage 1's course (stageLegs, coursePoint)
//   pnpm run courses -- --stage 2 --zones woods,refinery   stage 2's course
//   pnpm run courses -- --start -1744,-2584 --legs up:30,upRight:12,up:28@0.65,…
//   pnpm run courses -- --find woods,refinery           search for a course over these zones
//   pnpm run courses -- --check                         every stage's course against its planned zones
//
// A course passes when the zones fall in their planned windows (by default stage 1's wave
// timing: wasteland 0–30 s, woods 32–82 s, a settlement 88–122 s; with two zones the first fills
// 0–82 s; the share on plan is reported, not required), it spends at least 25 s in a row over its settlement, the boss hold (from 124 s, for 60 s) stays
// over open land (wasteland or woods), and no spire (a part above the height cap: a flare stack,
// launch tower, crane or colony landmark) stands within a tile of the line it flies.
// The check (in `pnpm run test`) also needs each course on plan for at least `minShare` of its
// planned seconds, no two stages on the same course, and the stages past the table on stage 1's, so
// a world change that moves a settlement off a course fails there.
// Options: --windows 0-30,32-82,88-122  --boss 124  --hold 60  --cells 24 (search radius round
// the origin, in settlement cells)  --top 5  --corridor 1 (tiles each side of the line).

// The scenery switches read the page's address when they load; there is none here.
globalThis.location = { search: "" };

const { heightCap, settlementCentre, zoneAt } = await import("../src/world.ts");
const { structureAt } = await import("../src/structures.ts");
const { courseVelocity, headings } = await import("../src/scroll.ts");
const { screenOffsetToWorld } = await import("../src/iso.ts");
const { coursePoint, stageLegs } = await import("../src/stage.ts");

const settlements = ["colony", "refinery", "mining", "outpost"];
const open = ["wasteland", "woods"];
const letters = { wasteland: "W", woods: "F", colony: "C", refinery: "R", mining: "M", outpost: "O" };
// Seconds round a window's edge that may still show the zone before or after (a turn, a ragged edge).
const grace = 3;
const minSettlement = 25;
const minShare = 0.85;
// The zones each stage's course is planned over, in order; later stages fly stage 1's course again.
const plannedZones = [
    ["wasteland", "woods", "colony"],
    ["woods", "refinery"],
    ["wasteland", "mining"],
    ["woods", "outpost"],
];

function option(name, fallback)
{
    const at = process.argv.indexOf(`--${name}`);
    return at < 0 ? fallback : process.argv[at + 1];
}

function parseLegs(text)
{
    return text.split(",").map((part) =>
    {
        const match = /^(\w+):([\d.]+)(?:@([\d.]+))?$/.exec(part.trim());
        if (!match || !(match[1] in headings)) throw new Error(`A leg is "heading:seconds[@speed]" with a heading of ${Object.keys(headings).join(", ")}: got "${part}".`);
        const leg = { angle: headings[match[1]], seconds: Number(match[2]) };
        if (match[3] !== undefined) leg.speed = Number(match[3]);
        return leg;
    });
}

function headingName(angle)
{
    return Object.keys(headings).find((name) => Math.abs(headings[name] - angle) < 1e-9) ?? String(angle);
}

const legsText = (legs) => legs.map((leg) => `${headingName(leg.angle)}:${leg.seconds}${leg.speed === undefined ? "" : `@${leg.speed}`}`).join(",");
const legsSource = (legs) => legs.map((leg) => `{ angle: ${headingName(leg.angle)}, seconds: ${leg.seconds}${leg.speed === undefined ? "" : `, speed: ${leg.speed}`} }`).join(",\n");

// The course's ground offsets from its start, every frame (60 a second, as coursePoint steps) up to `seconds`.
function walk(legs, seconds)
{
    const step = 1 / 60;
    const velocity = { x: 0, y: 0 };
    const point = { x: 0, y: 0 };
    const frames = [{ ...point }];
    for (let frame = 1; frame <= seconds * 60; frame++)
    {
        courseVelocity(legs, frame * step, velocity);
        const move = screenOffsetToWorld(velocity.x * step, velocity.y * step);
        point.x += move.x;
        point.y += move.y;
        frames.push({ ...point });
    }
    return frames;
}

// The zone under the course at each whole second.
function zonesOf(frames, start, seconds)
{
    const zones = [];
    for (let t = 0; t <= seconds; t++)
    {
        const at = frames[t * 60];
        zones.push(zoneAt(start.x + at.x, start.y + at.y));
    }
    return zones;
}

// The planned zone for each second before the boss, or null where it's free (round a window's edge or between windows).
function plannedOf(wanted, windows, bossTime)
{
    const planned = Array.from({ length: bossTime }, () => null);
    windows.forEach(([from, to], i) =>
    {
        for (let t = Math.ceil(from + grace); t <= Math.min(to - grace, bossTime - 1); t++) planned[t] = wanted[i];
    });
    return planned;
}

// Stage 1's wave timing: three zones as it flies them, otherwise the zones before the settlement share 0 to 82 s.
function defaultWindows(count)
{
    if (count === 3) return [[0, 30], [32, 82], [88, 122]];
    const before = count - 1;
    const share = 84 / Math.max(1, before);
    return [...Array.from({ length: before }, (_, i) => [i * share, (i + 1) * share - 2]), [88, 122]];
}

function longestRun(zones, zone)
{
    let [best, run] = [0, 0];
    for (const here of zones)
    {
        run = here === zone ? run + 1 : 0;
        best = Math.max(best, run);
    }
    return best;
}

// Scores a course: the share of planned seconds over their zone, its settlement seconds in a row, and whether the hold stays open.
function score(zones, plan)
{
    let [hits, counted] = [0, 0];
    for (let t = 0; t < plan.planned.length; t++)
    {
        if (plan.planned[t] === null) continue;
        counted++;
        if (zones[t] === plan.planned[t]) hits++;
    }
    const settlement = plan.wanted.at(-1);
    const settled = settlements.includes(settlement) ? longestRun(zones.slice(0, plan.bossTime), settlement) : minSettlement;
    const holdOpen = zones.slice(plan.bossTime).every((zone) => open.includes(zone));
    return { share: hits / Math.max(1, counted), settled, holdOpen };
}

// The spires within `corridor` tiles of the line the course flies, up to the hold's end.
function spiresOn(frames, start, corridor)
{
    const seen = new Set();
    const found = [];
    const reach = Math.ceil(corridor);
    for (let i = 0; i < frames.length; i += 6)
    {
        const at = { x: start.x + frames[i].x, y: start.y + frames[i].y };
        for (let dy = -reach; dy <= reach; dy++)
        {
            for (let dx = -reach; dx <= reach; dx++)
            {
                const [tx, ty] = [Math.floor(at.x + dx), Math.floor(at.y + dy)];
                const key = `${tx},${ty}`;
                if (seen.has(key)) continue;
                seen.add(key);
                const spire = structureAt(tx, ty)?.parts.find((part) =>
                    part.wall !== "beam" && part.z + Math.max(0, part.height * Math.cos(part.tilt ?? 0)) > heightCap
                    && Math.hypot(part.x - at.x, part.y - at.y) <= corridor + Math.max(part.width, part.depth) / 2);
                if (spire) found.push({ x: tx, y: ty, time: Math.round(i / 60), zone: zoneAt(tx, ty), shape: spire.shape });
            }
        }
    }
    return found;
}

function report(title, start, legs, plan, corridor, share = 0, log = console.log)
{
    const seconds = plan.bossTime + plan.hold;
    const frames = walk(legs, seconds);
    const zones = zonesOf(frames, start, seconds);
    const result = score(zones, plan);
    const spires = spiresOn(frames, start, corridor);
    const total = legs.reduce((sum, leg) => sum + leg.seconds, 0);
    log(`\n${title}`);
    log(`  start { x: ${start.x}, y: ${start.y} }, legs ${legsText(legs)} (${total} s), boss at ${plan.bossTime} s, hold ${plan.hold} s`);
    log(`  planned: ${plan.wanted.map((zone, i) => `${zone} ${plan.windows[i].map((t) => Math.round(t)).join("–")} s`).join(", ")}`);
    log(`  second by second (${Object.entries(letters).map(([zone, letter]) => `${letter} ${zone}`).join(", ")}):`);
    for (let t = 0; t <= seconds; t += 30) log(`    ${String(t).padStart(3)} s  ${zones.slice(t, t + 30).map((zone) => letters[zone]).join("")}`);
    const runs = [];
    zones.forEach((zone, t) =>
    {
        const last = runs.at(-1);
        if (last?.zone === zone) last.to = t;
        else runs.push({ zone, from: t, to: t });
    });
    log(`  zones: ${runs.map((run) => `${run.zone} ${run.from}–${run.to + 1} s (${run.to - run.from + 1} s)`).join(", ")}`);
    const pass = result.share >= share && result.settled >= minSettlement && result.holdOpen && spires.length === 0;
    log(`  on plan ${Math.round(result.share * 100)} %${share > 0 ? ` (at least ${Math.round(share * 100)} %)` : ""}, ${result.settled} s in a row over ${plan.wanted.at(-1)}, hold ${result.holdOpen ? "over open land" : "NOT over open land"}, ${spires.length === 0 ? "no spire on the line" : `spires on the line: ${spires.map((spire) => `${spire.shape} in ${spire.zone} at (${spire.x}, ${spire.y}) at ${spire.time} s`).join("; ")}`}: ${pass ? "PASS" : "FAIL"}`);
    return pass;
}

// Searches start tiles and leg turns for the wanted zones: each settlement of the last zone's kind
// within `cells` of the origin is put on the course at times through its window and a little to
// each side of the line, for every turn choice on stage 1's leg timing.
function find(plan, cells, top, corridor)
{
    const settlement = plan.wanted.at(-1);
    if (!settlements.includes(settlement)) throw new Error(`--find needs a settlement kind last: ${settlements.join(", ")}.`);
    const seconds = plan.bossTime + plan.hold;
    const turns = ["up", "upRight", "upLeft"];
    const shapes = [];
    for (const first of turns)
    {
        for (const second of turns)
        {
            shapes.push(parseLegs(`up:30,${first}:12,up:36,up:28@0.65,${second}:14@0.65,up:10@0.3`));
        }
    }
    const [from, to] = plan.windows.at(-1);
    const candidates = [];
    for (const legs of shapes)
    {
        const frames = walk(legs, seconds);
        for (let cy = -cells; cy <= cells; cy++)
        {
            for (let cx = -cells; cx <= cells; cx++)
            {
                const centre = settlementCentre(cx, cy);
                if (!centre || zoneAt(Math.floor(centre.x), Math.floor(centre.y)) !== settlement) continue;
                for (let t = from + 4; t <= to - 4; t += 4)
                {
                    for (const side of [-12, -6, 0, 6, 12])
                    {
                        const at = frames[Math.round(t * 60)];
                        // Sideways along the screen: one tile of x up for one of y down.
                        const start = { x: Math.round(centre.x - at.x + side), y: Math.round(centre.y - at.y - side) };
                        const zones = zonesOf(frames, start, seconds);
                        const result = score(zones, plan);
                        if (result.settled < minSettlement || !result.holdOpen) continue;
                        candidates.push({ start, legs, frames, cell: `${cx},${cy}`, ...result });
                    }
                }
            }
        }
    }
    candidates.sort((a, b) => b.share - a.share || b.settled - a.settled);
    // The best course per settlement, and only those with nothing tall on the line.
    const picked = [];
    const cellsUsed = new Set();
    for (const candidate of candidates)
    {
        if (picked.length >= top) break;
        if (cellsUsed.has(candidate.cell)) continue;
        if (spiresOn(candidate.frames, candidate.start, corridor).length > 0) continue;
        cellsUsed.add(candidate.cell);
        picked.push(candidate);
    }
    console.log(`${candidates.length} courses over ${settlement} for ${plan.wanted.join(" → ")}, best ${picked.length} without a spire on the line:`);
    picked.forEach((candidate, i) =>
    {
        report(`#${i + 1} (settlement cell ${candidate.cell})`, candidate.start, candidate.legs, plan, corridor);
        console.log(`  for src/stage.ts:\n    start: { x: ${candidate.start.x}, y: ${candidate.start.y} },\n    legs: [\n${legsSource(candidate.legs).replace(/^/gm, "        ")},\n    ],`);
    });
    return picked.length > 0;
}

function planOf(wanted, windowsText, bossTime, hold)
{
    const known = Object.keys(letters);
    for (const zone of wanted) if (!known.includes(zone)) throw new Error(`Unknown zone "${zone}": one of ${known.join(", ")}.`);
    const windows = windowsText ? windowsText.split(",").map((range) => range.split("-").map(Number)) : defaultWindows(wanted.length);
    if (windows.length !== wanted.length) throw new Error(`${wanted.length} zones need as many --windows, got ${windows.length}.`);
    return { wanted, windows, bossTime, hold, planned: plannedOf(wanted, windows, bossTime) };
}

const courseKey = (stage) => JSON.stringify({ start: coursePoint(stage, 0), legs: stageLegs(stage) });

// Every stage's course on plan, no two the same, and the first stage past the table back on stage 1's.
function check(bossTime, hold, corridor)
{
    const lines = [];
    const failed = [];
    plannedZones.forEach((wanted, i) =>
    {
        const stage = i + 1;
        const plan = planOf(wanted, undefined, bossTime, hold);
        if (!report(`Stage ${stage}'s course`, coursePoint(stage, 0), stageLegs(stage), plan, corridor, minShare, (line) => lines.push(line))) failed.push(`stage ${stage}'s course is off plan`);
    });
    const seen = new Map();
    plannedZones.forEach((_, i) =>
    {
        const key = courseKey(i + 1);
        if (seen.has(key)) failed.push(`stages ${seen.get(key)} and ${i + 1} share a course`);
        else seen.set(key, i + 1);
    });
    const past = plannedZones.length + 1;
    if (courseKey(past) !== courseKey(1)) failed.push(`stage ${past} has a course of its own but no planned zones here`);
    if (failed.length > 0)
    {
        console.log(lines.join("\n"));
        throw new Error(`Courses: ${failed.join("; ")}.`);
    }
    const shares = lines.filter((line) => line.includes("on plan")).map((line) => /on plan (\d+) %/.exec(line)[1]);
    console.log(`courses: ok, stages 1–${plannedZones.length} on plan ${shares.join(", ")} % (${plannedZones.map((zones) => zones.join(" → ")).join("; ")}), all different, stage ${past} on stage 1's`);
    return true;
}

const bossTime = Number(option("boss", "124"));
const hold = Number(option("hold", "60"));
const corridor = Number(option("corridor", "1"));

let ok;
if (process.argv.includes("--check"))
{
    ok = check(bossTime, hold, corridor);
}
else
{
    const plan = planOf((option("find", undefined) ?? option("zones", "wasteland,woods,colony")).split(","), option("windows", undefined), bossTime, hold);
    if (process.argv.includes("--find"))
    {
        ok = find(plan, Number(option("cells", "24")), Number(option("top", "5")), corridor);
    }
    else if (option("start", undefined))
    {
        const [x, y] = option("start").split(",").map(Number);
        ok = report("Course", { x, y }, parseLegs(option("legs", legsText(stageLegs(1)))), plan, corridor);
    }
    else
    {
        const stage = Number(option("stage", "1"));
        ok = report(`Stage ${stage}'s course`, coursePoint(stage, 0), stageLegs(stage), plan, corridor);
    }
}
process.exitCode = ok ? 0 : 1;
