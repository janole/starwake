// Exports the captain's log data from what only this machine has: the vault's plans and work
// manifests, `boba usage`, the local session logs (profile, model, effort, status changes) and
// PR facts from `gh`. Writes a stable, diff-friendly docs/log/data/ and copies the plans' images
// to docs/log/assets/. Only allowlisted fields go out, and the privacy check runs before anything
// is written. `--check` runs only the check, on what is already on disk.
//
//   node tools/log/export.mjs [--check] [--vault <docs root>] [--sessions <dir>] [--since YYYY-MM-DD]
//                             [--dump <dir outside the repo>: where a refused export is left to inspect]
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, normalize, relative } from "node:path";
import { parseArgs } from "node:util";

import { parse as parseYaml } from "yaml";

import { checkTree, findLeaks, privateFragments } from "./privacy.mjs";

const project = "starwake";
const repo = "janole/starwake";
const repoRoot = join(dirname(new URL(import.meta.url).pathname), "..", "..");
const logRoot = join(repoRoot, "docs", "log");
const imageTypes = /\.(?:png|jpe?g|gif|webp|avif)$/i;

const { values: options } = parseArgs({
    options: {
        check: { type: "boolean", default: false },
        vault: { type: "string", default: join(homedir(), ".botbandit", "docs") },
        sessions: { type: "string", default: join(homedir(), ".botbandit", "sessions") },
        since: { type: "string", default: "2026-12-03" },
        dump: { type: "string" },
    },
});
const planDir = join(options.vault, "projects", project, "plans");

// The log's stardate for a UTC day: the year, then the day of the year (2026-12-14 → 2026.348).
function stardate(day)
{
    const date = new Date(day + "T00:00:00Z");
    const start = Date.UTC(date.getUTCFullYear(), 0, 1);
    const ordinal = Math.floor((date.getTime() - start) / 86_400_000) + 1;

    return date.getUTCFullYear() + "." + String(ordinal).padStart(3, "0");
}

// ---------------------------------------------------------------------------------------------
// Vault

function readPlans()
{
    return readdirSync(planDir).filter((name) => name.endsWith(".md")).sort().map((name) =>
    {
        const text = readFileSync(join(planDir, name), "utf8");
        const match = /^---\n([\s\S]*?)\n---\n?([\s\S]*)$/.exec(text);
        const meta = match ? parseYaml(match[1]) ?? {} : {};

        return { slug: name.replace(/\.md$/, ""), path: join(planDir, name), meta, body: match ? match[2] : text };
    });
}

function docTitle(path)
{
    const file = join(options.vault, path);
    if (existsSync(file))
    {
        const title = /^title:\s*["']?(.+?)["']?\s*$/m.exec(readFileSync(file, "utf8"))?.[1];
        if (title) return title.replace(/^Starwake · /, "");
    }

    return basename(path, ".md").replace(/^\d+-/, "").replaceAll("-", " ");
}

// Vault links become plain words: a plan of this project by its number, anything else by title.
function plainLinks(text)
{
    return text.replace(/\[\[doc:([^\]#]+)(?:#([^\]]+))?\]\]/g, (_, path, item) =>
    {
        const plan = new RegExp(`^projects/${project}/plans/(?:plan-)?(\\d+)-`).exec(path);
        const label = plan ? "plan " + plan[1] : docTitle(path);

        return item ? `${label} (${item})` : label;
    });
}

// The brief is the plan's first paragraph of prose: the intro before the first heading, or the
// opening of the first section when the plan starts with a heading.
function briefOf(body)
{
    const paragraphs = body.split(/\n\s*\n/).map((block) => block.trim());
    const prose = paragraphs.find((block) => block && !/^(?:#|>|[-*+] |\d+\. |\||!\[|```|<)/.test(block));

    return prose ? plainLinks(prose.replace(/\s*\n\s*/g, " ")) : null;
}

function imagesOf(plan)
{
    const images = [];
    for (const [, alt, target] of plan.body.matchAll(/!\[([^\]]*)\]\(([^)\s]+)\)/g))
    {
        if (!imageTypes.test(target) || /^[a-z]+:/i.test(target)) continue;
        const source = normalize(join(dirname(plan.path), decodeURIComponent(target)));
        if (!source.startsWith(join(options.vault, "projects", project) + "/") || !existsSync(source)) continue;
        images.push({ source, src: `assets/${plan.slug}/${basename(source)}`, alt: plainLinks(alt) });
    }

    return images;
}

// ---------------------------------------------------------------------------------------------
// Sessions, usage and PRs

function run(command, args)
{
    return execFileSync(command, args, { encoding: "utf8", maxBuffer: 256 * 1024 * 1024, stdio: ["ignore", "pipe", "inherit"] });
}

const boba = process.env.BOBA_BIN || "boba";

function itemUsage()
{
    const report = JSON.parse(run(boba, ["usage", "--by", "work-item", "--project", project, "--since", "all", "--include-unmerged", "--json"]));

    return new Map(report.items.map((entry) => [entry.item.address, entry]));
}

function dayUsage()
{
    return JSON.parse(run(boba, ["usage", "--by", "day,session", "--since", options.since, "--json"])).rows;
}

function pullRequests()
{
    const fields = "number,title,state,createdAt,mergedAt,additions,deletions,changedFiles";

    return JSON.parse(run("gh", ["pr", "list", "--repo", repo, "--state", "all", "--limit", "1000", "--json", fields]));
}

// One pass over the session logs touched since the first day: each session's project and first
// config (profile, model, effort), and every real status change of this project's work items.
function scanSessions(wanted)
{
    const sessions = new Map();
    const changes = [];
    const since = Date.parse(options.since + "T00:00:00Z");
    for (const name of readdirSync(options.sessions))
    {
        if (!name.endsWith(".jsonl")) continue;
        const id = name.slice(0, -6);
        const path = join(options.sessions, name);
        if (!wanted.has(id) && statSync(path).mtimeMs < since) continue;
        const text = readFileSync(path, "utf8");
        if (!wanted.has(id) && !text.includes(`projects/${project}/`) && !text.includes(`"projectSlug":"${project}"`)) continue;
        const session = { project: null, config: null };
        for (const line of text.split("\n"))
        {
            if (line.startsWith("{\"type\":\"config\"") && !session.config) session.config = JSON.parse(line).config;
            else if (line.startsWith("{\"type\":\"session_project\"")) session.project = JSON.parse(line).projectSlug;
            else if (line.startsWith("{\"type\":\"work_item_updated\""))
            {
                const event = JSON.parse(line);
                if (event.previousStatus !== event.status) changes.push(event);
            }
        }
        sessions.set(id, session);
    }

    return { sessions, changes };
}

// ---------------------------------------------------------------------------------------------
// Shaping

function tokensOf(tokens)
{
    return { fresh: tokens.fresh ?? tokens.uncached ?? 0, cacheRead: tokens.cacheRead ?? 0, cacheWrite: tokens.cacheWrite ?? 0, output: tokens.output ?? 0 };
}

function addTokens(into, tokens)
{
    for (const key of Object.keys(into)) into[key] += tokens[key];
}

function emptyTokens()
{
    return { fresh: 0, cacheRead: 0, cacheWrite: 0, output: 0 };
}

const dayOf = (iso) => iso.slice(0, 10);

function prNumber(url)
{
    const match = new RegExp(`github\\.com/${repo}/pull/(\\d+)`).exec(String(url));

    return match ? Number(match[1]) : null;
}

// Dependencies use the export's item keys: a bare id is in the same plan, a vault address names its plan.
function dependencyKey(slug, dependency)
{
    const address = new RegExp(`^projects/${project}/plans/([^/]+)\\.md#(.+)$`).exec(dependency);

    return address ? `${address[1]}#${address[2]}` : dependency.includes("#") ? dependency : `${slug}#${dependency}`;
}

function usageOf(entry, sessions)
{
    if (!entry) return null;
    const runs = entry.sessions.map((session) =>
    {
        const config = sessions.get(session.id)?.config ?? {};
        const span = session.metrics.span;

        return {
            role: session.role,
            relation: session.relation,
            agent: session.agent,
            profile: config.profile ?? null,
            model: config.model ?? null,
            effort: config.effort ?? null,
            start: span ? new Date(span.start).toISOString() : null,
            end: span ? new Date(span.end).toISOString() : null,
            tokens: tokensOf(session.metrics.tokens),
            activeMs: session.metrics.activeMs,
            toolCalls: session.metrics.toolCalls,
        };
    }).sort((a, b) => String(a.start).localeCompare(String(b.start)) || a.role.localeCompare(b.role));

    return {
        merged: entry.merged,
        tokens: tokensOf(entry.total.tokens),
        outputByModel: sortKeys(entry.total.outputByModel),
        activeMs: entry.total.activeMs,
        toolCalls: entry.total.toolCalls,
        reviewRounds: entry.reviews.rounds,
        sessions: runs,
    };
}

function sortKeys(object)
{
    return Object.fromEntries(Object.entries(object ?? {}).sort(([a], [b]) => a.localeCompare(b)));
}

function build()
{
    const plans = readPlans().filter((plan) => plan.meta.work?.items);
    const usage = itemUsage();
    const prs = pullRequests();
    const wanted = new Set([...usage.values()].flatMap((entry) => entry.sessions.map((session) => session.id)));
    const { sessions, changes } = scanSessions(wanted);
    const fragments = [];

    const sessionItem = new Map();
    const prItems = new Map();
    const dayItems = new Map();
    const touch = (day, key) =>
    {
        if (!dayItems.has(day)) dayItems.set(day, new Map());
        const items = dayItems.get(day);
        if (!items.has(key)) items.set(key, { item: key, changes: [], prs: [], tokens: emptyTokens(), activeMs: 0 });

        return items.get(key);
    };

    const planFiles = [];
    const assets = [];
    for (const plan of plans)
    {
        const docPath = `projects/${project}/plans/${plan.slug}.md`;
        const images = imagesOf(plan);
        assets.push(...images);
        const items = plan.meta.work.items.map((item) =>
        {
            const key = `${plan.slug}#${item.id}`;
            const address = `${docPath}#${item.id}`;
            if (item.note) fragments.push(String(item.note));
            for (const question of item.questions ?? []) fragments.push(String(question.prompt ?? ""), String(question.answer?.comment ?? ""));
            const history = changes.filter((event) => event.documentPath === docPath && event.itemId === item.id)
                .map((event) => ({ at: event.timestamp, from: event.previousStatus ?? null, to: event.status }))
                .sort((a, b) => a.at.localeCompare(b.at))
                .filter((change, index, all) => index === 0 || change.at !== all[index - 1].at || change.to !== all[index - 1].to);
            const completed = item.completed ? String(item.completed).slice(0, 10) : null;
            if (completed && !history.some((change) => change.to === "done")) history.push({ at: completed + "T00:00:00.000Z", from: null, to: "done" });
            for (const change of history) touch(dayOf(change.at), key).changes.push(change);
            const numbers = [...new Set((item.prs ?? []).map(prNumber).filter((n) => n !== null))].sort((a, b) => a - b);
            for (const number of numbers) prItems.set(number, [...(prItems.get(number) ?? []), key]);
            const entry = usage.get(address);
            for (const session of entry?.sessions ?? []) if (!sessionItem.has(session.id)) sessionItem.set(session.id, key);

            return {
                id: item.id,
                title: item.title,
                status: item.status,
                completed,
                dependsOn: (item.dependsOn ?? []).map((dependency) => dependencyKey(plan.slug, String(dependency))),
                prs: numbers,
                history,
                usage: usageOf(entry, sessions),
            };
        });
        const moments = items.flatMap((item) => item.history.map((change) => change.at)).sort();
        planFiles.push({
            slug: plan.slug,
            data: {
                id: /^(?:plan-)?(\d+)/.exec(plan.slug)?.[1] ?? plan.slug,
                slug: plan.slug,
                title: String(plan.meta.title ?? plan.slug).replace(/^Starwake · /, ""),
                status: plan.meta.status ?? null,
                brief: briefOf(plan.body),
                first: moments[0] ? dayOf(moments[0]) : null,
                last: moments.length ? dayOf(moments.at(-1)) : null,
                items,
                images: images.map(({ src, alt }) => ({ src, alt })),
            },
        });
    }

    const prList = prs.map((pr) => ({
        number: pr.number,
        title: pr.title,
        state: pr.state.toLowerCase(),
        createdAt: pr.createdAt,
        mergedAt: pr.mergedAt || null,
        additions: pr.additions,
        deletions: pr.deletions,
        changedFiles: pr.changedFiles,
        items: [...new Set(prItems.get(pr.number) ?? [])].sort(),
    })).sort((a, b) => a.number - b.number);
    for (const pr of prList)
    {
        if (!pr.mergedAt) continue;
        for (const key of pr.items) touch(dayOf(pr.mergedAt), key).prs.push(pr.number);
    }

    const projectSessions = new Set([...sessions].filter(([, session]) => session.project === project).map(([id]) => id));
    for (const id of sessionItem.keys()) projectSessions.add(id);
    const dayTotals = new Map();
    for (const row of dayUsage())
    {
        const { day, session } = row.key;
        if (!projectSessions.has(session) || day < options.since) continue;
        if (!dayTotals.has(day)) dayTotals.set(day, { tokens: emptyTokens(), activeMs: 0, sessions: 0, models: new Set() });
        const total = dayTotals.get(day);
        addTokens(total.tokens, tokensOf(row.tokens));
        total.activeMs += row.activeMs;
        total.sessions += 1;
        const model = sessions.get(session)?.config?.model;
        if (model) total.models.add(model);
        const key = sessionItem.get(session);
        if (key)
        {
            const item = touch(day, key);
            addTokens(item.tokens, tokensOf(row.tokens));
            item.activeMs += row.activeMs;
        }
    }

    const allDays = [...new Set([...dayItems.keys(), ...dayTotals.keys(), ...prList.filter((pr) => pr.mergedAt).map((pr) => dayOf(pr.mergedAt))])]
        .filter((day) => day >= options.since).sort().reverse();
    const days = allDays.map((day) =>
    {
        const total = dayTotals.get(day);

        return {
            date: day,
            stardate: stardate(day),
            items: [...(dayItems.get(day)?.values() ?? [])].sort((a, b) => a.item.localeCompare(b.item))
                .map((item) => ({ ...item, prs: [...new Set(item.prs)].sort((a, b) => a - b) })),
            prsMerged: prList.filter((pr) => pr.mergedAt && dayOf(pr.mergedAt) === day).map((pr) => pr.number),
            usage: {
                tokens: total?.tokens ?? emptyTokens(),
                activeMs: total?.activeMs ?? 0,
                sessions: total?.sessions ?? 0,
                models: [...(total?.models ?? [])].sort(),
            },
        };
    });

    const allItems = planFiles.flatMap((plan) => plan.data.items);
    const statuses = {};
    for (const item of allItems) statuses[item.status] = (statuses[item.status] ?? 0) + 1;
    const tokens = emptyTokens();
    for (const day of days) addTokens(tokens, day.usage.tokens);
    const totals = {
        since: options.since,
        first: days.at(-1)?.date ?? null,
        last: days[0]?.date ?? null,
        days: days.length,
        plans: planFiles.length,
        items: allItems.length,
        itemsByStatus: sortKeys(statuses),
        prsMerged: prList.filter((pr) => pr.mergedAt).length,
        tokens,
        activeMs: days.reduce((sum, day) => sum + day.usage.activeMs, 0),
        sessions: days.reduce((sum, day) => sum + day.usage.sessions, 0),
    };

    const files = new Map();
    const json = (value) => JSON.stringify(value, null, 2) + "\n";
    for (const plan of planFiles) files.set(`data/plans/${plan.slug}.json`, json(plan.data));
    files.set("data/days.json", json(days));
    files.set("data/prs.json", json(prList));
    files.set("data/totals.json", json(totals));

    return { files, assets, fragments: privateFragments(fragments) };
}

// ---------------------------------------------------------------------------------------------
// Writing

function writeIfChanged(path, content)
{
    if (existsSync(path) && readFileSync(path).equals(Buffer.from(content))) return false;
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, content);

    return true;
}

// Removes files under a folder that this export didn't produce, so a dropped plan or image goes.
function prune(folder, keep)
{
    if (!existsSync(folder)) return 0;
    let removed = 0;
    for (const name of readdirSync(folder, { recursive: true }))
    {
        const path = join(folder, String(name));
        if (statSync(path).isFile() && !keep.has(path))
        {
            rmSync(path);
            removed++;
        }
    }

    return removed;
}

function vaultFragments()
{
    const fragments = [];
    for (const plan of readPlans())
    {
        for (const item of plan.meta.work?.items ?? [])
        {
            if (item.note) fragments.push(String(item.note));
            for (const question of item.questions ?? []) fragments.push(String(question.prompt ?? ""), String(question.answer?.comment ?? ""));
        }
    }

    return privateFragments(fragments);
}

function report(leaks)
{
    for (const leak of leaks) console.error(`  ${leak.file}${leak.line ? ":" + leak.line : ""}  ${leak.rule}  (${leak.excerpt})`);
}

if (options.check)
{
    const leaks = checkTree(logRoot, ["data", "entries", "assets"], existsSync(planDir) ? vaultFragments() : []);
    if (leaks.length)
    {
        console.error(`log:export --check: ${leaks.length} finding(s) in docs/log/`);
        report(leaks);
        process.exit(1);
    }
    console.log("log:export --check: docs/log/ is clean.");
    process.exit(0);
}

const { files, assets, fragments } = build();
const leaks = [];
for (const [name, content] of files) for (const leak of findLeaks(content, fragments)) leaks.push({ file: name, ...leak });
for (const asset of assets) for (const leak of findLeaks(asset.src, fragments)) leaks.push({ file: asset.src, ...leak, line: 0 });
if (leaks.length)
{
    console.error(`log:export: ${leaks.length} finding(s); nothing written to docs/log/.`);
    report(leaks);
    if (options.dump)
    {
        for (const [name, content] of files) writeIfChanged(join(options.dump, name), content);
        console.error(`The refused export is in ${options.dump}.`);
    }
    process.exit(1);
}

let changed = 0;
const keepData = new Set();
for (const [name, content] of files)
{
    const path = join(logRoot, name);
    keepData.add(path);
    if (writeIfChanged(path, content)) changed++;
}
const keepAssets = new Set();
for (const asset of assets)
{
    const path = join(logRoot, asset.src);
    keepAssets.add(path);
    if (writeIfChanged(path, readFileSync(asset.source))) changed++;
}
const removed = prune(join(logRoot, "data"), keepData) + prune(join(logRoot, "assets"), keepAssets);
console.log(`log:export: ${files.size} data files, ${assets.length} images; ${changed} written, ${removed} removed (${relative(repoRoot, logRoot)}).`);
