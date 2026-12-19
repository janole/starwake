// Checks the captain's log site built from the fixtures, without a browser: every plan and work
// item is reachable within two clicks of the landing page, every local link and image points at a
// file that exists (and its #anchor at an id there), the feed has an entry per day, and the
// fixture entry and plan quota show. Every page has its markdown twin, every llms.txt link resolves,
// and llms-full.txt holds every work item. An item worked on without a status change gets its own
// day group, no file says "undefined", and llms.txt states its as-of time and llms-full.txt's size.
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, normalize, relative } from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = fileURLToPath(new URL("../..", import.meta.url));
const scratch = mkdtempSync(join(tmpdir(), "starwake-log-"));
// The log goes into log/, so llms.txt and llms-full.txt land beside it as they do in dist/.
const out = join(scratch, "log");
const failures = [];

try
{
    execFileSync(process.execPath, [join(repoRoot, "tools", "log", "build.mjs"), "--fixtures", "--out", out], { stdio: "pipe" });

    const pages = new Map();
    const walk = (dir) =>
    {
        for (const entry of readdirSync(dir, { withFileTypes: true }))
        {
            const path = join(dir, entry.name);
            if (entry.isDirectory()) walk(path);
            else if (entry.name.endsWith(".html")) pages.set(relative(out, path), readFileSync(path, "utf8"));
        }
    };
    walk(out);

    const ids = (html) => new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]));
    const links = (file) => [...pages.get(file).matchAll(/\s(?:href|src)="([^"]+)"/g)].map((match) => match[1]).filter((href) => !/^(?:[a-z]+:|\/\/)/i.test(href));

    // Every local link resolves; the game's ../index.html sits outside the log and is skipped.
    for (const file of pages.keys())
    {
        for (const href of links(file))
        {
            const [path, anchor] = href.split("#");
            const target = path ? normalize(join(dirname(file), path)) : file;
            if (target.startsWith("..")) continue;
            if (!existsSync(join(out, target))) failures.push(`${file}: link to missing ${href}`);
            else if (anchor && target.endsWith(".html") && !ids(pages.get(target)).has(anchor)) failures.push(`${file}: link to missing anchor ${href}`);
        }
    }

    // Within two clicks: the landing page links each plan page, and each plan page has every item.
    const fixtures = join(repoRoot, "docs", "log", "fixtures", "data");
    const plans = readdirSync(join(fixtures, "plans")).filter((name) => name.endsWith(".json"));
    for (const name of plans)
    {
        const plan = JSON.parse(readFileSync(join(fixtures, "plans", name), "utf8"));
        const page = `plans/${plan.slug}.html`;
        if (!links("index.html").includes(page)) failures.push(`index.html does not link ${page}`);
        const onPage = ids(pages.get(page) ?? "");
        for (const item of plan.items) if (!onPage.has(item.id)) failures.push(`${page} has no #${item.id}`);
        if (!/<nav class="[^"]*\bpnav\b/.test(pages.get(page) ?? "")) failures.push(`${page} has no previous/next plan buttons`);
    }

    // Every page names its markdown twin, the twin is there, and llms.txt links only files that exist.
    for (const [file, html] of pages)
    {
        const twin = file.replace(/\.html$/, ".md");
        if (!new RegExp(`<link rel="alternate" type="text/markdown"[^>]* href="${twin.split("/").at(-1)}"`).test(html)) failures.push(`${file} does not name its twin ${twin}`);
        if (!existsSync(join(out, twin))) failures.push(`${file} has no markdown twin ${twin}`);
    }
    const llms = readFileSync(join(scratch, "llms.txt"), "utf8");
    const site = "https://janole.github.io/starwake/";
    const llmsLinks = [...llms.matchAll(/\]\((https:\/\/janole\.github\.io\/starwake\/[^)]*)\)/g)].map((match) => match[1]);
    for (const url of llmsLinks) if (!existsSync(join(scratch, url.slice(site.length).split("#")[0]))) failures.push(`llms.txt links missing ${url}`);
    for (const name of plans) if (!llmsLinks.includes(`${site}log/plans/${name.replace(/\.json$/, ".md")}`)) failures.push(`llms.txt does not link plans/${name.replace(/\.json$/, ".md")}`);
    const full = readFileSync(join(scratch, "llms-full.txt"), "utf8");
    for (const name of plans)
    {
        const plan = JSON.parse(readFileSync(join(fixtures, "plans", name), "utf8"));
        for (const item of plan.items) if (!full.includes(`### ${item.id}: `)) failures.push(`llms-full.txt has no work item ${plan.id}#${item.id}`);
    }
    if (!full.includes("log, stardate 2026.337.")) failures.push("llms-full.txt does not hold the fixture entry");
    if (!/As of \d{4}-\d\d-\d\d \d\d:\d\d/.test(llms)) failures.push("llms.txt has no as-of line");
    if (!/llms-full\.txt\]\([^)]+\) \(about \d+ KB, roughly \d+k tokens\)/.test(llms)) failures.push("llms.txt does not state the size of llms-full.txt");

    // A day an item used tokens but kept its status files it under its own group, in the HTML and the twin.
    const logMd = readFileSync(join(out, "log.md"), "utf8");
    if (!/<h3 class="label">Worked, no status change · 1<\/h3><ul class="moves"><li><span class="chip c-done">/.test(pages.get("log.html"))) failures.push("log.html does not file the fixture's unchanged item under Worked, no status change (as done)");
    if (!/\*\*Worked, no status change \(1\)\*\*\n\n- `done` \[001#first-light\]/.test(logMd)) failures.push("log.md does not file the fixture's unchanged item under Worked, no status change (as done)");
    for (const [name, text] of [["llms.txt", llms], ["llms-full.txt", full], ["log.md", logMd], ["index.md", readFileSync(join(out, "index.md"), "utf8")]]) if (text.includes("undefined")) failures.push(`${name} says undefined`);

    const feed = readFileSync(join(out, "feed.xml"), "utf8");
    const days = JSON.parse(readFileSync(join(fixtures, "days.json"), "utf8"));
    if ((feed.match(/<entry>/g) ?? []).length !== days.length) failures.push(`feed.xml has not one entry per day (${days.length})`);
    if (feed.includes("&lt;svg")) failures.push("feed.xml carries pixel-font SVG; the feed lists chips and badges as plain text");
    if (!/&lt;li&gt;&lt;b&gt;DONE&lt;\/b&gt; · 001 · /.test(feed)) failures.push("feed.xml does not list the fixture's done item as plain text (DONE · 001 · …)");
    if (!pages.get("log.html").includes("log, stardate 2026.337.")) failures.push("log.html does not show the fixture entry");
    if (!pages.get("log.html").includes("2.4%</b> of the Sample Plan week")) failures.push("log.html does not show the fixture day's plan quota");
    if (!pages.get("plans/001-sample-mission.html")?.includes("1.8%</b> of a Sample Plan week")) failures.push("the fixture plan page does not show its plan quota");
    if (!pages.get("index.html").includes("Sample data")) failures.push("a fixture build does not say it shows sample data");
}
finally
{
    rmSync(scratch, { recursive: true, force: true });
}

if (failures.length)
{
    console.error(`Captain's log site check: ${failures.length} failure(s)`);
    for (const failure of failures) console.error("  " + failure);
    process.exit(1);
}
console.log("Captain's log site check: links, anchors, two-click reach, feed, markdown twins and llms.txt fine; plan quota shows.");
