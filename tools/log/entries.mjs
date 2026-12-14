// The captain's entries: one short paragraph per day of work in docs/log/entries/<date>.md,
// written by an agent in the captain's voice above the day's facts. This module gives the writer
// a day's fact sheet from the export and holds every entry to the same shape: it opens with the
// day's stardate, stays 80–150 words of plain prose, links only plans and items that exist, and
// leaks nothing private. The facts on the page come from the data, never from the prose.
import { findLeaks } from "./privacy.mjs";
import { tokenSum } from "./site/model.mjs";
import { duration, hm, millions } from "./site/render.mjs";

/** The fewest and most words an entry may have. */
export const wordRange = [80, 150];

/** The words an entry must open with, in italics, for a day of work. */
export const opening = (day) => `*Captain's log, stardate ${day.stardate}.*`;

const clip = (text, length) =>
{
    const flat = String(text ?? "").replace(/\s+/g, " ").trim();

    return flat.length > length ? flat.slice(0, length - 1).trimEnd() + "…" : flat;
};

const itemLink = (item) => `plans/${item.plan}.html#${item.id}`;

/** The fact sheet for one day: what the writer may draw on, as markdown. */
export function dayBrief(log, date)
{
    const day = log.days.find((candidate) => candidate.date === date);
    if (!day) throw new Error(`${date} is not a day of work in the export`);

    const days = [...log.days].map((candidate) => candidate.date).sort();
    const before = days.filter((other) => other < date).at(-1);
    const lines = [
        `# Fact sheet for ${date} (stardate ${day.stardate})`,
        "",
        `Open the entry with: ${opening(day)}`,
        "",
        `Day ${days.indexOf(date) + 1} of ${days.length}. ${day.items.length} items moved, ${day.prsMerged.length} PRs merged, ${millions(tokenSum(day.usage.tokens))} tokens, ${duration(day.usage.activeMs)} of agent time in ${day.usage.sessions} sessions${day.usage.models.length ? ` on ${day.usage.models.join(", ")}` : ""}. Times are UTC days, clock times Europe/Berlin.`,
    ];
    if (before) lines.push("", `The day before was ${before}${log.entries.has(before) ? `; its entry:\n\n> ${log.entries.get(before).trim().replace(/\n/g, "\n> ")}` : " (no entry yet)."}`);

    const charted = log.plans.filter((plan) => plan.first === date);
    if (charted.length)
    {
        lines.push("", "## Plans charted today", "");
        for (const plan of charted) lines.push(`- **Plan ${plan.label}: ${plan.title}** (plans/${plan.slug}.html). ${clip(plan.brief, 400)}`);
    }

    lines.push("", "## Work items that moved", "");
    for (const entry of day.items)
    {
        const item = log.itemByKey.get(entry.item);
        if (!item) continue;
        const plan = log.planBySlug.get(item.plan);
        const moves = entry.changes.map((change) => `${change.from ?? "new"} → ${change.to} at ${hm(change.at)}`).join(", ") || "worked on, status unchanged";
        const prs = entry.prs.map((number) => `#${number} ${log.prs.get(number)?.title ?? ""}`.trim());
        const tokens = tokenSum(entry.tokens);
        lines.push(`- **${plan.label}#${item.id}: ${item.title}** (${itemLink(item)}). ${moves}.${prs.length ? ` PRs: ${prs.join("; ")}.` : ""}${tokens ? ` ${millions(tokens)} tokens, ${duration(entry.activeMs)}.` : ""}`);
        if (item.section?.text) lines.push(`  - Task: ${clip(item.section.text, 360)}`);
        if (entry.changes.some((change) => change.to === "done") && item.note) lines.push(`  - Note on finishing: ${clip(item.note, 500)}`);
        for (const question of item.questions)
        {
            const asked = question.askedAt?.startsWith(date);
            const answered = question.answer?.answeredAt?.startsWith(date);
            if (!asked && !answered) continue;
            const picked = question.answer?.optionIds.map((id) => question.options.find((option) => option.id === id)?.label ?? id).join(", ");
            lines.push(`  - Operator question${asked ? "" : " (asked earlier)"}: ${clip(question.prompt, 240)}${answered ? ` Answer: ${picked}.${question.answer.comment ? " " + clip(question.answer.comment, 240) : ""}` : " Not answered that day."}`);
        }
    }

    const loose = day.prsMerged.map((number) => log.prs.get(number)).filter((pr) => pr && !pr.items.length);
    if (loose.length)
    {
        lines.push("", "## PRs merged outside work items", "");
        for (const pr of loose) lines.push(`- #${pr.number} ${pr.title}`);
    }

    return lines.join("\n") + "\n";
}

const countWords = (text) => text.replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/[*_`]/g, "").split(/\s+/).filter((word) => /[\p{L}\p{N}]/u.test(word)).length;

/** Everything wrong with one day's entry, as readable lines; an empty list means it may be published. */
export function checkEntry(log, date, text)
{
    const problems = [];
    const day = log.days.find((candidate) => candidate.date === date);
    if (!day) return [`${date} is not a day of work in the export`];

    const body = text.trim();
    if (!body.startsWith(opening(day))) problems.push(`does not open with ${opening(day)}`);

    const words = countWords(body);
    if (words < wordRange[0] || words > wordRange[1]) problems.push(`has ${words} words, not ${wordRange[0]}–${wordRange[1]}`);

    // Plain paragraphs only: the facts below the prose carry the lists, numbers and pictures.
    const blocks = [
        [/^#{1,6}\s/m, "a heading"],
        [/^\s*(?:[-*+]|\d+[.)])\s/m, "a list"],
        [/^\s*>/m, "a block quote"],
        [/^\s*\|.*\|\s*$/m, "a table"],
        [/^\s*(?:```|~~~)/m, "a code block"],
        [/!\[/, "an image"],
        [/<[a-z!/][^>]*>/i, "HTML"],
    ];
    for (const [pattern, what] of blocks) if (pattern.test(body)) problems.push(`has ${what}; entries are plain prose`);

    // Links stay inside the log: a plan page, or an item on it.
    for (const [, href] of body.matchAll(/\]\(([^)\s]*)\)/g))
    {
        const match = /^plans\/([\w-]+)\.html(?:#([\w-]+))?$/.exec(href);
        const plan = match && log.planBySlug.get(match[1]);
        if (!plan || (match[2] && !plan.items.some((item) => item.id === match[2]))) problems.push(`links ${href}, which is no plan or item of the log`);
    }

    for (const leak of findLeaks(body)) problems.push(`line ${leak.line} trips the privacy check (${leak.rule}: ${leak.excerpt})`);

    return problems;
}
