import { chromium } from "playwright";

/**
 * Starts the headless browser of a check, on GitHub's runners only. It has no GPU, so it draws the
 * game on the CPU and takes every core for minutes; on a laptop that slows everything else down.
 * `kind` is another of Playwright's browsers than Chromium.
 */
export function launchBrowser(kind = chromium)
{
    if (process.env.GITHUB_ACTIONS !== "true")
    {
        console.error("This script draws the game on the CPU in a headless browser and runs only on GitHub. Read the pull request's CI result, and look at the built dist/index.html in a real browser; see \"Quality Gate\" in AGENTS.md. For a new tools/replay-run.bin, start the \"Record replay\" workflow; see CONTRIBUTING.md.");
        process.exit(1);
    }
    return kind.launch(kind === chromium ? { args: ["--enable-unsafe-swiftshader"] } : {});
}
