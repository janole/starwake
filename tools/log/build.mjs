// Builds the captain's log as static pages into dist/log/, next to the game's single-file
// dist/index.html: the landing page, the work items (timeline and plans), the day-by-day log, one
// page per plan and an Atom feed, each page with a markdown twin, plus llms.txt and llms-full.txt
// for agents one folder up, beside the game. It reads docs/log/data when this machine has an export and the
// synthetic fixtures otherwise, so CI and the gate build the same site from fixtures. Runs after
// `vite build`, which empties dist/ first.
//
//   node tools/log/build.mjs [--fixtures: build from the fixtures even when an export is there]
//                            [--out <dir>: write there instead of dist/log; llms*.txt go one up]
import { cpSync, existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { indexMd, llmsFull, llmsTxt, logMd, planMd, workMd } from "./site/markdown.mjs";
import { loadLog } from "./site/model.mjs";
import { feed, landingPage, logPage, planPage, workPage } from "./site/pages.mjs";

const repoRoot = fileURLToPath(new URL("../..", import.meta.url));
const site = join(repoRoot, "tools", "log", "site");
const { values: options } = parseArgs({
    options: {
        fixtures: { type: "boolean", default: false },
        out: { type: "string", default: join(repoRoot, "dist", "log") },
    },
});
const out = options.out;

const log = loadLog(join(repoRoot, "docs", "log"), options.fixtures);

rmSync(out, { recursive: true, force: true });
const write = (path, text) =>
{
    mkdirSync(dirname(join(out, path)), { recursive: true });
    writeFileSync(join(out, path), text);
};

write("index.html", landingPage(log));
write("work.html", workPage(log));
write("log.html", logPage(log));
for (const plan of log.plans) write(`plans/${plan.slug}.html`, planPage(log, plan));
write("feed.xml", feed(log));
// Every page's markdown twin, and llms.txt and llms-full.txt at the site root beside the game.
write("index.md", indexMd(log));
write("work.md", workMd(log));
write("log.md", logMd(log));
for (const plan of log.plans) write(`plans/${plan.slug}.md`, planMd(log, plan));
const full = llmsFull(log);
writeFileSync(join(out, "..", "llms.txt"), llmsTxt(log, full));
writeFileSync(join(out, "..", "llms-full.txt"), full);
cpSync(join(site, "log.css"), join(out, "log.css"));
cpSync(join(site, "log.js"), join(out, "log.js"));
if (log.assets && existsSync(log.assets)) cpSync(log.assets, join(out, "assets"), { recursive: true });

console.log(`log:build: ${log.plans.length} plans, ${log.items.length} items, ${log.days.length} days from ${log.real ? "docs/log/data" : "the fixtures"} → ${relative(repoRoot, out) || out}/`);
