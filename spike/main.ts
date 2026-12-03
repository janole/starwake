// Look spike: one scene, six looks. Keys 1–6 (or ?mode=…) switch between them.
import { startPixel } from "./pixel2d.ts";
import { startThree } from "./three3d.ts";

const modes = [
    { id: "a480", name: "A · pixel art 480 × 270 (today's resolution, bigger ship)" },
    { id: "a640", name: "A · pixel art 640 × 360" },
    { id: "a960", name: "A · pixel art 960 × 540" },
    { id: "p270", name: "Pixel 3D · Three.js at 480 × 270, toon light, outlines" },
    { id: "p360", name: "Pixel 3D · Three.js at 640 × 360, toon light, outlines" },
    { id: "c", name: "C · Three.js at full resolution, glow and haze" },
] as const;

const params = new URLSearchParams(location.search);
const mode = modes.find(m => m.id === params.get("mode")) ?? modes[0];
if (params.has("t")) { window.spikeTime = Number(params.get("t")); }
const view = document.querySelector<HTMLCanvasElement>("#view")!;
const label = document.querySelector<HTMLDivElement>("#label")!;
label.innerHTML = `<b>${modes.indexOf(mode) + 1}</b> ${mode.name}<br>keys 1–6 switch · ${modes.map((m, i) => `${i + 1} ${m.id}`).join(" · ")}`;
if (params.has("clean")) { label.remove(); }

addEventListener("keydown", e =>
{
    const i = Number(e.key) - 1;
    if (modes[i]) { params.set("mode", modes[i].id); location.search = params.toString(); }
});

if (mode.id.startsWith("a")) { startPixel({ a480: 1, a640: 4 / 3, a960: 2 }[mode.id as "a480"], view); }
else if (mode.id === "c") { startThree(view, { mode: "full" }); }
else { startThree(view, { mode: "pixel", base: mode.id === "p270" ? 480 : 640 }); }
window.spikeReady = true;
