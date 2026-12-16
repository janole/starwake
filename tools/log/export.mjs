// Exports the captain's log data from what only this machine has: the vault's plans and work
// manifests, `boba usage`, the local session logs (profile, model, effort, status changes) and
// PR facts from `gh`. Writes a stable, diff-friendly docs/log/data/ and copies the plans' images
// to docs/log/assets/. Everything about the process goes out as written (each plan's whole body,
// every item's section, notes, questions and answers), after a rewrite: vault links become site
// links, home paths `~/…`, the machine's name "the Mac", and session ids are dropped. The
// privacy check runs before anything is written and names the vault lines it can't clean.
// Plan quota: the first run of each UTC day adds a `boba subscriptions` snapshot to
// data/quota.json, and each rise of a weekly window between snapshots is shared out to days and
// items by their tokens on that subscription.
// `--check` runs only the check, on what is already on disk.
//
//   node tools/log/export.mjs [--check] [--vault <docs root>] [--sessions <dir>] [--since YYYY-MM-DD]
//                             [--dump <dir outside the repo>: where a refused export is left to inspect]
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, normalize, relative } from "node:path";
import { parseArgs } from "node:util";

import { parse as parseYaml } from "yaml";

import { checkTree, findLeaks, machineNames } from "./privacy.mjs";
import { labels } from "./site/model.mjs";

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

        const body = match ? match[2] : text;
        const bodyLine = text.slice(0, text.length - body.length).split("\n").length;

        return { slug: name.replace(/\.md$/, ""), path: join(planDir, name), meta, body, bodyLine };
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

    return basename(path, ".md");
}

const planPath = new RegExp(`^projects/${project}/plans/((?:plan-)?(\\d+)-[^/]+)\\.md$`);

// A vault document as markdown: this project's plans (and their items) link to the site's plan
// page, relative to the log root like the assets; anything else is named by its title.
function siteLink(path, item)
{
    const plan = planPath.exec(path);
    if (!plan) return docTitle(path);
    const href = `plans/${plan[1]}.html` + (item ? "#" + item : "");
    const label = labels[plan[1]] ?? plan[2];

    return `[${item ? label + "#" + item : "plan " + label}](${href})`;
}

const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const home = homedir();
const machine = new RegExp(`\\b(?:${machineNames().map(escape).join("|") || "(?!)"})(?:\\.local)?\\b`, "gi");
const sessionId = "`?01[0-9A-HJKMNP-TV-Z]{24}`?";

/** Rewrites vault text for the public log: site links, `~/…` home paths, "the Mac", no session ids. Never adds or removes a line. */
function rewrite(text)
{
    if (text === null || text === undefined) return null;

    return String(text)
        .replace(/\[\[doc:([^\]#]+)(?:#([^\]]+))?\]\]/g, (_, path, item) => siteLink(path, item))
        .replace(new RegExp(`(?:(?:~|${escape(home)})/\\.botbandit/docs/)?(projects/${project}/[\\w./-]+?\\.md)(?:#([\\w-]+))?(?![\\w/])`, "g"), (_, path, item) => siteLink(path, item))
        .replaceAll(home + "/", "~/")
        .replace(machine, "the Mac")
        .replace(new RegExp(`\\([ \\t]*(?:the[ \\t]+)?session[ \\t]+${sessionId}[ \\t]*\\)`, "gi"), "")
        .replace(new RegExp(`(?:the[ \\t]+)?session[ \\t]+${sessionId},?[ \\t]*`, "gi"), "")
        .replace(new RegExp(`[ \\t]*${sessionId}`, "g"), "");
}

// The brief is the plan's first paragraph of prose: the intro before the first heading, or the
// opening of the first section when the plan starts with a heading.
function briefOf(body)
{
    const paragraphs = body.split(/\n\s*\n/).map((block) => block.trim());
    const prose = paragraphs.find((block) => block && !/^(?:#|>|[-*+] |\d+\. |\||!\[|```|<)/.test(block));

    return prose ? prose.replace(/\s*\n\s*/g, " ") : null;
}

// A heading's section: the lines after it, up to the next heading of the same or a higher level.
function sectionOf(body, heading)
{
    if (!heading) return null;
    const lines = body.split("\n");
    let level = 0;
    let fence = false;
    const taken = [];
    for (const line of lines)
    {
        if (/^\s*(?:```|~~~)/.test(line)) fence = !fence;
        const match = fence ? null : /^(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line);
        if (level && match && match[1].length <= level) break;
        if (level) taken.push(line);
        else if (match && match[2] === String(heading).trim()) level = match[1].length;
    }

    return level ? taken.join("\n").trim() : null;
}

function imagesOf(plan)
{
    const images = [];
    for (const [, alt, target] of plan.body.matchAll(/!\[([^\]]*)\]\(([^)\s]+)\)/g))
    {
        if (!imageTypes.test(target) || /^[a-z]+:/i.test(target)) continue;
        const source = normalize(join(dirname(plan.path), decodeURIComponent(target)));
        if (!source.startsWith(join(options.vault, "projects", project) + "/") || !existsSync(source)) continue;
        images.push({ target, source, src: `assets/${plan.slug}/${basename(source)}`, alt: rewrite(alt) });
    }

    return images;
}

// The plan body as published: images point at their copies, relative links to other vault
// documents become site links or titles, and then the common rewrite.
function publishBody(plan, images)
{
    const copied = new Map(images.map((image) => [image.target, image.src]));
    const body = plan.body
        .replace(/(!?)\[([^\]]*)\]\(([^)\s]+)\)/g, (whole, bang, text, target) =>
        {
            if (bang) return copied.has(target) ? `![${text}](${copied.get(target)})` : whole;
            if (/^[a-z]+:|^#/i.test(target) || !/\.md(?:#|$)/.test(target)) return whole;
            const [file, item] = decodeURIComponent(target).split("#");
            const path = relative(options.vault, normalize(join(dirname(plan.path), file)));

            return planPath.test(path) ? siteLink(path, item).replace(/^\[[^\]]*\]/, `[${text}]`) : text;
        });

    return rewrite(body);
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
    return JSON.parse(run(boba, ["usage", "--by", "day,session,model", "--since", options.since, "--json"])).rows;
}

// The subscription whose quota a model draws on, named as `boba subscriptions` names it.
function subscriptionOf(model)
{
    if (/^claude-/.test(model)) return "claude";
    if (/^gpt-|codex/.test(model)) return "codex";
    if (/:cloud$/.test(model)) return "ollama";

    return null;
}

const subscriptionNames = { claude: "Claude", codex: "ChatGPT", ollama: "Ollama Cloud" };
// Window reset times jitter by fractions of a second between observations; minutes are enough.
const toMinute = (iso) => iso ? new Date(Math.round(Date.parse(iso) / 60_000) * 60_000).toISOString() : null;

// Today's plan quota: every working subscription's windows, with its plan name and percentages
// only (no account ids, connections or hosts). Null when `boba subscriptions` can't answer.
function quotaSnapshot()
{
    let report;
    try
    {
        report = JSON.parse(run(boba, ["subscriptions", "--json"]));
    }
    catch (error)
    {
        console.warn(`log:export: no quota snapshot (${error.message.split("\n")[0]}).`);

        return null;
    }
    const subscriptions = (report.accounts ?? []).filter((account) => account.state === "ok" && account.latest?.status?.rateWindows?.length).map((account) =>
    {
        const status = account.latest.status;
        const plan = status.plan ? String(status.plan) : null;
        const name = account.label ?? account.latest.label ?? [subscriptionNames[account.provider] ?? account.provider, plan && plan[0].toUpperCase() + plan.slice(1)].filter(Boolean).join(" ");

        return {
            id: String(account.provider),
            name: String(name),
            plan,
            observedAt: account.latest.observedAt ?? null,
            windows: status.rateWindows.map((window) => ({
                label: String(window.label),
                scope: window.scope ?? "account",
                minutes: window.durationMins ?? null,
                usedPct: window.utilizationPct ?? null,
                resetsAt: toMinute(window.resetsAt),
            })),
        };
    }).sort((a, b) => a.id.localeCompare(b.id));
    const takenAt = report.takenAt ?? new Date().toISOString();

    return { date: dayOf(takenAt), takenAt, subscriptions };
}

// The snapshots kept so far, plus today's when the day has none yet: the first run of a UTC day
// (the nightly one) sets its snapshot, so later runs that day change nothing.
function quotaHistory()
{
    const file = join(logRoot, "data", "quota.json");
    const kept = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")).snapshots ?? [] : [];
    const today = dayOf(new Date().toISOString());
    if (kept.some((snapshot) => snapshot.date === today)) return kept;
    const snapshot = quotaSnapshot();

    return snapshot ? [...kept, snapshot].sort((a, b) => a.date.localeCompare(b.date)) : kept;
}

const weekly = (subscription) => subscription?.windows.find((window) => window.minutes === 10080 && window.scope === "account") ?? null;
const percent = (n) => Math.round(n * 100) / 100;

// Each rise of a subscription's 7-day window between two snapshots is shared out over the days
// from the earlier snapshot up to the later one, by tokens on that subscription: the whole
// machine's tokens make up the window, and this project's days and items get their part of it.
// A window that reset in between only shows what was used since the reset, so it is a floor.
function quotaShares(snapshots, machineTokens, projectTokens, itemTokens)
{
    const days = new Map();
    const items = new Map();
    for (let k = 1; k < snapshots.length; k++)
    {
        const before = snapshots[k - 1];
        const after = snapshots[k];
        for (const subscription of after.subscriptions)
        {
            const now = weekly(subscription);
            const then = weekly(before.subscriptions.find((other) => other.id === subscription.id));
            if (now?.usedPct === null || now?.usedPct === undefined || !then || then.usedPct === null) continue;
            const reset = Math.abs(Date.parse(now.resetsAt) - Date.parse(then.resetsAt)) > 3_600_000;
            const rise = Math.max(0, reset ? now.usedPct : now.usedPct - then.usedPct);
            const span = [...machineTokens.keys()].filter((day) => day >= before.date && day < after.date);
            const total = span.reduce((sum, day) => sum + (machineTokens.get(day)[subscription.id] ?? 0), 0);
            if (!total) continue;
            for (const day of span)
            {
                const share = rise * (projectTokens.get(day)?.[subscription.id] ?? 0) / total;
                if (!share) continue;
                if (!days.has(day)) days.set(day, []);
                days.get(day).push({ subscription: subscription.id, name: subscription.name, window: now.label, pct: percent(share), weekPct: now.usedPct, floor: reset });
                for (const [key, tokens] of itemTokens.get(day) ?? [])
                {
                    const part = rise * (tokens[subscription.id] ?? 0) / total;
                    if (!part) continue;
                    if (!items.has(day)) items.set(day, new Map());
                    const quota = items.get(day).get(key) ?? {};
                    quota[subscription.id] = percent(part);
                    items.get(day).set(key, quota);
                }
            }
        }
    }

    return { days, items };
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

// Commits that landed an item without a PR: the SHAs on this repository.
function commitsOf(commits)
{
    const shas = (commits ?? []).map((commit) => new RegExp(`(?:^|/)${escape(repo)}@([0-9a-f]{7,40})$`).exec(String(commit))?.[1]).filter(Boolean);

    return [...new Set(shas)];
}

// A question the operator was asked, with its options and answer as written.
function questionOf(question)
{
    const answer = question.answer;

    return {
        id: question.id,
        prompt: rewrite(question.prompt),
        askedAt: question.askedAt ? String(question.askedAt) : null,
        options: (question.options ?? []).map((option) => ({ id: option.id, label: rewrite(option.label), description: rewrite(option.description) })),
        answer: answer
            ? {
                optionIds: (answer.optionIds ?? []).map(String),
                comment: rewrite(answer.comment),
                answeredAt: answer.answeredAt ? String(answer.answeredAt) : null,
            }
            : null,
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
    // Where in the vault a published text came from, so a finding names the line to fix there.
    const sources = [];
    const source = (where, text) =>
    {
        if (text) sources.push({ where, text });

        return text;
    };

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
        const body = publishBody(plan, images);
        sources.push({ where: docPath, text: body, firstLine: plan.bodyLine });
        const items = plan.meta.work.items.map((item) =>
        {
            const key = `${plan.slug}#${item.id}`;
            const address = `${docPath}#${item.id}`;
            const at = (field) => `${docPath} item ${item.id} ${field}`;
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
                title: source(at("title"), rewrite(item.title)),
                status: item.status,
                completed,
                dependsOn: (item.dependsOn ?? []).map((dependency) => dependencyKey(plan.slug, String(dependency))),
                prs: numbers,
                commits: commitsOf(item.commits),
                history,
                section: item.section ? { heading: rewrite(item.section), text: rewrite(sectionOf(plan.body, item.section)) } : null,
                note: source(at("note"), rewrite(item.note)),
                questions: (item.questions ?? []).map((question) =>
                {
                    const published = questionOf(question);
                    const texts = [published.prompt, ...published.options.flatMap((option) => [option.label, option.description]), published.answer?.comment];
                    source(at(`question ${question.id}`), texts.filter(Boolean).join("\n"));

                    return published;
                }),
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
                tags: (plan.meta.tags ?? []).map(String),
                brief: briefOf(body),
                first: moments[0] ? dayOf(moments[0]) : null,
                last: moments.length ? dayOf(moments.at(-1)) : null,
                items,
                images: images.map(({ src, alt }) => ({ src, alt })),
                body,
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
    // Tokens per day and subscription: the whole machine's, this project's and each item's.
    const machineTokens = new Map();
    const projectTokens = new Map();
    const itemTokens = new Map();
    const bump = (map, day, subscription, n) =>
    {
        if (!map.has(day)) map.set(day, {});
        map.get(day)[subscription] = (map.get(day)[subscription] ?? 0) + n;
    };
    for (const row of dayUsage())
    {
        const { day, session, model } = row.key;
        if (day < options.since) continue;
        const subscription = subscriptionOf(String(model));
        const used = tokensOf(row.tokens);
        const sum = used.fresh + used.cacheRead + used.cacheWrite + used.output;
        if (subscription) bump(machineTokens, day, subscription, sum);
        if (!projectSessions.has(session)) continue;
        if (subscription) bump(projectTokens, day, subscription, sum);
        if (!dayTotals.has(day)) dayTotals.set(day, { tokens: emptyTokens(), activeMs: 0, sessions: new Set(), models: new Set() });
        const total = dayTotals.get(day);
        addTokens(total.tokens, used);
        total.activeMs += row.activeMs;
        total.sessions.add(session);
        const configured = sessions.get(session)?.config?.model;
        if (configured) total.models.add(configured);
        const key = sessionItem.get(session);
        if (key)
        {
            const item = touch(day, key);
            addTokens(item.tokens, used);
            item.activeMs += row.activeMs;
            if (subscription)
            {
                if (!itemTokens.has(day)) itemTokens.set(day, new Map());
                const tokens = itemTokens.get(day).get(key) ?? {};
                tokens[subscription] = (tokens[subscription] ?? 0) + sum;
                itemTokens.get(day).set(key, tokens);
            }
        }
    }
    const snapshots = quotaHistory();
    const quota = quotaShares(snapshots, machineTokens, projectTokens, itemTokens);

    const allDays = [...new Set([...dayItems.keys(), ...dayTotals.keys(), ...prList.filter((pr) => pr.mergedAt).map((pr) => dayOf(pr.mergedAt))])]
        .filter((day) => day >= options.since).sort().reverse();
    const days = allDays.map((day) =>
    {
        const total = dayTotals.get(day);

        return {
            date: day,
            stardate: stardate(day),
            items: [...(dayItems.get(day)?.values() ?? [])].sort((a, b) => a.item.localeCompare(b.item))
                .map((item) =>
                {
                    const share = quota.items.get(day)?.get(item.item);

                    return { ...item, prs: [...new Set(item.prs)].sort((a, b) => a - b), ...(share ? { quota: sortKeys(share) } : {}) };
                }),
            prsMerged: prList.filter((pr) => pr.mergedAt && dayOf(pr.mergedAt) === day).map((pr) => pr.number),
            usage: {
                tokens: total?.tokens ?? emptyTokens(),
                activeMs: total?.activeMs ?? 0,
                sessions: total?.sessions.size ?? 0,
                models: [...(total?.models ?? [])].sort(),
            },
            ...(quota.days.has(day) ? { quota: quota.days.get(day).sort((a, b) => a.subscription.localeCompare(b.subscription)) } : {}),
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
        quotaSince: snapshots[0]?.date ?? null,
    };

    const files = new Map();
    const json = (value) => JSON.stringify(value, null, 2) + "\n";
    for (const plan of planFiles) files.set(`data/plans/${plan.slug}.json`, json(plan.data));
    files.set("data/days.json", json(days));
    files.set("data/prs.json", json(prList));
    files.set("data/totals.json", json(totals));
    files.set("data/quota.json", json({ snapshots }));

    return { files, assets, sources };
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

function report(leaks)
{
    for (const leak of leaks) console.error(`  ${leak.file}${leak.line ? ":" + leak.line : ""}  ${leak.rule}  (${leak.excerpt})`);
}

if (options.check)
{
    const leaks = checkTree(logRoot, ["data", "entries", "assets"], machineNames());
    if (leaks.length)
    {
        console.error(`log:export --check: ${leaks.length} finding(s) in docs/log/`);
        report(leaks);
        process.exit(1);
    }
    console.log("log:export --check: docs/log/ is clean.");
    process.exit(0);
}

const { files, assets, sources } = build();
const fragments = machineNames();
const leaks = [];
for (const [name, content] of files) for (const leak of findLeaks(content, fragments)) leaks.push({ file: name, ...leak });
for (const asset of assets) for (const leak of findLeaks(asset.src, fragments)) leaks.push({ file: asset.src, ...leak, line: 0 });
if (leaks.length)
{
    console.error(`log:export: ${leaks.length} finding(s); nothing written to docs/log/.`);
    report(leaks);
    const vaultLeaks = sources.flatMap(({ where, text, firstLine }) => findLeaks(text, fragments)
        .map((leak) => ({ ...leak, file: where, line: firstLine ? firstLine + leak.line - 1 : 0 })));
    if (vaultLeaks.length)
    {
        console.error("Fix these in the vault (the rewrite can't clean them):");
        report(vaultLeaks);
    }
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
