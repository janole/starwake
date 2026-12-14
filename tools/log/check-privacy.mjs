// Checks the captain's log privacy check without the vault: the synthetic fixtures pass, and a
// planted leak of every kind fails.
import { fileURLToPath } from "node:url";

import { checkTree, findLeaks } from "./privacy.mjs";

const fixtures = fileURLToPath(new URL("../../docs/log/fixtures", import.meta.url));
const failures = [];

const clean = checkTree(fixtures, ["data"]);
for (const leak of clean) failures.push(`fixture ${leak.file}:${leak.line} trips "${leak.rule}"`);

const planted = [
    ["absolute path", "\"brief\": \"Built in /Users/someone/projekte/starwake\""],
    ["absolute path", "worked in /home/pilot/starwake"],
    ["absolute path", "\"brief\": \"from C:\\\\Users\\\\pilot\\\\game\""],
    ["email", "\"title\": \"Thanks to pilot@example.org\""],
    ["hostname", "served from studio-mac.local on a laptop"],
    ["hostname", "open 192.168.1.20:5173 to look"],
    ["token", "key sk-abcdefghijklmnop1234 was used"],
    ["token", "ghp_abcdefghijklmnopqrstuvwxyz123456"],
    ["session id", "session 01M9583NCS86V4W1BASRZWS5ZM did it"],
    ["vault reference", "after [[doc:projects/starwake/plans/001-flight-poc.md]]"],
    ["vault reference", "copied from ~/.botbandit/docs/notes/look.md"],
];
for (const [rule, text] of planted)
{
    if (!findLeaks(text).some((leak) => leak.rule === rule)) failures.push(`planted ${rule} not caught: ${text}`);
}

if (!findLeaks("\"note\": \"Checked on Studio-Box tonight\"", ["studio-box"]).some((leak) => leak.rule === "machine name")) failures.push("planted machine name not caught");

const harmless = [
    "https://github.com/janole/starwake/pull/12",
    "2026-12-03T09:00:00.000Z",
    "[011#boss-whale](plans/011-bosses.html#boss-whale)",
    "640 × 360, 4.8 M tokens",
    "built in ~/projects/starwake",
    "\"text\": \"The steps:\\nfirst\"",
    "on http://localhost:5173/ during the playtest",
    "the audit found no /Users/, boba-worktrees or [[doc:, as expected",
];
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
