// The pieces every log page shares: formatting, markdown, the page frame, the pixel chips and
// badges, and one work item's details (the same in the timeline drawer, the plan accordion and
// the plan's own page).
import { readFileSync } from "node:fs";

import { Marked } from "marked";

import { isShelved, tokenSum } from "./model.mjs";
import { pixelSymbols, px } from "./pixel.mjs";

/** The GitHub repository the PR badges link into. */
export const repoUrl = "https://github.com/janole/starwake";
/** Where the published log lives, for the feed's absolute links. */
export const siteUrl = "https://janole.github.io/starwake/log/";

/** Escapes text for HTML content and attributes. */
export const esc = (text) => String(text ?? "").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll("\"", "&quot;");

const zone = "Europe/Berlin";
const hourMinute = new Intl.DateTimeFormat("en-GB", { timeZone: zone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
const shortDate = new Intl.DateTimeFormat("en-GB", { timeZone: zone, day: "numeric", month: "short" });
const longDate = new Intl.DateTimeFormat("en-GB", { timeZone: zone, weekday: "long", day: "numeric", month: "long", year: "numeric" });
const dayKey = new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" });

/** Hours and minutes of an ISO time in Europe/Berlin. */
export const hm = (iso) => hourMinute.format(new Date(iso));
/** The Europe/Berlin day (YYYY-MM-DD) of an ISO time. */
export const dayOf = (iso) => dayKey.format(new Date(iso));
/** A short date ("13 Dec") of an ISO time or a YYYY-MM-DD day. */
export const short = (time) => shortDate.format(new Date(time.length === 10 ? time + "T12:00:00Z" : time));
/** A long date ("Sunday, 13 December 2026") of a YYYY-MM-DD day. */
export const long = (day) => longDate.format(new Date(day + "T12:00:00Z"));
/** "13 Dec, 16:28", or a dash for no time. */
export const when = (iso) => iso ? `${short(iso)}, ${hm(iso)}` : "—";
/** Hours since midnight in Europe/Berlin, as a fraction. */
export const hoursOf = (iso) =>
{
    const [hours, minutes] = hm(iso).split(":").map(Number);

    return hours + minutes / 60;
};

/** Token counts as "4.8M" or "320k". */
export const millions = (n) => n >= 1e6 ? (n / 1e6).toFixed(n >= 1e8 ? 0 : 1) + "M" : n >= 1e3 ? Math.round(n / 1e3) + "k" : String(n);
/** A share of a subscription's weekly quota: "4.2%", "12%", or "<0.1%" for a sliver. */
export const pct = (n) => n < 0.1 ? "<0.1%" : (n < 10 ? n.toFixed(1) : String(Math.round(n))) + "%";
/** Quota shares ({ subscription: pct }) as fact spans: "4.2% of a Claude Max week". */
export const quotaFacts = (log, quota) => Object.entries(quota ?? {}).sort(([a], [b]) => a.localeCompare(b))
    .map(([id, share]) => `<span><b>${pct(share)}</b> of a ${esc(log.quotaNames.get(id) ?? id)} week</span>`).join("");
/** A duration as "1h 05m" or "12 min". */
export const duration = (ms) =>
{
    const minutes = Math.round(ms / 60_000);

    return minutes >= 60 ? Math.floor(minutes / 60) + "h " + String(minutes % 60).padStart(2, "0") + "m" : minutes + " min";
};

/** The log's stardate for a day: the year, then the day of the year (2026-12-14 → 2026.348). */
export function stardate(day)
{
    const date = new Date(day + "T00:00:00Z");
    const ordinal = Math.floor((date.getTime() - Date.UTC(date.getUTCFullYear(), 0, 1)) / 86_400_000) + 1;

    return date.getUTCFullYear() + "." + String(ordinal).padStart(3, "0");
}

// Links in the export are relative to the log's root; a page one folder down prefixes them.
// A heading's anchor as GitHub writes it, which is what the plans' own #links use.
const slug = (text) => text.toLowerCase().replace(/<[^>]+>/g, "").replace(/[^\p{L}\p{N}\s_-]/gu, "").trim().replace(/\s/g, "-");

function markdown(root, anchors, hashBase = "")
{
    const relative = (href) => href && !/^(?:[a-z][a-z0-9+.-]*:|#|\/)/i.test(href);
    const marked = new Marked({
        gfm: true,
        walkTokens(token)
        {
            // A bare #anchor names a heading or item of the plan the text comes from.
            if (token.type === "link" && hashBase && token.href.startsWith("#")) token.href = hashBase + token.href;
            else if ((token.type === "link" || token.type === "image") && relative(token.href))
            {
                // Images a section or note names next to its plan, as the vault stores them.
                const href = token.href.replace(/^([\w-]+)\.assets\//, "assets/$1/");
                token.href = root + href;
            }
        },
        renderer: {
            html: ({ text }) => esc(text),
            image: ({ href, text }) => `<img src="${esc(href)}" alt="${esc(text)}" loading="lazy">`,
            heading({ tokens, depth, text })
            {
                const html = this.parser.parseInline(tokens);
                if (!anchors) return `<h${depth}>${html}</h${depth}>\n`;
                const base = slug(text);
                let id = base;
                for (let n = 1; anchors.has(id); n++) id = `${base}-${n}`;
                anchors.add(id);

                return `<h${depth} id="${esc(id)}">${html}</h${depth}>\n`;
            },
        },
    });

    return (text) => text ? marked.parse(text) : "";
}

const renderers = new Map();
/** Renders a whole plan body with anchors on its headings, skipping the ids in `taken`. */
export const mdDocument = (text, root, taken) => markdown(root, new Set(taken))(text);

/** Renders markdown from the export for a page `root` away from the log's root; bare #anchors point into `hashBase` when given. */
export const md = (text, root, hashBase = "") =>
{
    const key = root + " " + hashBase;
    if (!renderers.has(key)) renderers.set(key, markdown(root, null, hashBase));

    return renderers.get(key)(text);
};

const chips = {
    done: ["DONE", "done"],
    in_progress: ["IN PROGRESS", "prog"],
    in_review: ["IN REVIEW", "prog"],
    awaiting_operator: ["AWAITING", "op"],
    blocked: ["BLOCKED", "op"],
    deferred: ["SHELVED", "shelved"],
    wont_do: ["WON'T DO", "shelved"],
    duplicate: ["DUPLICATE", "shelved"],
    deleted: ["DELETED", "shelved"],
    todo: ["CHARTED", "todo"],
};

/** The status class (done, prog, op, shelved, todo) behind a status. */
export const tone = (status) => (chips[status] ?? chips.todo)[1];
/** A status chip's label, as plain text. */
export const chipText = (status) => esc((chips[status] ?? chips.todo)[0]);
/** A status chip in the pixel font. */
export const chip = (status) => `<span class="chip c-${tone(status)}">${px((chips[status] ?? chips.todo)[0])}</span>`;
/** A small status square for item lists, filled once done. */
export const square = (status) => `<span class="sq c-${tone(status)}${status === "done" ? " f" : ""}" title="${esc(status.replaceAll("_", " "))}"></span>`;
/** A plan's number in its colour. */
export const tag = (plan) => `<span class="tag" style="--pc:${plan.colour}">${px(plan.label)}</span>`;
/** A PR badge linking to GitHub. */
export const prBadge = (number) => `<a class="pr" href="${repoUrl}/pull/${number}">${px("#" + number)}</a>`;

/** The address of a plan's page, or of one item on it, from a page `root` away from the log's root. */
export const planHref = (root, slug, item) => `${root}plans/${slug}.html${item ? "#" + item : ""}`;
/** The HTML id of an item's details in the work page's plans view. */
export const workId = (item) => "w-" + item.key.replace("#", "--");
/** The HTML id of an item's row on the work page's timeline. */
export const rowId = (item) => "t-" + item.key.replace("#", "--");

// An item another one waited for: "other-item" in the same plan, or "<plan>#<item>".
function dependency(log, item, name)
{
    const key = name.includes("#") ? name : item.plan + "#" + name;

    return log.itemByKey.get(key) ?? null;
}

/**
 * One work item's details: when it was charted, worked and done, its cost, who did it, its PRs,
 * the task as planned, the note on finishing, any question with its answer, what it waited for
 * and its status history. `view` names the page it sits on, for the links across views.
 */
export function details(log, item, root, view)
{
    const plan = log.planBySlug.get(item.plan);
    const usage = item.usage;
    const base = view === "plan" ? "" : planHref(root, plan.slug);
    const text = (markdownText) => md(markdownText, root, base);
    const facts = [
        ["Charted", when(item.charted)],
        item.start && item.end && item.end > item.start ? ["Worked", `${when(item.start)} → ${dayOf(item.start) === dayOf(item.end) ? hm(item.end) : when(item.end)}`] : null,
        item.doneAt ? ["Done", when(item.doneAt)] : null,
        usage?.activeMs ? ["Agent time", duration(usage.activeMs)] : null,
        item.tokenTotal ? ["Tokens", `${millions(item.tokenTotal)} <small>(${millions(usage.tokens.fresh)} fresh, ${millions(usage.tokens.cacheRead)} cache read, ${millions(usage.tokens.output)} out)</small>`] : item.status === "done" ? ["Tokens", "not metered"] : null,
        item.quota ? ["Plan quota", Object.entries(item.quota).sort(([a], [b]) => a.localeCompare(b)).map(([id, share]) => `${pct(share)} of a ${esc(log.quotaNames.get(id) ?? id)} week`).join(", ")] : null,
        usage?.toolCalls ? ["Tool calls", usage.toolCalls] : null,
        usage?.reviewRounds ? ["Review rounds", usage.reviewRounds] : null,
        item.commits.length ? ["Commits", item.commits.map((sha) => `<a href="${repoUrl}/commit/${esc(sha)}"><code>${esc(sha.slice(0, 7))}</code></a>`).join(" ")] : null,
    ].filter(Boolean);

    const section = (label, body) => `<section class="dsec"><h4 class="label">${label}</h4>${body}</section>`;
    const sessions = usage?.sessions.length ? section("Who did it", `<ul class="ses">${usage.sessions.map((session) => `<li><span class="r">${esc(session.role)}${session.relation === "sub-agent" ? " · sub-agent" : ""}</span><span class="m">${esc(session.model ?? "unknown model")}</span>${session.effort ? ` · ${esc(session.effort)}` : ""}${session.profile ? ` · profile ${esc(session.profile)}` : ""}<br>${session.start ? `${when(session.start)}–${session.end ? hm(session.end) : "?"} · ` : ""}${millions(tokenSum(session.tokens))} tokens${session.toolCalls ? ` · ${session.toolCalls} tool calls` : ""}</li>`).join("")}</ul>`) : "";
    const prs = item.prs.length ? section("Pull requests", `<ul class="prl">${item.prs.map((number) =>
    {
        const pr = log.prs.get(number);

        return `<li>${prBadge(number)}<span>${esc(pr?.title ?? "")}</span>${pr ? `<span class="d">${pr.mergedAt ? "merged " + when(pr.mergedAt) : pr.state} · <span class="add">+${pr.additions}</span> <span class="del">−${pr.deletions}</span> in ${pr.changedFiles} files</span>` : ""}</li>`;
    }).join("")}</ul>`) : "";
    const task = item.section ? section("The task, as planned", `<div class="md">${item.section.heading ? `<p class="h">${esc(item.section.heading)}</p>` : ""}${text(item.section.text)}</div>`) : "";
    const note = item.note ? section("Note on finishing", `<div class="md">${text(item.note)}</div>`) : "";
    const questions = item.questions.length ? section("Asked the operator", item.questions.map((question) =>
    {
        const picked = question.answer?.optionIds ?? [];
        const options = question.options.map((option) => `<li${picked.includes(option.id) ? " class=\"on\"" : ""}><b>${esc(option.label)}</b>${option.description ? ` <span>${esc(option.description)}</span>` : ""}</li>`).join("");
        const answer = question.answer ? question.answer.comment ? `<div class="qa">${text(question.answer.comment)}</div>` : "" : "<p class=\"qa\">Not answered yet.</p>";

        return `<div class="q"><div class="qp">${text(question.prompt)}</div>${options ? `<ul>${options}</ul>` : ""}${answer}</div>`;
    }).join("")) : "";
    const waited = item.dependsOn.length ? section("Waited for", `<p class="deps">${item.dependsOn.map((name) =>
    {
        const other = dependency(log, item, name);
        if (!other) return `<span class="ref">${esc(name)}</span>`;
        const otherPlan = log.planBySlug.get(other.plan);

        return `<a class="ref" href="${planHref(root, other.plan, other.id)}">${esc(otherPlan.label + "#" + other.id)}</a>`;
    }).join(" ")}</p>`) : "";
    const history = item.history.length ? section("Status history", `<ul class="hist">${item.history.map((change) => `<li><span class="w">${when(change.at)}</span>${chip(change.to)}</li>`).join("")}</ul>`) : "";

    const links = [];
    if (view === "work")
    {
        links.push(`<a href="#${workId(item)}" data-goto="plans" data-key="${esc(item.key)}">Show in plan ${esc(plan.label)} ›</a>`);
        if (item.start) links.push(`<a href="#${rowId(item)}" data-goto="timeline" data-key="${esc(item.key)}">Show on the timeline ›</a>`);
        links.push(`<a href="${planHref(root, plan.slug, item.id)}">Read the full plan ›</a>`);
    }
    else
    {
        links.push(`<a href="${root}work.html#${item.start ? rowId(item) : workId(item)}">${item.start ? "Show on the timeline" : "Show with every work item"} ›</a>`);
    }

    return `<div class="dhead">${tag(plan)}<span class="id">${esc(item.id)}</span>${chip(item.status)}</div>
<h3 class="dt">${esc(item.title)}</h3>
<dl class="facts">${facts.map(([key, value]) => `<dt>${key}</dt><dd>${value}</dd>`).join("")}</dl>
${sessions}${prs}${task}${note}${questions}${waited}${history}
<p class="links">${links.join("")}</p>`;
}

/** Counts of done, open and shelved items. */
export function counts(items)
{
    const result = { done: 0, open: 0, shelved: 0 };
    for (const item of items)
    {
        if (item.status === "done") result.done++;
        else if (isShelved(item.status)) result.shelved++;
        else if (item.status !== "duplicate" && item.status !== "deleted") result.open++;
    }

    return result;
}

// The bands round every page, drawn like the game's title lines: each key a boxed cap in the pixel
// font, the label after it, groups split by dim dots. A link with a `key` also answers that key.
const cap = (label) => `<span class="cap">${px(label, 2)}</span>`;
const dot = "<span class=\"dot\" aria-hidden=\"true\">·</span>";
// The GitHub mark, read from the game's title line so the two never drift.
const markPath = readFileSync(new URL("../../../src/legend.ts", import.meta.url), "utf8").match(/const markPath = "([^"]+)"/)[1];
const githubMark = `<svg class="gh" viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path fill="currentColor" d="${markPath}"/></svg>`;

/** One entry on a band: a key cap and its label (and `more` of it, dropped on a phone), as a link that the key also follows. */
export function bandLink({ href, key, cap: capLabel, label, more = "", current = false, rel = "", extra = "", title = "" })
{
    return `<a class="bl" href="${esc(href)}" data-hotkey="${esc(key)}"${rel ? ` rel="${rel}"` : ""}${current ? " aria-current=\"page\"" : ""}${title ? ` title="${esc(title)}"` : ""}>${cap(capLabel)}${extra}<span class="lb">${px(label, 2)}</span>${more ? `<span class="lb more">${px(more, 2)}</span>` : ""}</a>`;
}

/** Band entries in a row, split by dim dots. */
export const bandGroup = (links) => links.join(dot);

/** The page frame: head (with the page's markdown `twin`), the top band with the navigation, the CRT glass, the bottom band with Play and the page's own entries (`bottom`), and the sample-data notice on a fixture build. */
export function page({ log, root, title, description, nav, body, twin, bottom = null })
{
    const notice = log.real ? "" : "<p class=\"notice\">Sample data: this build shows a made-up plan. The real log goes public later.</p>";
    const to = (key, href, label, current) => bandLink({ href: root + href, key, cap: key.toUpperCase(), label, current: nav === current });
    const top = `<header class="band top"><nav aria-label="Log" class="grp">${bandGroup([to("h", "index.html", "Home", "home"), to("w", "work.html", "Work", "work"), to("l", "log.html", "Log", "log"), to("p", "index.html#plans", "Plans", "plans")])}</nav>
<p class="grp">${bandLink({ href: repoUrl, key: "g", cap: "G", label: "GitHub", extra: githubMark, title: "Source on GitHub" })}</p></header>`;
    const play = bandLink({ href: root + "../index.html", key: "Enter", cap: "ENTER", label: "Play", more: "Starwake" });
    const right = bottom ?? bandLink({ href: root + "feed.xml", key: "r", cap: "R", label: "Feed", title: "Atom feed, one entry per day" }) + `<span class="sd">${dot}${px("STARDATE " + stardate(log.totals.last), 2)}</span>`;

    return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}">
<meta name="theme-color" content="#07060c">
<link rel="stylesheet" href="${root}log.css">
<link rel="alternate" type="text/markdown" title="This page as markdown" href="${esc(twin)}">
<link rel="alternate" type="application/atom+xml" title="Starwake · Captain's Log" href="${root}feed.xml">
<script>document.documentElement.classList.add("js");</script>
</head>
<body>
${pixelSymbols()}
<a class="skip" href="#main">Skip to content</a>
${top}
${notice}<main id="main">
${body}
</main>
<footer class="foot"><p>Starwake is built by AI agents in a loop: talk it through, write a plan, dispatch its work items, repeat. <a href="${root}index.html#how">How it's made</a>. This log is exported from those plans every night. <a href="${root}feed.xml">Feed</a> · <a href="${repoUrl}">Source on GitHub</a></p></footer>
<footer class="band bottom"><p class="grp">${play}</p><nav class="grp${bottom === null ? "" : " pnav"}" aria-label="${bottom === null ? "More" : "Plans"}">${right}</nav></footer>
<div class="glass" aria-hidden="true"></div>
<script src="${root}log.js"></script>
</body>
</html>
`;
}
