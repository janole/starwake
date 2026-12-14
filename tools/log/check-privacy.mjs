// Checks the captain's log privacy check without the vault: the synthetic fixtures pass, and a
// planted leak of every kind fails.
import { fileURLToPath } from "node:url";

import { checkTree, findLeaks, privateFragments } from "./privacy.mjs";

const fixtures = fileURLToPath(new URL("../../docs/log/fixtures", import.meta.url));
const failures = [];

const clean = checkTree(fixtures, ["data"]);
for (const leak of clean) failures.push(`fixture ${leak.file}:${leak.line} trips "${leak.rule}"`);

const planted = [
    ["absolute path", "\"brief\": \"Built in /Users/someone/projekte/starwake\""],
    ["absolute path", "see ~/notes/plan.md"],
    ["email", "\"title\": \"Thanks to pilot@example.org\""],
    ["hostname", "served from studio-mac.local on a laptop"],
    ["hostname", "open localhost:5173 to look"],
    ["token", "key sk-abcdefghijklmnop1234 was used"],
    ["token", "ghp_abcdefghijklmnopqrstuvwxyz123456"],
    ["session id", "session 01M9583NCS86V4W1BASRZWS5ZM did it"],
    ["vault reference", "after [[doc:projects/starwake/plans/001-flight-poc.md]]"],
];
for (const [rule, text] of planted)
{
    if (!findLeaks(text).some((leak) => leak.rule === rule)) failures.push(`planted ${rule} not caught: ${text}`);
}

const note = "Verified on the operator's own machine with a long private remark.";
if (!findLeaks(`"brief": "${note}"`, privateFragments([note])).some((leak) => leak.rule === "private text")) failures.push("planted private note not caught");

const harmless = ["https://github.com/janole/starwake/pull/12", "2026-12-03T09:00:00.000Z", "plan 011 (bosses)", "640 × 360, 4.8 M tokens"];
for (const text of harmless)
{
    for (const leak of findLeaks(text)) failures.push(`harmless text trips "${leak.rule}": ${text}`);
}

if (failures.length)
{
    console.error(`Captain's log privacy check: ${failures.length} failure(s)`);
    for (const failure of failures) console.error("  " + failure);
    process.exit(1);
}
console.log(`Captain's log privacy check: fixtures clean, ${planted.length + 1} planted leaks caught.`);
