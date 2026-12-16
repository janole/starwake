// Reads the log export (docs/log/data when this machine has one, else the synthetic fixtures) and
// works out what every page shares: each plan's label, colour and status, and each work item's
// charted, worked and done times on the timeline.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

// A plan's colour marks its rows and its card; plans take them in order.
const palette = ["#4ff0ff", "#ffd84a", "#ff7cbc", "#9be86a", "#c8aaff", "#ff9e5a", "#6aa8ff", "#5ee0b8", "#f2c4ff", "#e8e070"];
// The video plan shares the number 001 with the first plan, so it gets a label of its own.
const labels = { "plan-001-gameplay-video-skill": "VID" };

const shelved = new Set(["deferred", "wont_do"]);
const closed = new Set(["done", "deferred", "wont_do", "duplicate", "deleted"]);

/** Whether an item is set aside for now or for good. */
export const isShelved = (status) => shelved.has(status);
/** Whether an item still has work ahead of it. */
export const isOpen = (status) => !closed.has(status);

/** A day's moved items in the log's groups (Shipped, Moved, Charted, Shelved), each with its day entry and last status. */
export function dayGroups(log, day)
{
    const groups = { Shipped: [], Moved: [], Charted: [], Shelved: [] };
    for (const entry of day.items)
    {
        const item = log.itemByKey.get(entry.item);
        if (!item) continue;
        const last = entry.changes.at(-1)?.to;
        const group = last === "done" ? "Shipped" : isShelved(last) ? "Shelved" : entry.changes.every((change) => change.from === null) ? "Charted" : "Moved";
        groups[group].push({ entry, item, last });
    }

    return groups;
}

const readJson = (file) => JSON.parse(readFileSync(file, "utf8"));

/** Every token an item or day used, cache reads included, as one number. */
export const tokenSum = (tokens) => tokens ? tokens.fresh + tokens.cacheRead + tokens.cacheWrite + tokens.output : 0;

// When an item was charted, first worked and finished. A bar runs from the first dispatched
// session's start (else the first move to in progress) to the done time, or to the last session's
// end while the item is still open.
function times(item)
{
    const history = item.history;
    const sessions = item.usage?.sessions ?? [];
    const dispatched = sessions.filter((session) => session.relation === "dispatched");
    const starts = (dispatched.length ? dispatched : sessions).map((session) => session.start).filter(Boolean).sort();

    const charted = history.find((change) => change.from === null)?.at ?? history[0]?.at ?? null;
    const doneAt = item.status === "done" ? history.findLast((change) => change.to === "done")?.at ?? null : null;
    const start = starts[0] ?? history.find((change) => change.to === "in_progress")?.at ?? null;
    const lastEnd = sessions.map((session) => session.end).filter(Boolean).sort().at(-1) ?? null;
    let end = doneAt ?? lastEnd ?? history.at(-1)?.at ?? start;
    if (start && end < start) end = start;

    return { charted, start, end: start ? end : null, doneAt, metered: sessions.length > 0 };
}

function planStatus(items)
{
    const done = items.filter((item) => item.status === "done").length;
    const open = items.filter((item) => isOpen(item.status)).length;
    if (!items.length || !open) return items.length && !done ? "deferred" : "done";
    if (items.some((item) => item.status === "awaiting_operator")) return "awaiting_operator";

    return done || items.some((item) => item.status !== "todo") ? "in_progress" : "todo";
}

function addQuota(map, key, subscription, pct)
{
    const quota = map.get(key) ?? {};
    quota[subscription] = Math.round(((quota[subscription] ?? 0) + pct) * 100) / 100;
    map.set(key, quota);
}

/** Loads the export from `docs/log/data`, or from the fixtures when there is none (or `fixtures` asks for them), and derives the shared model. */
export function loadLog(logRoot, fixtures = false)
{
    const real = !fixtures && existsSync(join(logRoot, "data", "totals.json"));
    const dataRoot = join(logRoot, real ? "data" : join("fixtures", "data"));
    const planFiles = readdirSync(join(dataRoot, "plans")).filter((name) => name.endsWith(".json")).sort();

    const plans = planFiles.map((name, index) =>
    {
        const plan = readJson(join(dataRoot, "plans", name));
        const label = labels[plan.slug] ?? plan.id;
        const items = plan.items.map((item) => ({ ...item, key: plan.slug + "#" + item.id, plan: plan.slug, tokenTotal: tokenSum(item.usage?.tokens), ...times(item) }));

        // Older plans carry their number and the project in the title; the page shows both apart.
        const title = plan.title.replace(/^\d+\s+—\s+/, "").replace(/^Starwake · /, "");

        return { ...plan, title, label, colour: palette[index % palette.length], items, derivedStatus: planStatus(items) };
    });
    const items = plans.flatMap((plan) => plan.items);
    const prs = new Map(readJson(join(dataRoot, "prs.json")).map((pr) => [pr.number, pr]));
    // Fixture builds show the fixture entries, so the gate sees an entry rendered.
    const entriesDir = real ? join(logRoot, "entries") : join(logRoot, "fixtures", "entries");
    const entries = new Map(existsSync(entriesDir) ? readdirSync(entriesDir).filter((name) => /^\d{4}-\d\d-\d\d\.md$/.test(name)).map((name) => [name.slice(0, 10), readFileSync(join(entriesDir, name), "utf8")]) : []);

    // Plan quota: each item's share of a subscription's weekly window, summed over its days.
    const days = readJson(join(dataRoot, "days.json"));
    const quotaNames = new Map();
    const itemQuota = new Map();
    for (const day of days)
    {
        for (const share of day.quota ?? []) quotaNames.set(share.subscription, share.name);
        for (const entry of day.items) for (const [subscription, pct] of Object.entries(entry.quota ?? {})) addQuota(itemQuota, entry.item, subscription, pct);
    }
    for (const item of items) item.quota = itemQuota.get(item.key) ?? null;
    for (const plan of plans)
    {
        const sum = new Map();
        for (const item of plan.items) for (const [subscription, pct] of Object.entries(item.quota ?? {})) addQuota(sum, "plan", subscription, pct);
        plan.quota = sum.get("plan") ?? null;
    }

    return {
        real,
        plans,
        planBySlug: new Map(plans.map((plan) => [plan.slug, plan])),
        items,
        itemByKey: new Map(items.map((item) => [item.key, item])),
        prs,
        days,
        quotaNames,
        totals: readJson(join(dataRoot, "totals.json")),
        entries,
        assets: real ? join(logRoot, "assets") : null,
    };
}
