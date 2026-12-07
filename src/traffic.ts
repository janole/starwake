import { effects } from "./effects.ts";
import { screenToWorld, viewHeight, viewWidth } from "./iso.ts";
import { kitLayer, setKitParts } from "./kit.ts";
import { scene } from "./renderer.ts";
import type { TruckPose } from "./routes.ts";
import { loopsOf, parkedTruck, squareTiles, truckPose } from "./routes.ts";
import type { StructurePart } from "./structures.ts";
import { avenuePitch } from "./world.ts";

// The moving layer over the ground: the mine's haul trucks, drawn each frame from where
// `src/routes.ts` says they stand on the scene clock. One kit mesh per part kind for the whole
// view, not per chunk, so the layer costs the same few draw calls however many trucks show. It uses
// the kit's shapes, material and skins, so a moving truck looks like one built into a chunk.
// Visual only: nothing reads it, and shots pass over it. Switched off (`life`), only the parked
// trucks stand.

const maxTrucks = 64;
const margin = 32;
const bodies = kitLayer("box", maxTrucks * 2, true);
const trims = kitLayer("box", maxTrucks * 5, false);
const loads = kitLayer("cone", maxTrucks, false);
scene.add(bodies, trims, loads);

// A dumper with an ochre bed and a yellow cab, the bed heaped with ore when loaded, facing its
// heading; a driving one has amber headlights and dim red tail lights on.
function truckParts(pose: TruckPose, driving: boolean, out: { bodies: StructurePart[]; trims: StructurePart[]; loads: StructurePart[] }): void
{
    const { x, y, headingX: hx, headingY: hy } = pose;
    const yaw = Math.atan2(-hy, hx);
    const at = (forward: number, side = 0): { x: number; y: number } => ({ x: x + hx * forward - hy * side, y: y + hy * forward + hx * side });
    out.trims.push({ shape: "box", ...at(0), z: 0, width: 0.62, depth: 0.32, height: 2, yaw, colour: "miningBelt" });
    out.bodies.push(
        { shape: "box", ...at(-0.07), z: 2, width: 0.5, depth: 0.34, height: 4, yaw, colour: "miningTruckBed" },
        { shape: "box", ...at(0.36), z: 1, width: 0.16, depth: 0.3, height: 6, yaw, colour: "miningTruck", wall: "windows", roof: "plain" },
    );
    if (pose.loaded) {out.loads.push({ shape: "cone", ...at(-0.07), z: 6, width: 0.42, depth: 0.28, height: 3, yaw, colour: "miningTruckLoad" });}
    if (!driving) {return;}
    for (const side of [-0.1, 0.1])
    {
        out.trims.push(
            { shape: "box", ...at(0.445, side), z: 2, width: 0.02, depth: 0.05, height: 1, yaw, colour: "miningTruckLight", wall: "glow", roof: "glow" },
            { shape: "box", ...at(-0.325, side), z: 3, width: 0.02, depth: 0.05, height: 1, yaw, colour: "miningTruckTail", wall: "glow", roof: "glow" },
        );
    }
}

// The tile box the view covers, with a margin.
function viewBox(): { x0: number; y0: number; x1: number; y1: number }
{
    const corners = [screenToWorld(-margin, -margin), screenToWorld(viewWidth + margin, -margin), screenToWorld(-margin, viewHeight + margin), screenToWorld(viewWidth + margin, viewHeight + margin)];
    const xs = corners.map(corner => corner.x);
    const ys = corners.map(corner => corner.y);
    return { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
}

/** Draws the trucks in view as they stand at `seconds` on the scene clock. */
export function drawTraffic(seconds: number): void
{
    const box = viewBox();
    const out = { bodies: [] as StructurePart[], trims: [] as StructurePart[], loads: [] as StructurePart[] };
    const seen = (pose: TruckPose): boolean => pose.x > box.x0 && pose.x < box.x1 && pose.y > box.y0 && pose.y < box.y1;
    if (effects.life)
    {
        for (let sy = Math.floor(box.y0 / squareTiles); sy <= Math.floor(box.y1 / squareTiles); sy++)
        {
            for (let sx = Math.floor(box.x0 / squareTiles); sx <= Math.floor(box.x1 / squareTiles); sx++)
            {
                for (const { route } of loopsOf(sx, sy))
                {
                    for (let i = 0; route && i < route.trucks; i++)
                    {
                        const pose = truckPose(route, i, seconds);
                        if (seen(pose)) {truckParts(pose, true, out);}
                    }
                }
            }
        }
    }
    for (let y = Math.floor(box.y0 / avenuePitch) * avenuePitch; y <= box.y1; y += avenuePitch)
    {
        for (let x = Math.floor(box.x0 / avenuePitch) * avenuePitch; x <= box.x1; x += avenuePitch)
        {
            for (const pose of [parkedTruck(x, y, true), parkedTruck(x, y, false)])
            {
                if (pose && seen(pose)) {truckParts(pose, false, out);}
            }
        }
    }
    setKitParts(bodies, out.bodies);
    setKitParts(trims, out.trims);
    setKitParts(loads, out.loads);
}
