// The captain's log privacy check: every published file under docs/log/ must be free of local
// paths, contact details, hostnames, credentials, session ids, vault references and operator
// notes. The export's allowlist is the main protection; this is the net under it.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { hostname } from "node:os";
import { join, relative } from "node:path";

/** Rules every published text is held to: a name and a pattern that must not match. */
export const rules = [
    { name: "absolute path", pattern: /(?:^|[^\w.:/-])(?:\/(?:Users|home|private|var|tmp|opt|Volumes|etc|root)\/|~\/|[A-Za-z]:\\)/ },
    { name: "email", pattern: /[\w.+-]+@[A-Za-z0-9-]+\.[A-Za-z0-9.-]+/ },
    { name: "hostname", pattern: /\b[\w-]+\.(?:local|lan|internal|ts\.net)\b|\blocalhost\b|\b(?:127\.0\.0\.1|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+)\b/i },
    { name: "token", pattern: /\b(?:sk-[\w-]{16,}|gh[pousr]_\w{20,}|github_pat_\w{20,}|xox[abprs]-[\w-]{10,}|AKIA[0-9A-Z]{16})|Bearer\s+[\w.~+/-]{10,}|-----BEGIN [A-Z ]*PRIVATE KEY/ },
    { name: "session id", pattern: /\b01[0-9A-HJKMNP-TV-Z]{24}\b/ },
    { name: "vault reference", pattern: /\[\[doc:|\bboba-worktrees\b|\bprojects\/[\w-]+\/(?:plans|notes|prompts)\// },
];

/** Text fragments only the operator should see (work-item notes, questions); shorter ones are too generic to match. */
export function privateFragments(fragments)
{
    const host = hostname().split(".")[0] ?? "";
    const named = host.length >= 4 ? [host] : [];

    return [...named, ...fragments.map((fragment) => fragment.trim()).filter((fragment) => fragment.length >= 24)];
}

/** Every rule a text breaks, with the line it breaks it on and a masked excerpt. */
export function findLeaks(text, fragments = [])
{
    const leaks = [];
    const lines = text.split("\n");
    for (const [index, line] of lines.entries())
    {
        for (const rule of rules)
        {
            const match = rule.pattern.exec(line);
            if (match) leaks.push({ rule: rule.name, line: index + 1, excerpt: mask(match[0]) });
        }
        for (const fragment of fragments)
        {
            if (line.toLowerCase().includes(fragment.toLowerCase())) leaks.push({ rule: "private text", line: index + 1, excerpt: mask(fragment) });
        }
    }

    return leaks;
}

function mask(found)
{
    const text = found.trim();

    return text.length <= 6 ? text : text.slice(0, 4) + "…";
}

/** Checks every file under the given folders (file names too, for binary assets); returns the leaks per file. */
export function checkTree(root, folders, fragments = [])
{
    const found = [];
    for (const folder of folders)
    {
        const base = join(root, folder);
        if (!existsSync(base)) continue;
        for (const path of walk(base))
        {
            const name = relative(root, path);
            for (const leak of findLeaks(name, fragments)) found.push({ file: name, ...leak, line: 0 });
            if (!/\.(?:json|md|txt|xml|html)$/.test(path)) continue;
            for (const leak of findLeaks(readFileSync(path, "utf8"), fragments)) found.push({ file: name, ...leak });
        }
    }

    return found;
}

function* walk(dir)
{
    for (const name of readdirSync(dir).sort())
    {
        const path = join(dir, name);
        if (statSync(path).isDirectory()) yield* walk(path);
        else yield path;
    }
}
