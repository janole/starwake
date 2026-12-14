// The captain's entry writer's tool. With no command it lists every day of work and whether its
// entry is written; `brief <date>` prints the day's fact sheet for the writer; `check` holds every
// entry in docs/log/entries/ to the entry rules and fails on the first day that breaks one.
//
//   node tools/log/entry.mjs [list | brief <YYYY-MM-DD> | check] [--fixtures: use the synthetic fixtures]
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { checkEntry, dayBrief } from "./entries.mjs";
import { loadLog } from "./site/model.mjs";

const repoRoot = fileURLToPath(new URL("../..", import.meta.url));
const { values: options, positionals } = parseArgs({
    allowPositionals: true,
    options: { fixtures: { type: "boolean", default: false } },
});
const [command = "list", date] = positionals;
const log = loadLog(join(repoRoot, "docs", "log"), options.fixtures);
const where = log.real ? "docs/log/entries" : "docs/log/fixtures/entries";

if (command === "list")
{
    for (const day of [...log.days].sort((a, b) => a.date.localeCompare(b.date)))
    {
        console.log(`${day.date}  ${day.stardate}  ${log.entries.has(day.date) ? "written" : "missing"}`);
    }
}
else if (command === "brief" && date)
{
    process.stdout.write(dayBrief(log, date));
}
else if (command === "check")
{
    const failures = [];
    for (const [day, text] of log.entries) for (const problem of checkEntry(log, day, text)) failures.push(`${where}/${day}.md ${problem}`);
    const missing = log.days.filter((day) => !log.entries.has(day.date)).length;
    if (failures.length)
    {
        console.error(`Captain's entries: ${failures.length} problem(s)`);
        for (const failure of failures) console.error("  " + failure);
        process.exit(1);
    }
    console.log(`Captain's entries: ${log.entries.size} in ${where} fine, ${missing} day(s) without one.`);
}
else
{
    console.error("usage: node tools/log/entry.mjs [list | brief <YYYY-MM-DD> | check] [--fixtures]");
    process.exit(2);
}
