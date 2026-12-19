// The log's pages: the landing page, the work items on a timeline or plan by plan, the day-by-day
// log, one page per plan and the Atom feed. Each returns finished HTML or XML.
import { dayGroups, isShelved } from "./model.mjs";
import { px } from "./pixel.mjs";
import { bandGroup, bandLink, chip, chipText, counts, dayOf, details, duration, esc, hm, hoursOf, long, md, mdDocument, millions, page, pct, planHref, prBadge, quotaFacts, repoUrl, rowId, short, siteUrl, square, stardate, tag, tone, workId } from "./render.mjs";

const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
const tokensOf = (items) => items.reduce((sum, item) => sum + item.tokenTotal, 0);
const prCount = (items) => new Set(items.flatMap((item) => item.prs)).size;
const totalTokens = (log) => log.totals.tokens.fresh + log.totals.tokens.cacheRead + log.totals.tokens.cacheWrite + log.totals.tokens.output;

function progressBar(n)
{
    const part = (key, cls) => n[key] ? `<span class="${cls}" style="flex:${n[key]}"></span>` : "";

    return `<div class="prog" role="img" aria-label="${n.done} done, ${n.open} open, ${n.shelved} shelved">${part("done", "p-done")}${part("open", "p-open")}${part("shelved", "p-shelved")}</div>`;
}

function planFacts(log, plan)
{
    const n = counts(plan.items);

    return `<p class="cs"><span><b>${n.done}/${plan.items.length}</b> done</span>${n.open ? `<span><b>${n.open}</b> open</span>` : ""}${n.shelved ? `<span><b>${n.shelved}</b> shelved</span>` : ""}<span><b>${prCount(plan.items)}</b> PRs</span><span><b>${millions(tokensOf(plan.items))}</b> tokens</span>${quotaFacts(log, plan.quota)}</p>`;
}

const planDates = (plan) => plan.first ? `${short(plan.first)}${plan.last && plan.last !== plan.first ? " – " + short(plan.last) : ""}` : "";

// ---------------------------------------------------------------------------------------------
// Landing page

/** The landing page: what Starwake and the log are, Play, the running totals, how it is made, a strip of every plan against the days, and every plan. */
export function landingPage(log)
{
    const t = log.totals;
    const days = log.days.map((day) => day.date).sort();
    const strip = log.plans.map((plan) =>
    {
        const cells = days.map((day) =>
        {
            const moved = plan.items.filter((item) => item.history.some((change) => dayOf(change.at) === day));
            const done = moved.filter((item) => item.doneAt && dayOf(item.doneAt) === day).length;

            return `<span class="cell${done ? " on" : moved.length ? " half" : ""}" title="${esc(`${plan.label} · ${short(day)}: ${done} done, ${moved.length} moved`)}"></span>`;
        }).join("");

        return `<a class="srow" href="plans/${plan.slug}.html" style="--pc:${plan.colour}">${tag(plan)}<span class="cells" style="--n:${days.length}">${cells}</span></a>`;
    }).join("");
    const merged = days.map((day) => log.days.find((entry) => entry.date === day)?.prsMerged.length ?? 0);
    const most = Math.max(1, ...merged);
    const prRow = `<div class="srow prs"><span class="slabel">PRs</span><span class="cells" style="--n:${days.length}">${merged.map((n, i) => `<span class="pbar" style="--h:${n / most}" title="${esc(`${short(days[i])}: ${plural(n, "PR")} merged`)}"></span>`).join("")}</span></div>`;
    const dayRow = `<div class="srow axis"><span></span><span class="cells" style="--n:${days.length}">${days.map((day) => `<a href="log.html#${day}">${short(day).split(" ")[0]}</a>`).join("")}</span></div>`;

    const cards = log.plans.map((plan) => `<li><a class="pcard" href="plans/${plan.slug}.html" style="--pc:${plan.colour}">
<span class="cn">${px("PLAN " + plan.label)}${chip(plan.derivedStatus)}<span class="cd">${planDates(plan)}</span></span>
<span class="ct">${esc(plan.title)}</span>
${progressBar(counts(plan.items))}${planFacts(log, plan)}</a></li>`).join("");

    const steps = [
        ["Plan", "The operator talks an idea through with an agent until it is a plan: a markdown document split into small work items, each with its task and acceptance criteria."],
        ["Dispatch", "Each item goes to an agent in a worktree of its own. It builds the change, runs the checks, looks at it in a browser, opens a pull request and merges it once CI is green."],
        ["Ask", "When the look, the controls or the direction would change, the agent stops and asks the operator, usually with options. Question and answer stay on the record."],
        ["Note", "A finished item carries a note on what was done and decided. The operator plays the result, and the feedback becomes the next item or the next plan."],
        ["Meter", "Every session's model, tokens, tool calls and time is recorded against its work item, so each piece of the game has a price."],
    ];
    const body = `<div class="hero">
<p class="kicker">${px("Starwake · Captain's Log", 2, "cyan")}</p>
<h1>The making of Starwake</h1>
<p class="lede">Starwake is an isometric pixel-art space shooter that runs in the browser. <b>AI coding agents wrote all of it</b>, in <a href="https://botbandit.dev">BotBandit</a>, with one person steering: writing the plans, playing the result and answering the agents' questions. This log is the whole record. It has every plan, every work item and every pull request, which model did the work and what it cost, including the work that was shelved.</p>
<p class="ctas"><a class="play big" href="../index.html">${px("▶", 3)}<b>Play Starwake</b></a><a class="btn" href="work.html">See every work item ›</a><a class="btn" href="log.html">Read the log ›</a></p>
<p class="label sofar">So far, ${short(t.first)} to ${short(t.last)}</p>
<ul class="totals">
<li>${px(String(t.days), 4)}<span>days</span></li>
<li>${px(String(t.plans), 4)}<span>plans</span></li>
<li>${px(String(t.items), 4)}<span>work items</span></li>
<li>${px(String(t.prsMerged), 4)}<span>PRs merged</span></li>
<li>${px(String(t.sessions), 4)}<span>agent sessions</span></li>
<li>${px(duration(t.activeMs).replace(/ (\d+)m$/, ""), 4)}<span>agent time</span></li>
<li>${px(millions(totalTokens(log)), 4)}<span>tokens</span></li>
</ul>
</div>
<section class="how" id="how" aria-labelledby="how-h"><h2 id="how-h" class="sh">How it's made</h2>
<ol class="steps">${steps.map(([name, text], i) => `<li>${px(String(i + 1).padStart(2, "0"), 3, "cyan")}<h3>${name}</h3><p>${text}</p></li>`).join("")}</ol>
<p class="aside">Each day of work also gets a short entry in a captain's voice. In it, the operator is “the Admiral” and the agents are “the crew”. Session transcripts are not published.</p></section>
<section class="strip" aria-labelledby="strip-h"><h2 id="strip-h" class="label">Every plan against the days</h2>
<div class="strip-in">${dayRow}${strip}${prRow}</div>
<p class="legend"><span class="cell on"></span> items done that day <span class="cell half"></span> items moved</p></section>
<section aria-labelledby="plans"><h2 id="plans" class="sh">Plans</h2><ul class="pcards">${cards}</ul></section>`;

    return page({ log, root: "", title: "Starwake · Captain's Log", description: "The making of Starwake: every plan, work item and pull request, with the agents, models and tokens behind them.", nav: "home", twin: "index.md", body });
}

// ---------------------------------------------------------------------------------------------
// Work items: timeline and plans

function timeline(log, root)
{
    const days = new Map();
    const day = (key) => days.get(key) ?? days.set(key, { worked: [], charted: [] }).get(key);
    for (const item of log.items)
    {
        if (item.start) day(dayOf(item.start)).worked.push(item);
        else if (item.charted) day(dayOf(item.charted)).charted.push(item);
    }

    const sections = [...days.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([date, group]) =>
    {
        const rows = group.worked.sort((a, b) => a.start.localeCompare(b.start));
        const endHour = (item) => dayOf(item.end) === date ? hoursOf(item.end) : 24;
        let low = Math.floor(Math.min(24, ...rows.map((item) => hoursOf(item.start))));
        let high = Math.ceil(Math.max(0, ...rows.map(endHour)));
        if (!rows.length) [low, high] = [9, 18];
        high = Math.min(24, Math.max(low + 2, high));
        const span = high - low;
        const x = (hours) => ((hours - low) / span * 100).toFixed(2);
        const step = span > 10 ? 3 : span > 5 ? 2 : 1;
        const hours = [];
        for (let h = Math.ceil(low / step) * step; h <= high; h += step) hours.push(h);

        const timed = rows.filter((item) => item.end > item.start);
        const overlaps = (item) => timed.filter((other) => other !== item && item.end > item.start && other.start < item.end && item.start < other.end).length;
        const events = timed.flatMap((item) => [[item.start, 1], [item.end, -1]]).sort((a, b) => a[0].localeCompare(b[0]) || a[1] - b[1]);
        let running = 0;
        let peak = 0;
        for (const [, change] of events) peak = Math.max(peak, running += change);
        const prs = prCount(rows);
        const grid = hours.map((h) => `<span class="hl" style="left:${x(h)}%"></span>`).join("");
        const shelvedCount = group.charted.filter((item) => isShelved(item.status)).length;

        const rowHtml = rows.map((item) =>
        {
            const plan = log.planBySlug.get(item.plan);
            const point = item.end <= item.start;
            const a = x(hoursOf(item.start));
            const b = dayOf(item.end) === date ? x(hoursOf(item.end)) : "100";
            const parallel = overlaps(item);
            const endLabel = point ? "" : "–" + (dayOf(item.end) === date ? hm(item.end) : "+" + Math.round((new Date(dayOf(item.end)) - new Date(date)) / 86_400_000) + "d");

            return `<a class="g row" id="${rowId(item)}" href="${planHref(root, item.plan, item.id)}" data-key="${esc(item.key)}" style="--pc:${plan.colour}">
<span class="tm">${hm(item.start)}${endLabel}</span><span class="tg">${tag(plan)}</span>
<span class="tt"><span class="tx">${esc(item.title)}</span>${parallel ? `<span class="par" title="worked alongside ${plural(parallel, "other item")}">∥${parallel}</span>` : ""}<span class="chev" aria-hidden="true">›</span></span>
<span class="track" aria-hidden="true">${grid}<span class="bar${point ? " pt" : ""}${item.metered ? "" : " shadow"}" style="left:${a}%;width:${point ? 0 : (b - a).toFixed(2)}%"></span></span></a>`;
        }).join("\n");

        const charted = group.charted.length ? `<details class="extra fold-d"><summary>+ ${plural(group.charted.length, "item")} charted this day, not yet worked${shelvedCount ? ` (${shelvedCount} shelved)` : ""}<span class="chev" aria-hidden="true">›</span></summary><div class="fold"><div class="fold-in"><ul>${group.charted.map((item) => `<li><a href="${planHref(root, item.plan, item.id)}" data-key="${esc(item.key)}">${square(item.status)}${tag(log.planBySlug.get(item.plan))}<span class="t">${esc(item.title)}</span></a></li>`).join("")}</ul></div></div></details>` : "";

        return `<section class="day" data-day="${date}" aria-labelledby="d-${date}">
<h2 class="dayhead" id="d-${date}">${px(stardate(date), 2, "cyan")}<span class="dd">${long(date)}</span>
<span class="df">${rows.length ? `<b>${rows.length}</b> worked · ` : ""}${prs ? `<b>${prs}</b> PRs` : rows.length ? "no PRs" : ""}${rows.length ? ` · <b>${millions(tokensOf(rows))}</b> tokens` : ""}${peak > 1 ? ` · up to <b>${peak}</b> at once` : ""}</span></h2>
${rows.length ? `<div class="g axis" aria-hidden="true"><span></span><span></span><span></span><span class="track">${hours.map((h) => `<span class="tick" style="left:${x(h)}%">${String(h).padStart(2, "0")}:00</span>`).join("")}</span></div>` : ""}
${rowHtml}
${charted}
</section>`;
    });

    return `<div id="timeline" class="view" data-view="timeline">${sections.join("\n")}
<p class="legend">Times in Europe/Berlin. A bar runs from the first dispatched session to the done time; dashed bars are status times where no session was metered, and a diamond is an item closed in one step. <span class="par">∥n</span> means worked alongside n others. Without JavaScript, a row opens the item on its plan's page.</p></div>`;
}

// A plan's work items as an accordion: one row per item that unfolds its details in place. The
// work page's Plans view ids them by key (#w-…); a plan's own page by the item id, so links to
// plans/<slug>.html#<item> land on the row.
function accordion(log, plan, root, view)
{
    return `<ul class="acc">${plan.items.map((item) => `<li data-s="${tone(item.status)}" data-status="${item.status}"><details class="fold-d" id="${view === "plan" ? esc(item.id) : workId(item)}" data-key="${esc(item.key)}"><summary>${square(item.status)}<span class="it">${esc(item.title)}</span><span class="im">${item.prs.length ? px("#" + item.prs[0]) : ""}${item.doneAt ? short(item.doneAt) : ""}</span><span class="chev" aria-hidden="true">›</span></summary><div class="fold"><div class="fold-in inner">${details(log, item, root, view)}</div></div></details></li>`).join("")}</ul>`;
}

function planCards(log, root)
{
    return `<div id="plans" class="view" data-view="plans"><div class="cards">${log.plans.map((plan) => `<article class="card" style="--pc:${plan.colour}" id="p-${plan.slug}" aria-labelledby="h-${plan.slug}">
<div class="ch"><p class="cn">${px("PLAN " + plan.label)}${chip(plan.derivedStatus)}<span class="cd">${planDates(plan)}</span></p>
<h3 id="h-${plan.slug}"><a href="${planHref(root, plan.slug)}">${esc(plan.title)}</a></h3>
<p class="cb">${esc((plan.brief ?? "").replace(/`|\*\*|\[|\]\([^)]*\)/g, ""))}</p>
${progressBar(counts(plan.items))}${planFacts(log, plan)}</div>
${accordion(log, plan, root, "work")}
</article>`).join("\n")}</div></div>`;
}

/** The work items on a timeline (a Gantt per day) and plan by plan, toggled, with the same details in both. */
export function workPage(log)
{
    const t = log.totals;
    const body = `<div class="head">
${px(`${t.items} WORK ITEMS · ${t.plans} PLANS`, 2, "cyan")}
<h1>Every work item, as it was done</h1>
<p class="lede">These are the <b>${t.items}</b> work items of <b>${t.plans}</b> plans: <b>${t.prsMerged}</b> pull requests, <b>${millions(totalTokens(log))}</b> tokens and <b>${duration(t.activeMs)}</b> of agent time. See them in the order they were done, or plan by plan.</p>
</div>
<div class="bar-row" id="controls" hidden>
<span class="seg" role="group" aria-label="View"><button type="button" data-view-btn="timeline" aria-pressed="true">Timeline</button><button type="button" data-view-btn="plans" aria-pressed="false">Plans</button></span>
<span class="seg small" role="group" aria-label="Order" data-for="timeline"><button type="button" data-order="asc" aria-pressed="true">Oldest first</button><button type="button" data-order="desc" aria-pressed="false">Newest first</button></span>
<span class="seg small" role="group" aria-label="Filter" data-for="plans" hidden><button type="button" data-filter="all" aria-pressed="true">All</button><button type="button" data-filter="open" aria-pressed="false">Open</button><button type="button" data-filter="done" aria-pressed="false">Done</button><button type="button" data-filter="shelved" aria-pressed="false">Shelved</button></span>
</div>
<div class="layout">
<div class="main">${timeline(log, "")}${planCards(log, "")}</div>
<aside class="drawer" id="drawer" aria-label="Work item" aria-live="polite" hidden><p class="label">Work item</p><p class="empty">Pick any row to see the item as it was planned and done: the task, who did it with which model, its PRs, tokens and time, the note on finishing, and any question put to the operator.</p></aside>
</div>`;

    return page({ log, root: "", title: "Every work item · Starwake Captain's Log", description: "Every Starwake work item on a timeline or plan by plan, with its sessions, models, tokens, PRs and notes.", nav: "work", twin: "work.md", body });
}

// ---------------------------------------------------------------------------------------------
// The day-by-day log

function dayFacts(log, day, root)
{
    return Object.entries(dayGroups(log, day)).filter(([, list]) => list.length).map(([name, list]) => `<h3 class="label">${name} · ${list.length}</h3><ul class="moves">${list.map(({ entry, item, last }) =>
    {
        const plan = log.planBySlug.get(item.plan);
        const tokens = entry.tokens.fresh + entry.tokens.cacheRead + entry.tokens.cacheWrite + entry.tokens.output;

        return `<li>${chip(last)}${tag(plan)}<a href="${planHref(root, item.plan, item.id)}">${esc(item.title)}</a>${entry.prs.map(prBadge).join("")}${tokens ? `<span class="tk">${millions(tokens)} tokens</span>` : ""}</li>`;
    }).join("")}</ul>`).join("");
}

function dayEntry(log, day, root)
{
    const usage = day.usage;
    const entry = log.entries.get(day.date);
    const tokens = usage.tokens.fresh + usage.tokens.cacheRead + usage.tokens.cacheWrite + usage.tokens.output;
    // A window that reset between snapshots only shows what was used since, so its share is a floor.
    const quota = (day.quota ?? []).map((share) => `<span title="${esc(`The ${share.name} week stood at ${share.weekPct}% at the snapshot`)}"><b>${share.floor ? "≥" : ""}${pct(share.pct)}</b> of the ${esc(share.name)} week</span>`).join("");

    return `<article class="entry" id="${day.date}" aria-labelledby="e-${day.date}">
<header><p>${px(day.stardate, 2, "cyan")}</p><h2 id="e-${day.date}"><a href="#${day.date}">${long(day.date)}</a></h2></header>
${entry ? `<div class="prose">${md(entry, root)}</div>` : ""}
<p class="cs"><span><b>${day.items.length}</b> items moved</span><span><b>${day.prsMerged.length}</b> PRs merged</span><span><b>${millions(tokens)}</b> tokens</span><span><b>${duration(usage.activeMs)}</b> agent time</span><span><b>${usage.sessions}</b> sessions</span>${quota}${usage.models.length ? `<span>${usage.models.map((model) => `<code>${esc(model)}</code>`).join(" ")}</span>` : ""}</p>
${dayFacts(log, day, root)}
</article>`;
}

/** The log: one entry per day of work, newest first, with the captain's words when written and the day's facts. */
export function logPage(log)
{
    const days = [...log.days].sort((a, b) => b.date.localeCompare(a.date));
    const body = `<div class="head">${px(`${days.length} DAYS`, 2, "cyan")}<h1>The log, day by day</h1><p class="lede">One entry per day of work, newest first: what shipped, what moved, what was charted or shelved, and what it cost. ${log.totals.quotaSince ? `Plan quota is snapshotted every night from ${long(log.totals.quotaSince)}: a day shows its share of each subscription's weekly window once the next snapshot is in, and days before that show tokens only.` : "Plan quota isn't snapshotted yet, so every day shows tokens only."}</p></div>
<div class="log">${days.map((day) => dayEntry(log, day, "")).join("\n")}</div>`;

    return page({ log, root: "", title: "The log · Starwake Captain's Log", description: "The Starwake captain's log, one entry per day of work.", nav: "log", twin: "log.md", body });
}

// ---------------------------------------------------------------------------------------------
// One plan

// The previous and the next plan, on the bottom band; the arrow keys follow them.
function planNav(log, plan)
{
    const index = log.plans.indexOf(plan);
    const link = (other, rel) => other
        ? bandLink({ href: `${other.slug}.html`, key: rel === "prev" ? "ArrowLeft" : "ArrowRight", cap: rel === "prev" ? "←" : "→", label: "Plan " + other.label, rel, title: other.title })
        : "";

    return bandGroup([link(log.plans[index - 1], "prev"), link(log.plans[index + 1], "next")].filter(Boolean));
}

/** A plan's own page: its brief, its work items as an accordion and the full plan as written, with the previous and next plan on the bottom band. */
export function planPage(log, plan)
{
    const root = "../";
    const body = `<div class="head dossier-head" style="--pc:${plan.colour}">
<p class="cn">${px("PLAN " + plan.label, 3)}${chip(plan.derivedStatus)}<span class="cd">${planDates(plan)}</span></p>
<h1>${esc(plan.title)}</h1>
${progressBar(counts(plan.items))}${planFacts(log, plan)}
</div>
<section class="pitems" style="--pc:${plan.colour}" aria-labelledby="items-h"><h2 id="items-h" class="label">Work items</h2>${accordion(log, plan, root, "plan")}</section>
<article class="prose plan-body" aria-label="The plan as written">${mdDocument(plan.body, root, ["main", "items-h", ...plan.items.map((item) => item.id)])}</article>`;

    return page({ log, root, title: `Plan ${plan.label}: ${plan.title} · Starwake Captain's Log`, description: (plan.brief ?? plan.title).slice(0, 200), nav: "plans", twin: `${plan.slug}.md`, body, bottom: planNav(log, plan) });
}

// ---------------------------------------------------------------------------------------------
// Feed

// A feed reader shows no stylesheet and the pixel font would cost an inline SVG per chip, so the
// feed lists the day's items as plain text: status, plan number, title, PRs and tokens.
function feedFacts(log, day)
{
    return Object.entries(dayGroups(log, day)).filter(([, list]) => list.length).map(([name, list]) => `<h3>${name} · ${list.length}</h3><ul>${list.map(({ entry, item, last }) =>
    {
        const plan = log.planBySlug.get(item.plan);
        const tokens = entry.tokens.fresh + entry.tokens.cacheRead + entry.tokens.cacheWrite + entry.tokens.output;
        const prs = entry.prs.map((number) => `<a href="${repoUrl}/pull/${number}">#${number}</a>`).join(" ");

        return `<li><b>${chipText(last)}</b> · ${esc(plan.label)} · <a href="${planHref(siteUrl, item.plan, item.id)}">${esc(item.title)}</a>${prs ? " · " + prs : ""}${tokens ? ` · ${millions(tokens)} tokens` : ""}</li>`;
    }).join("")}</ul>`).join("");
}

/** An Atom feed with one entry per day of work. */
export function feed(log)
{
    const days = [...log.days].sort((a, b) => b.date.localeCompare(a.date));
    const updatedAt = (day) => day.items.flatMap((entry) => entry.changes.map((change) => change.at)).sort().at(-1) ?? day.date + "T23:59:59Z";
    const xml = (text) => esc(text).replaceAll("'", "&apos;");
    const entries = days.map((day) =>
    {
        const html = (log.entries.has(day.date) ? md(log.entries.get(day.date), siteUrl) : "") + feedFacts(log, day);

        return `<entry>
<title>Stardate ${day.stardate} · ${xml(long(day.date))}</title>
<id>${siteUrl}log.html#${day.date}</id>
<link href="${siteUrl}log.html#${day.date}"/>
<updated>${updatedAt(day)}</updated>
<summary>${xml(`${plural(day.items.length, "work item")} moved, ${plural(day.prsMerged.length, "PR")} merged.`)}</summary>
<content type="html">${xml(html)}</content>
</entry>`;
    });

    return `<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
<title>Starwake · Captain's Log</title>
<subtitle>The making of Starwake, one day of work at a time.</subtitle>
<id>${siteUrl}</id>
<link href="${siteUrl}"/>
<link rel="self" href="${siteUrl}feed.xml"/>
<author><name>Starwake</name></author>
<updated>${days.length ? updatedAt(days[0]) : "2026-12-03T00:00:00Z"}</updated>
${entries.join("\n")}
</feed>
`;
}
