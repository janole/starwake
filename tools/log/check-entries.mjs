// Checks the captain's entry rules on the synthetic fixtures: the fixture entries pass, every
// planted break is caught, and a fixture day's fact sheet names its items and its opening.
import { fileURLToPath } from "node:url";

import { checkEntry, dayBrief, opening } from "./entries.mjs";
import { loadLog } from "./site/model.mjs";

const log = loadLog(fileURLToPath(new URL("../../docs/log", import.meta.url)), true);
const failures = [];

for (const [date, text] of log.entries) for (const problem of checkEntry(log, date, text)) failures.push(`fixture entry ${date} ${problem}`);

const date = "2026-12-03";
const good = log.entries.get(date);
const filler = " The ship held her course.".repeat(20);
const planted = [
    ["does not open", good.replace("2026.337", "2026.338")],
    ["words", opening({ stardate: "2026.337" }) + " Short."],
    ["words", good + filler + filler],
    ["a heading", "## Day one\n\n" + good],
    ["a list", good + "\n\n- shipped the first flight"],
    ["an image", good.replace("A sample day", "![ship](assets/ship.png) A sample day")],
    ["HTML", good.replace("A sample day", "<b>A sample day</b>")],
    ["no plan or item", good.replace("#first-light", "#no-such-item")],
    ["no plan or item", good.replace("plans/001-sample-mission.html", "https://example.org/")],
    ["privacy", good.replace("A sample day", "Written in /Users/pilot/starwake.")],
];
for (const [what, text] of planted)
{
    if (!checkEntry(log, date, text).some((problem) => problem.includes(what))) failures.push(`planted "${what}" not caught`);
}
if (!checkEntry(log, "2026-12-05", good).length) failures.push("an entry for a day without work passes");

const brief = dayBrief(log, date);
for (const expected of [opening(log.days.find((day) => day.date === date)), "plans/001-sample-mission.html#first-light", "#1 Fly the ship"])
{
    if (!brief.includes(expected)) failures.push(`the fact sheet for ${date} lacks "${expected}"`);
}

if (failures.length)
{
    console.error(`Captain's entries check: ${failures.length} failure(s)`);
    for (const failure of failures) console.error("  " + failure);
    process.exit(1);
}
console.log(`Captain's entries check: fixture entries fine, ${planted.length + 1} planted breaks caught.`);
