// The log for agents: a markdown twin of every page (from the same export as the HTML), the
// site's llms.txt that explains how Starwake is built and links every twin, and llms-full.txt
// with all of it in one file. Twins link each other relatively; llms.txt and llms-full.txt link
// absolutely, since an agent may fetch them on their own.
import { dayGroups, tokenSum } from "./model.mjs";
import { counts, dayOf, duration, hm, long, millions, pct, repoUrl, siteUrl } from "./render.mjs";

/** Where the game lives; the log sits in its log/ folder. */
export const gameUrl = new URL("..", siteUrl).href;

const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
const at = (iso) => iso ? `${dayOf(iso)} ${hm(iso)}` : "—";
const status = (value) => value ? value.replaceAll("_", " ") : "—";
const planFile = (plan) => `plans/${plan.slug}.md`;
const totalTokens = (log) => tokenSum(log.totals.tokens);

// Relative links in the export point at the HTML pages from the log's root. Here they point at
// the twins, from a page `root` away (or absolutely), and a bare #anchor into `hashBase`.
function links(text, root, hashBase = "")
{
    return (text ?? "").replace(/(!?\[[^\]]*\]\()([^)\s]+)/g, (all, open, href) =>
    {
        if (/^(?:[a-z][a-z0-9+.-]*:|\/)/i.test(href)) return all;
        if (href.startsWith("#")) return open + hashBase + href;
        if (href.startsWith("../")) return open + (root === siteUrl ? gameUrl + href.slice(3) : root + href);
        const twin = href.replace(/^([\w-]+)\.assets\//, "assets/$1/").replace(/^((?:plans\/)?[\w-]+)\.html(?=#|$)/, "$1.md");

        return open + root + twin;
    });
}

// Moves every heading outside code fences `by` levels down, so a part nests under its page.
function nest(text, by)
{
    let fence = null;

    return (text ?? "").split("\n").map((line) =>
    {
        const marker = /^\s{0,3}(`{3,}|~{3,})/.exec(line)?.[1];
        if (marker && (!fence || marker.startsWith(fence))) fence = fence ? null : marker.slice(0, 3);
        if (fence || marker) return line;

        return line.replace(/^(#{1,6})(?=\s)/, (hashes) => "#".repeat(Math.min(6, hashes.length + by)));
    }).join("\n");
}

const tokenParts = (tokens) => `${millions(tokens.fresh)} fresh, ${millions(tokens.cacheRead)} cache read, ${millions(tokens.cacheWrite)} cache write, ${millions(tokens.output)} out`;
const quotaText = (log, quota) => Object.entries(quota ?? {}).sort(([a], [b]) => a.localeCompare(b)).map(([id, share]) => `${pct(share)} of a ${log.quotaNames.get(id) ?? id} week`).join(", ");

function modelsUsed(log)
{
    const used = new Map();
    for (const item of log.items) for (const session of item.usage?.sessions ?? []) used.set(session.model ?? "unknown", (used.get(session.model ?? "unknown") ?? 0) + 1);

    return [...used].sort((a, b) => b[1] - a[1]).map(([model, n]) => `${model} (${plural(n, "session")})`).join(", ");
}

/** How Starwake is built and how to read the log, for llms.txt and the log's own index.md. */
export function about(log)
{
    const t = log.totals;

    return `## How Starwake is built

Starwake is a browser game, an isometric pixel-art space shooter, written by AI coding agents in [BotBandit](https://botbandit.dev), a software factory, as a demo of that way of working. One person, the operator, steers it: writes the plans with an agent, plays the result and answers the agents' questions. The loop:

1. **Talk it through, then write a plan.** The operator and an agent turn an idea into a plan: a markdown document that says what a feature should do and look like, split into small **work items**. Each item has a stable id (\`boss-whale\`), a short title, a section of the plan with its task and acceptance criteria, a status and optional dependencies on other items. Plans are numbered (plan 011 is the bosses).
2. **Dispatch each item to an agent.** An item goes to an agent session in a git worktree of its own, with a launch template as its brief. The agent reads the plan and the repository's \`AGENTS.md\`, builds the change, runs the quality gate (\`pnpm run ok\`: build, typecheck, lint, Node tests), looks at the result in a real browser, opens a pull request, waits for CI (the same gate, plus headless browser runs that boot the game, fly the ship and fight) and squash-merges it. Some items get a review by a second agent on another model first. Independent items run in parallel.
3. **Ask when the decision is the operator's.** When the direction, the look or the controls would change, the agent stops and puts a question to the operator, usually with options. The question, the options and the answer are part of the record. Visual work often starts with an HTML mockup the operator picks from.
4. **Finish with a note.** Every finished item carries a note: the squash commit, the check results, and the routine calls the agent made on its own. The operator plays the result, and feedback becomes the next item or the next plan.
5. **Meter everything.** Every session's model, effort, tokens, tool calls and active time is recorded and attributed to its work item, up to the merge of the item's pull request.

The **captain's log** publishes this process as it happened: every plan as written, every work item with its task, status history, pull requests, the sessions that did it and their cost, the finishing note, and every question with its answer. It is exported from the plans and usage records on the operator's machine, checked for private data, and published through a pull request; GitHub Pages rebuilds it with the game on every merge. Each day of work also gets a short entry in a captain's voice, in which the operator is "the Admiral" and the agents are "the crew". Session transcripts are not published.

**Statuses:** \`todo\` (shown as *charted*: planned, not started), \`in_progress\`, \`in_review\`, \`awaiting_operator\` (waits for an answer), \`blocked\`, \`done\`, \`deferred\` and \`wont_do\` (*shelved*), \`duplicate\` (replaced by another item). A plan is done once nothing is left open, so a done plan can have shelved items: "done · 4/7 done · 3 shelved". Times are Europe/Berlin. Tokens count fresh input, cache reads, cache writes and output together; most of them are cache reads.

**The game itself:** strict TypeScript and Three.js (no game engine), built with Vite into one self-contained \`index.html\` that also runs from a double-clicked file with networking off. It renders at 640 texels wide, scaled up by whole pixels, and all art is made in code. The repository explains itself in [README.md](${repoUrl}/blob/main/README.md), [AGENTS.md](${repoUrl}/blob/main/AGENTS.md) (the rules every agent follows), [CONTRIBUTING.md](${repoUrl}/blob/main/CONTRIBUTING.md) (scripts, checks, the PR flow) and [docs/ARCHITECTURE.md](${repoUrl}/blob/main/docs/ARCHITECTURE.md) (one line per module).

**So far** (${t.first} to ${t.last}): ${t.plans} plans, ${t.items} work items (${t.itemsByStatus.done ?? 0} done), ${t.prsMerged} pull requests merged, ${millions(totalTokens(log))} tokens (${tokenParts(t.tokens)}) and ${duration(t.activeMs)} of agent time over ${plural(t.days, "day")} and ${plural(t.sessions, "metered session")}. Models: ${modelsUsed(log) || "none metered"}.${log.real ? "" : "\n\n**Sample data:** this build shows a made-up plan, not the real log."}`;
}

// A plan's status and item counts, as "done · 4/7 done · 3 shelved".
function planCounts(plan)
{
    const n = counts(plan.items);

    return [status(plan.derivedStatus), `${n.done}/${plan.items.length} done`, n.open ? `${n.open} open` : "", n.shelved ? `${n.shelved} shelved` : ""].filter(Boolean).join(" · ");
}

const planLine = (plan, root) => `- [Plan ${plan.label}: ${plan.title}](${root}${planFile(plan)}): ${planCounts(plan)}${plan.first ? ` · ${plan.first}${plan.last && plan.last !== plan.first ? " to " + plan.last : ""}` : ""}.`;

// When the record was last touched: its last event, not the export time, so reruns stay identical.
const asOf = (log) => log.asOf ? `As of ${at(log.asOf)} (Europe/Berlin), the last event in the record.` : "";

/** The log's landing page as markdown: how the game is built, the other pages and every plan. */
export function indexMd(log)
{
    return `# Starwake · Captain's Log

The making of Starwake, item by item: every plan, work item and pull request behind the game, with who did each piece of work, with which model, and what it cost. [Play Starwake](${gameUrl}). ${asOf(log)}

${about(log)}

## Pages

- [Every work item](work.md): all ${log.totals.items} work items, plan by plan, with status and pull requests.
- [The log, day by day](log.md): the captain's entries and each day's facts, newest first.
- [llms-full.txt](../llms-full.txt): this page, the work items, the log and every plan in one file.

## Plans

${log.plans.map((plan) => planLine(plan, "")).join("\n")}
`;
}

/** Every work item as markdown, grouped by plan, with status, pull requests and links. */
export function workMd(log, root = "")
{
    const plans = log.plans.map((plan) => `## Plan ${plan.label}: ${plan.title}

${planCounts(plan)} · [read the plan](${root}${planFile(plan)})

${plan.items.map((item) => `- \`${item.status}\` [${item.id}](${root}${planFile(plan)}#${item.id}): ${item.title}${item.prs.length ? ` · ${item.prs.map((number) => `[#${number}](${repoUrl}/pull/${number})`).join(" ")}` : ""}${item.doneAt ? ` · done ${dayOf(item.doneAt)}` : ""}${item.tokenTotal ? ` · ${millions(item.tokenTotal)} tokens` : ""}`).join("\n")}`);

    return `# Every work item

${log.totals.items} work items in ${log.totals.plans} plans, in manifest order. Each links to its full record on its plan's page.

${plans.join("\n\n")}
`;
}

function dayMd(log, day, root)
{
    const usage = day.usage;
    const entry = log.entries.get(day.date);
    const quota = (day.quota ?? []).map((share) => `${share.floor ? "≥" : ""}${pct(share.pct)} of the ${share.name} week`);
    const facts = [plural(day.items.length, "item") + " moved", plural(day.prsMerged.length, "PR") + " merged", millions(tokenSum(usage.tokens)) + " tokens", duration(usage.activeMs) + " agent time", plural(usage.sessions, "session"), ...quota, usage.models.length ? "models: " + usage.models.join(", ") : ""].filter(Boolean);
    const groups = Object.entries(dayGroups(log, day)).filter(([, list]) => list.length).map(([name, list]) => `**${name} (${list.length})**

${list.map(({ entry: moved, item, last }) =>
    {
        const plan = log.planBySlug.get(item.plan);
        const tokens = tokenSum(moved.tokens);

        return `- \`${last}\` [${plan.label}#${item.id}](${root}${planFile(plan)}#${item.id}): ${item.title}${moved.prs.length ? " · " + moved.prs.map((number) => `PR #${number}`).join(", ") : ""}${tokens ? ` · ${millions(tokens)} tokens` : ""}`;
    }).join("\n")}`);

    return `## ${long(day.date)} · stardate ${day.stardate}

${entry ? links(entry.trim(), root) + "\n\n" : ""}${facts.join(" · ")}

${groups.join("\n\n")}`;
}

/** The log as markdown: one entry per day of work, newest first, with the captain's words and the day's facts. */
export function logMd(log, root = "")
{
    const days = [...log.days].sort((a, b) => b.date.localeCompare(a.date));

    return `# The log, day by day

One entry per day of work, newest first: the captain's entry where one is written, then what shipped, moved, was charted or shelved, and what it cost.

${days.map((day) => dayMd(log, day, root)).join("\n\n")}
`;
}

function itemMd(log, plan, item, root, hashBase)
{
    const usage = item.usage;
    const text = (markdown) => links(markdown, root, hashBase);
    const dependency = (name) =>
    {
        const key = name.includes("#") ? name : plan.slug + "#" + name;
        const other = log.itemByKey.get(key);
        if (!other) return `\`${name}\``;
        const otherPlan = log.planBySlug.get(other.plan);

        return `[${otherPlan.label}#${other.id}](${otherPlan === plan ? hashBase : root + planFile(otherPlan)}#${other.id})`;
    };
    const facts = [
        ["Status", `\`${item.status}\``],
        ["Charted", at(item.charted)],
        item.start && item.end && item.end > item.start ? ["Worked", `${at(item.start)} → ${at(item.end)}`] : null,
        item.doneAt ? ["Done", at(item.doneAt)] : null,
        item.prs.length ? ["Pull requests", item.prs.map((number) =>
        {
            const pr = log.prs.get(number);

            return `[#${number}](${repoUrl}/pull/${number})${pr ? ` "${pr.title}" (${pr.mergedAt ? "merged " + at(pr.mergedAt) : pr.state}, +${pr.additions} −${pr.deletions} in ${pr.changedFiles} files)` : ""}`;
        }).join("; ")] : null,
        item.commits.length ? ["Commits", item.commits.map((sha) => `[${sha.slice(0, 7)}](${repoUrl}/commit/${sha})`).join(", ")] : null,
        item.dependsOn.length ? ["Waited for", item.dependsOn.map(dependency).join(", ")] : null,
        item.tokenTotal ? ["Tokens", `${millions(item.tokenTotal)} (${tokenParts(usage.tokens)})`] : item.status === "done" ? ["Tokens", "not metered"] : null,
        usage?.activeMs ? ["Agent time", duration(usage.activeMs)] : null,
        usage?.toolCalls ? ["Tool calls", usage.toolCalls] : null,
        usage?.reviewRounds ? ["Review rounds", usage.reviewRounds] : null,
        item.quota ? ["Plan quota", quotaText(log, item.quota)] : null,
        item.section ? ["Task", item.section.heading ? `the section "${item.section.heading}" of the plan above` : "below"] : null,
    ].filter(Boolean);

    const sessions = usage?.sessions.length ? `\n\n**Who did it**\n\n${usage.sessions.map((session) => `- ${session.role}${session.relation === "sub-agent" ? " (sub-agent)" : ""}: ${session.model ?? "unknown model"}${session.effort ? `, effort ${session.effort}` : ""}${session.profile ? `, profile ${session.profile}` : ""}${session.start ? ` · ${at(session.start)} → ${session.end ? hm(session.end) : "?"}` : ""} · ${millions(tokenSum(session.tokens))} tokens${session.toolCalls ? ` · ${session.toolCalls} tool calls` : ""}`).join("\n")}` : "";
    const task = item.section && !item.section.heading && item.section.text ? `\n\n#### The task, as planned\n\n${nest(text(item.section.text), 4)}` : "";
    const note = item.note ? `\n\n#### Note on finishing\n\n${text(item.note)}` : "";
    const questions = item.questions.map((question) =>
    {
        const picked = question.answer?.optionIds ?? [];
        const options = question.options.map((option) => `- ${picked.includes(option.id) ? "**Picked:** " : ""}${option.label}${option.description ? `: ${option.description}` : ""}`).join("\n");
        const answer = question.answer ? `Answered ${at(question.answer.answeredAt)}${question.answer.comment ? `: ${text(question.answer.comment)}` : "."}` : "Not answered yet.";

        return `\n\n#### Asked the operator (${at(question.askedAt)})\n\n${text(question.prompt)}${options ? "\n\n" + options : ""}\n\n${answer}`;
    }).join("");
    const history = item.history.length ? `\n\n**Status history:** ${item.history.map((change) => `${change.to} ${at(change.at)}`).join(" → ")}` : "";

    // The anchor keeps plans/<slug>.md#<item> links landing on the item where markdown renders HTML.
    return `<a id="${item.id}"></a>

### ${item.id}: ${item.title}

${facts.map(([key, value]) => `- **${key}:** ${value}`).join("\n")}${sessions}${task}${note}${questions}${history}`;
}

/** A plan's page as markdown: its facts, the plan as written, then every work item in full. */
export function planMd(log, plan, root = "../", self = "")
{
    const facts = [planCounts(plan), plural(new Set(plan.items.flatMap((item) => item.prs)).size, "PR"), millions(plan.items.reduce((sum, item) => sum + item.tokenTotal, 0)) + " tokens", plan.quota ? quotaText(log, plan.quota) : "", plan.first ? `${plan.first}${plan.last && plan.last !== plan.first ? " to " + plan.last : ""}` : ""].filter(Boolean);
    const index = log.plans.indexOf(plan);
    const neighbour = (other, label) => other ? `${label}: [Plan ${other.label}: ${other.title}](${root === siteUrl ? siteUrl + planFile(other) : other.slug + ".md"})` : "";
    const nav = [neighbour(log.plans[index - 1], "Previous"), neighbour(log.plans[index + 1], "Next")].filter(Boolean).join(" · ");

    return `# Plan ${plan.label}: ${plan.title}

${facts.join(" · ")}

Below: the plan as written, then each of its ${plural(plan.items.length, "work item")} with its record.${nav ? " " + nav : ""}

## The plan as written

${nest(links(plan.body, root, self), 1).trim()}

## Work items

${plan.items.map((item) => itemMd(log, plan, item, root, self)).join("\n\n")}
`;
}

const kb = (text) => Math.round(Buffer.byteLength(text) / 1000);
// About four bytes a token for English prose and markdown, rounded to tens of thousands.
const tokensOf = (text) => Math.max(10, Math.round(Buffer.byteLength(text) / 4 / 10000) * 10);

/** The site's llms.txt: what Starwake is, how it is built, and a link to every markdown file; `full` is llms-full.txt, for its size. */
export function llmsTxt(log, full)
{
    const size = `about ${kb(full)} KB, roughly ${tokensOf(full)}k tokens`;

    return `# Starwake

> An isometric pixel-art space shooter for the browser, built entirely by AI coding agents in BotBandit as a demo, from plans an operator writes. This file explains how it is built and links the whole record of the work, as markdown: every plan, every work item, every pull request, who did it with which model, and what it cost.

Play it at ${gameUrl}. The source is ${repoUrl}. ${asOf(log)}

Everything below is also in one file, [llms-full.txt](${gameUrl}llms-full.txt) (${size}). For most questions, one plan's file below is enough and much smaller.

${about(log)}

## The captain's log

- [Overview](${siteUrl}index.md): how the log is built and every plan with its progress.
- [Every work item](${siteUrl}work.md): all ${log.totals.items} work items, plan by plan, with status, pull requests and tokens.
- [The log, day by day](${siteUrl}log.md): the captain's entry and the facts of every day of work.

## Plans

Each plan's file has the plan as written, then every work item with its status, dates, pull requests, sessions (model, effort), tokens, finishing note and any question with its answer.

${log.plans.map((plan) => planLine(plan, siteUrl)).join("\n")}

## Optional

- [llms-full.txt](${gameUrl}llms-full.txt): this file, the work items, the log and every plan in one file (${size}).
- [Atom feed](${siteUrl}feed.xml): one entry per day of work.
`;
}

/** llms-full.txt: llms.txt's overview, then the work items, the log and every plan, in that order, with absolute links. */
export function llmsFull(log)
{
    const part = (url, markdown) => `<!-- ${url} -->\n${nest(markdown.trim(), 1)}`;
    const parts = [
        part(`${siteUrl}work.md`, workMd(log, siteUrl)),
        part(`${siteUrl}log.md`, logMd(log, siteUrl)),
        ...log.plans.map((plan) => part(siteUrl + planFile(plan), planMd(log, plan, siteUrl, siteUrl + planFile(plan)))),
    ];

    return `# Starwake: the whole record

An isometric pixel-art space shooter built by AI coding agents in BotBandit. This file holds everything the captain's log publishes, as markdown, in a fixed order: how it is built, every work item, the log day by day, and every plan in full with its work items. Play it at ${gameUrl}; the source is ${repoUrl}; the index is ${gameUrl}llms.txt.

${about(log)}

${parts.join("\n\n")}
`;
}
