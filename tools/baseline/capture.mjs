// Saves every baseline scene as a PNG. `pnpm run baseline:update` writes the reference set.
import { mkdir, rm, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { capture, openGame } from "./browser.mjs";
import { scenes } from "./scenes.mjs";

const out = fileURLToPath(new URL("../../baseline/reference/", import.meta.url));

// First, so a refused start leaves the reference set alone.
const { browser, page, errors } = await openGame();
await rm(out, { recursive: true, force: true });
await mkdir(out, { recursive: true });
try {
    for (const scene of scenes()) {
        await writeFile(`${out}${scene.name}.png`, await capture(page, scene));
        console.log(`captured ${scene.name}`);
    }
    if (errors.length) throw errors[0];
} finally {
    await browser.close();
}
