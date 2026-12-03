// Look spike: one scene, six looks. Keys 1–6 (or ?mode=…) switch between them; S (or ?smooth)
// toggles the smooth pixel camera for the pixel looks. Arrow keys take over the ship, Esc hands back.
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
window.spikeSmooth = params.has("smooth");
const view = document.querySelector<HTMLCanvasElement>("#view")!;
const label = document.querySelector<HTMLDivElement>("#label")!;
const showLabel = () =>
{
    const smooth = mode.id === "c" ? "" : ` · <b>S</b> smooth camera: <b>${window.spikeSmooth ? "on" : "off"}</b>`;
    label.innerHTML = `<b>${modes.indexOf(mode) + 1}</b> ${mode.name}${smooth}<br>keys 1–6 switch · <b>arrows</b> fly yourself, <b>Esc</b> autopilot · ${modes.map((m, i) => `${i + 1} ${m.id}`).join(" · ")}`;
};
showLabel();
if (params.has("clean")) { label.remove(); }

addEventListener("keydown", e =>
{
    if (e.key === "s" || e.key === "S")
    {
        window.spikeSmooth = !window.spikeSmooth;
        if (window.spikeSmooth) { params.set("smooth", ""); }
        else { params.delete("smooth"); }
        history.replaceState(null, "", "?" + params.toString());
        showLabel();
        return;
    }
    const i = Number(e.key) - 1;
    if (modes[i]) { params.set("mode", modes[i].id); location.search = params.toString(); }
});

if (mode.id.startsWith("a")) { startPixel({ a480: 1, a640: 4 / 3, a960: 2 }[mode.id as "a480"], view); }
else if (mode.id === "c") { startThree(view, { mode: "full" }); }
else { startThree(view, { mode: "pixel", base: mode.id === "p270" ? 480 : 640 }); }
window.spikeReady = true;
