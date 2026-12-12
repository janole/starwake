import { BoxGeometry, BufferGeometry, Color, CylinderGeometry, Float32BufferAttribute, InstancedMesh, LatheGeometry, Matrix4, MeshBasicMaterial, Quaternion, SphereGeometry, Vector2, Vector3 } from "three";
import { ConvexGeometry } from "three/examples/jsm/geometries/ConvexGeometry.js";

import type { AirShadow } from "./air-shadows.ts";
import type { Boss } from "./bosses.ts";
import { sendGroup } from "./enemies.ts";
import type { Hit, Shoot, Strike, Target } from "./enemy-parts.ts";
import { closest, enemyToughness, merge, partMeshes } from "./enemy-parts.ts";
import { pixelHeight as h, pixelWidth as u, screenOffsetToWorld, screenToWorld, snapToView, toScene, worldToScreen } from "./iso.ts";
import { aimRims, paintedToon, rimmed } from "./painted.ts";
import type { Role } from "./palette.ts";
import { color } from "./palette.ts";
import type { Pattern } from "./paths.ts";
import type { Ship } from "./ship.ts";
import { trailGap, trailSmoke } from "./smoke.ts";
import { airAltitude } from "./world.ts";

// Stage 5's boss, the hive whale: a fat oxblood spindle in bone rib hoops that swims along the top
// of the view, turns round at each edge (its head swinging towards the viewer) and swims back. Its
// hoops breathe in a wave towards the pod that opens next. Two blister pods on its back take turns
// in each crossing: a pod's seam blinks crimson, it splits onto a violet sac that blooms a loose
// curtain of slow spores, and only while it is open does it take hits. A pod shot out is a torn
// husk that hatches a pair of drones in its turn instead. Three violet beads on its keel fire
// ripples of aimed orbs. At each edge the gaps between its ribs flush crimson, the rib cage spreads
// open on the turn and its heart takes hits, then coughs a half-ring of orbs; while a pod lives the
// heart can't fall below half. With both pods gone the cage stays open, it swims faster and rings of
// orbs come from its heart. Bolts pass over the rest of it; shut parts spark them off.

/** A blister pod: its hit points, its turn in the crossing (seconds in, -1 idle), its spores and smoke. */
interface Pod {
    hp: number;
    full: number;
    t: number;
    spores: number;
    hatched: boolean;
    /** Seconds since its last spore, for the sac's pulse. */
    bloom: number;
    flash: number;
    puff: number;
}

/** The whale as a saved scene holds it. */
interface Whale {
    x: number;
    y: number;
    px: number;
    py: number;
    age: number;
    /** Its centre across the view in game pixels, which way it swims, and whether it's still coming in. */
    cx: number;
    dir: number;
    entering: boolean;
    /** The line down the view it swims on, in game pixels. */
    row: number;
    /** Its yaw, 0 swimming right and π left, and seconds into a turn (-1 swimming). */
    heading: number;
    turn: number;
    /** Seconds into this crossing, and how many of its pod slots have come. */
    crossing: number;
    slots: number;
    /** The tail pod and the head pod. */
    pods: [Pod, Pod];
    core: { hp: number; full: number; flash: number };
    /** How far the rib cage has spread, 0 to 1; the heart takes hits only at 1. */
    cage: number;
    cageFlash: number;
    /** The keel guns: seconds to the next ripple, seconds into one (-1 none), and when each bead last fired. */
    reload: number;
    ripple: number;
    fired: [number, number, number];
    /** With both pods gone: seconds into the hoops' lighting before a ring (-1 none), and whether this crossing's came. */
    ring: number;
    ringFired: boolean;
}

let whale: Whale | null = null;

// It swims between these centres across the view, on this line down it, bobbing a little; in at
// one speed, then at its cruise (faster with fewer pods), easing into each edge.
const leftEnd = 96;
const rightEnd = 384;
const swimY = 56;
const bobHeight = 3;
const bobSeconds = 4;
const enterFrom = -110;
const entering = 60;
const cruise = 28;
const rush = [1, 1.15, 1.5] as const;
const easeDistance = 30;
// A turn: the hoop gaps flush crimson over the first `flushSeconds`, it yaws round over
// `yawSeconds`, the cage is spread from `flushSeconds` on, and the heart coughs at its end.
const turnSeconds = 3;
const yawSeconds = 2.6;
const flushSeconds = 0.7;
const coughTell = 0.4;
const coughSpread = (160 * Math.PI) / 180;
const coughOrbs = [9, 11, 11] as const;
const coughPace = 58;
const cageSeconds = 0.42;
const ribStagger = 0.04;
// Each crossing has two pod slots, the head pod's first: a live pod tells, splits, blooms spores
// while open, and shuts; a husk flickers and hatches drones.
const slotTimes = [1.5, 5.5] as const;
const podTell = 1.2;
const podSplit = 0.35;
const podOpen = 2.6;
const sporeGap = 0.13;
const sporeOrbs = [7, 9] as const;
const sporeSpread = 0.5;
const sporePaces = [34, 46] as const;
const hatchAt = 0.6;
const hatchSize = 2;
const hatchShare = 0.5;
const hatchPatterns: readonly Pattern[] = ["swoop", "loop"];
// The ripple, charging or between rounds, waits while a pod tells and through a turn.
function ripplePaused(state: Whale): boolean
{
    return state.turn >= 0 || state.pods.some(each => each.hp > 0 && each.t >= 0 && each.t < podTell);
}

// The keel ripple: each bead glows, then fires one aimed orb, head to tail (and back with one pod left).
const rippleEvery = [2.4, 2.1, 1.6] as const;
const rippleOrder = [[2, 1, 0], [2, 1, 0, 0, 1, 2], [2, 1, 0]] as const;
const rippleGap = 0.18;
const beadTell = 0.45;
const ripplePace = 70;
const beadFlash = 0.1;
// With both pods gone, the hoops light one after another this long before a ring from the heart.
const ringAt = 3;
const ringTell = 0.5;
const ringOrbs = 16;
const ringPace = 52;
// Hit points (times the toughness) and points.
const podHp = 30;
const coreHp = 70;
const podPoints = 1500;
const corePoints = 5000;
/** Its numbers for the field guide: each pod's and the heart's hit points (before toughness) and points. */
export const whaleStats = { podHp, coreHp, podPoints, corePoints } as const;
const flashSteps = 2;
const colours: readonly Role[] = ["whaleHide", "whaleBone", "carrierGraphite"];
// Hit circles in tiles: the pods and the heart; the body against the ship ramming it, as circles
// along its length.
const partRadius = 0.5;
const bodyRadius = 0.7;
const bodySpots = [-48, -24, 0, 24, 48] as const;
const smokeEvery = 0.1;
const damagedSmokeEvery = 0.4;
const shadowRadius = 1.1;
const shadowSpots = [-40, 0, 40] as const;

// The whale in its own game pixels (scaled into the scene by its matrix): x along its body (the
// head at +x), y up, z towards the viewer while it swims right. A pixel across is 4/3 of a texel
// on screen, a pixel up 4/3 and one along z 2/3: sizes step by 0.75 across and up and 1.5 along z.
const podX = [-30, 30] as const;
const podTop = 20.25;
const coreTop = 17.25;
const beadX = [-36, 0, 36] as const;
const beadY = -23.25;
const texelStep = 0.75;
const snapStep = (value: number): number => Math.round(value / texelStep) * texelStep;

/** A screen offset in game pixels from its centre for a point in its own pixels, at a heading. */
function onScreen(x: number, y: number, z: number, heading: number): { x: number; y: number }
{
    const [c, s] = [Math.cos(heading), Math.sin(heading)];
    return { x: x * c - z * s, y: (x * s + z * c) / 2 - y };
}

// --- Shapes ------------------------------------------------------------------------------------

// A shape as the drawing needs it: flat, without texture coordinates, with its triangles turned to
// face away from `inside(centroid)`, and flat or smoothed normals.
function solid(geometry: BufferGeometry, inside: (centroid: Vector3) => Vector3, smooth = false): BufferGeometry
{
    const flat = geometry.index ? geometry.toNonIndexed() : geometry.clone();
    flat.deleteAttribute("uv");
    const position = flat.getAttribute("position");
    const [a, b, c, centroid, normal] = [new Vector3(), new Vector3(), new Vector3(), new Vector3(), new Vector3()];
    for (let i = 0; i < position.count; i += 3)
    {
        a.fromBufferAttribute(position, i);
        b.fromBufferAttribute(position, i + 1);
        c.fromBufferAttribute(position, i + 2);
        normal.subVectors(c, b).cross(new Vector3().subVectors(a, b));
        centroid.copy(a).add(b).add(c).divideScalar(3);
        if (normal.dot(centroid.clone().sub(inside(centroid))) >= 0) {continue;}
        position.setXYZ(i + 1, c.x, c.y, c.z);
        position.setXYZ(i + 2, b.x, b.y, b.z);
    }
    flat.computeVertexNormals();
    if (smooth) {smoothNormals(flat);}
    return flat;
}

// Normals summed over the triangles that share a corner.
function smoothNormals(geometry: BufferGeometry): void
{
    const position = geometry.getAttribute("position");
    const normal = geometry.getAttribute("normal");
    const key = (i: number): string => [position.getX(i), position.getY(i), position.getZ(i)].map(value => value.toFixed(2)).join();
    const sums = new Map<string, Vector3>();
    for (let i = 0; i < position.count; i++)
    {
        const sum = sums.get(key(i)) ?? new Vector3();
        sums.set(key(i), sum.add(new Vector3().fromBufferAttribute(normal, i)));
    }
    for (let i = 0; i < position.count; i++)
    {
        const sum = (sums.get(key(i)) ?? new Vector3(0, 1, 0)).clone().normalize();
        normal.setXYZ(i, sum.x, sum.y, sum.z);
    }
}

/** A picker for a face's palette role from its centroid and normal. */
type Pick = Role | ((centroid: Vector3, normal: Vector3) => Role);

// A solid shape coloured face by face.
function tint(shape: BufferGeometry, pick: Pick): BufferGeometry
{
    const painted = shape.clone();
    const position = painted.getAttribute("position");
    const normal = painted.getAttribute("normal");
    const colours: number[] = [];
    const [centroid, facing, corner] = [new Vector3(), new Vector3(), new Vector3()];
    for (let i = 0; i < position.count; i += 3)
    {
        centroid.set(0, 0, 0);
        facing.set(0, 0, 0);
        for (let k = i; k < i + 3; k++)
        {
            centroid.add(corner.fromBufferAttribute(position, k));
            facing.add(corner.fromBufferAttribute(normal, k));
        }
        const tone = new Color(color(typeof pick === "string" ? pick : pick(centroid.divideScalar(3), facing.normalize())));
        for (let k = 0; k < 3; k++) {colours.push(tone.r, tone.g, tone.b);}
    }
    painted.setAttribute("color", new Float32BufferAttribute(colours, 3));
    return painted;
}

// Shapes coloured by role or picker, merged into one geometry so a part draws in one call.
const paint = (parts: readonly (readonly [Pick, readonly BufferGeometry[]])[]): BufferGeometry => merge(parts.flatMap(([pick, shapes]) => shapes.map(shape => tint(shape, pick))));

// A convex solid round some points.
const hull = (points: readonly (readonly [number, number, number])[]): BufferGeometry =>
{
    const geometry = new ConvexGeometry(points.map(([x, y, z]) => new Vector3(x, y, z)));
    const centre = new Vector3();
    for (const [x, y, z] of points) {centre.add(new Vector3(x, y, z));}
    centre.divideScalar(points.length);
    return solid(geometry, () => centre);
};
const block = (x: number, y: number, z: number, at: readonly [number, number, number]): BufferGeometry =>
    solid(new BoxGeometry(x, y, z).translate(...at), () => new Vector3(...at));
// A drum along x (or upright), `sides` faces round.
const drum = (radius: number, long: number, at: readonly [number, number, number], sides = 8, along = true): BufferGeometry =>
{
    const geometry = new CylinderGeometry(radius, radius, long, sides);
    if (along) {geometry.rotateZ(Math.PI / 2);}
    return solid(geometry.translate(...at), centroid => along ? new Vector3(centroid.x, at[1], at[2]) : new Vector3(at[0], centroid.y, at[2]));
};

// A body of revolution round the x axis from (x, radius) stations, squashed in height like the body.
const squash = 11 / 12;
function aroundX(stations: readonly (readonly [number, number])[], sides: number, inside: (centroid: Vector3) => Vector3, smooth = false): BufferGeometry
{
    const lathe = new LatheGeometry(stations.map(([x, r]) => new Vector2(r, x)), sides);
    lathe.rotateZ(-Math.PI / 2).scale(1, squash, 1);
    return solid(lathe, inside, smooth);
}

// The body's profile, (x, radius): round through the middle, late taper to the head, a waist
// before the tail; stations either side of the heart's well make its walls steep.
const profile = [[-55.5, 3.75], [-48, 6.75], [-42, 10.5], [-33, 15], [-24, 18], [-13.5, 18], [-12, 18], [12, 18], [13.5, 18], [24, 18], [33, 18], [42, 16.5], [51, 15], [58.5, 12], [63, 6], [63, 0]] as const;
function radiusAt(x: number): number
{
    for (let i = 1; i < profile.length; i++)
    {
        const [x0, r0] = profile[i - 1] ?? [0, 0];
        const [x1, r1] = profile[i] ?? [0, 0];
        if (x <= x1) {return r0 + ((r1 - r0) * (x - x0)) / Math.max(1e-6, x1 - x0);}
    }
    return 0;
}
const wellHalf = 12;
const wellFloor = 10.5;
const axis = (centroid: Vector3): Vector3 => new Vector3(centroid.x, 0, 0);
const sectors = 16;

// The spindle, its top cut down into the heart's well between the cage hoops.
function spindle(): BufferGeometry
{
    const body = aroundX(profile.map(([x, r]) => [x, r] as const), sectors, axis, true);
    const position = body.getAttribute("position");
    for (let i = 0; i < position.count; i++)
    {
        if (Math.abs(position.getX(i)) <= wellHalf + 0.01 && position.getY(i) > wellFloor) {position.setY(i, wellFloor);}
    }
    body.computeVertexNormals();
    smoothNormals(body);
    return body;
}

// Its flesh, by the sector of the lathe a face lies in (so both triangles of a quad agree): hide
// on top, shaded on the lower flanks, the graphite belly underneath; the well dark.
const flesh: Pick = centroid =>
{
    if (Math.abs(centroid.x) < wellHalf && centroid.y > wellFloor - 0.5) {return "whaleHideDeep";}
    const step = (Math.PI * 2) / sectors;
    const angle = Math.atan2(centroid.z, centroid.y / squash);
    const up = Math.cos((Math.floor(angle / step) + 0.5) * step);
    if (up > 0.3) {return "whaleHide";}
    if (up > -0.5) {return "whaleHideShade";}
    return "carrierGraphite";
};

/** A point of a slab: `r` through its thickness, `s` and `t` (0 to 1) across it. */
type SlabPoint = (r: number, s: number, t: number) => Vector3;

// A closed slab between two surfaces `r0` and `r1` of a family, `steps` quads along s and `across`
// along t, each face turned away from the slab's middle there.
function slab(point: SlabPoint, r0: number, r1: number, steps: number, across = 1): BufferGeometry
{
    const triangles: number[] = [];
    const middle = (r0 + r1) / 2;
    const face = (corners: Vector3[], inside: Vector3): void =>
    {
        const [a, b, c, d] = corners as [Vector3, Vector3, Vector3, Vector3];
        const centre = a.clone().add(b).add(c).add(d).divideScalar(4);
        const normal = new Vector3().subVectors(c, a).cross(new Vector3().subVectors(d, b));
        const order = normal.dot(centre.sub(inside)) >= 0 ? [a, b, c, a, c, d] : [a, c, b, a, d, c];
        for (let i = 0; i < 6; i += 3)
        {
            const [p, q, w] = [order[i], order[i + 1], order[i + 2]] as [Vector3, Vector3, Vector3];
            if (new Vector3().subVectors(q, p).cross(new Vector3().subVectors(w, p)).lengthSq() < 1e-8) {continue;}
            triangles.push(...p.toArray(), ...q.toArray(), ...w.toArray());
        }
    };
    const ds = 1 / steps;
    const dt = 1 / across;
    for (let i = 0; i < steps; i++)
    {
        for (let j = 0; j < across; j++)
        {
            const [s0, s1, t0, t1] = [i * ds, (i + 1) * ds, j * dt, (j + 1) * dt];
            const inside = point(middle, s0 + ds / 2, t0 + dt / 2);
            for (const r of [r0, r1]) {face([point(r, s0, t0), point(r, s1, t0), point(r, s1, t1), point(r, s0, t1)], inside);}
            if (j === 0) {face([point(r0, s0, 0), point(r0, s1, 0), point(r1, s1, 0), point(r1, s0, 0)], inside);}
            if (j === across - 1) {face([point(r0, s0, 1), point(r0, s1, 1), point(r1, s1, 1), point(r1, s0, 1)], inside);}
            if (i === 0) {face([point(r0, 0, t0), point(r0, 0, t1), point(r1, 0, t1), point(r1, 0, t0)], inside);}
            if (i === steps - 1) {face([point(r0, 1, t0), point(r0, 1, t1), point(r1, 1, t1), point(r1, 1, t0)], inside);}
        }
    }
    const geometry = new BufferGeometry();
    geometry.setAttribute("position", new Float32BufferAttribute(triangles, 3));
    geometry.computeVertexNormals();
    return geometry;
}

// The hoops, (x, outer height, outer depth, width): small round the waist, the cage's between ±18.
const hoopStations = [[-49.5, 7.5, 9, 3], [-42, 12, 13.5, 3], [-18, 19.5, 21, 4.5], [18, 19.5, 21, 4.5], [42, 18, 19.5, 4.5], [49.5, 16.5, 18, 3]] as const;
const hoopOuter = 21;
const hoopInner = 17.25;
const hoopProfile = [[-2.25, 17.25], [-2.25, 19.5], [-1.5, 21], [1.5, 21], [2.25, 19.5], [2.25, 17.25], [-2.25, 17.25]] as const;
const hoopMiddle = (hoopOuter + hoopInner) / 2;
const towardsRing = (radius: number) => (centroid: Vector3): Vector3 =>
{
    const across = Math.hypot(centroid.y, centroid.z) || 1;
    return new Vector3(0, (centroid.y / across) * radius, (centroid.z / across) * radius);
};
// A full-size hoop: a bevelled belt (not squashed; each station scales it) with a vertebra on a
// shaded foot on top. It sweeps back a little down its flanks and narrows there, as a rib does.
function hoopShape(): BufferGeometry
{
    const belt = solid(new LatheGeometry(hoopProfile.map(([x, r]) => new Vector2(r, x)), 16).rotateZ(-Math.PI / 2), towardsRing(hoopMiddle));
    const position = belt.getAttribute("position");
    for (let i = 0; i < position.count; i++)
    {
        const side = Math.abs(position.getZ(i)) / (Math.hypot(position.getY(i), position.getZ(i)) || 1);
        position.setX(i, position.getX(i) * (1 - side / 3) - 2.25 * side);
    }
    belt.computeVertexNormals();
    return belt;
}
const hoopBelt = hoopShape();
const vertebra = block(6, 2.25, 6, [0, hoopOuter + 0.75, 0]);
const vertebraFoot = block(7.5, 1.5, 7.5, [0, hoopOuter - 0.375, 0]);
const ribFaces = (centroid: Vector3, normal: Vector3): Role =>
{
    const across = Math.hypot(centroid.y, centroid.z) || 1;
    const outward = (normal.y * centroid.y + normal.z * centroid.z) / across;
    if (normal.x > 0.6) {return "whaleBoneLight";}
    if (normal.x < -0.6) {return "whaleBoneShade";}
    return outward >= 0 ? "whaleBone" : "whaleBoneDeep";
};

// An arc of a hoop on one side (`side` ±1 in z), from `a0` to `a1` radians off the crown, `r0` to
// `r1` out: sweeping back by `sweep` along it and narrowing from `wide` to `tip`.
function arc(side: number, r0: number, r1: number, a0: number, a1: number, wide: number, tip = wide, sweep = 0, steps = 7): BufferGeometry
{
    return slab((r, s, t) =>
    {
        const a = a0 + (a1 - a0) * s;
        const width = wide + (tip - wide) * s * s;
        return new Vector3(-sweep * s * s + (t - 0.5) * width, r * Math.cos(a), side * r * Math.sin(a));
    }, r0, r1, steps);
}

// The cage: four hoops at these x, each two arcs from the crown down a flank, sweeping back and
// tapering like ribs; each side is its own shape, so both sweep towards the tail.
const cageX = [9, 3, -3, -9] as const;
const ribShapes = [1, -1].map(side => arc(side, 19.5, 22.5, (3 * Math.PI) / 180, (80 * Math.PI) / 180, 4.5, 2.25, 4.5));
const ribSpread = (78 * Math.PI) / 180;

// A pod's case: one leaf, the +z half of a squashed dome split along the body a seam's width off
// the middle, a hollow shell; the other leaf is it turned round. Hinged at its outer lower edge,
// it drops as it rolls open so the far leaf stays a crescent behind the sac.
const caseBase = 16.5;
const caseTall = 9;
const caseRadius = 9;
const caseShell = 1.5;
const seamHalf = 0.75;
const leafHinge = [caseBase, caseRadius] as const;
const leafDrop = 9;
const domePoint = (a0: number, a1: number, u0: number, u1: number): SlabPoint => (r, s, t) =>
{
    const a = a0 + (a1 - a0) * s;
    const up = u0 + (u1 - u0) * t;
    return new Vector3(Math.cos(a) * r * Math.cos(up), caseBase + r * (caseTall / caseRadius) * Math.sin(up), seamHalf + Math.sin(a) * r * Math.cos(up));
};
const leafBody = slab(domePoint(0, Math.PI, 0, Math.PI / 2), caseRadius - caseShell, caseRadius, 8, 4);
const leafFaces: Pick = (centroid, normal) =>
{
    const out = new Vector3(centroid.x, (centroid.y - caseBase) * (caseRadius / caseTall), centroid.z - seamHalf).normalize();
    const facing = normal.dot(out);
    if (facing < -0.5) {return "whaleHideShade";}
    if (facing < 0.5) {return "whaleBoneShade";}
    return normal.y > 0.75 ? "whaleHideLight" : "whaleHide";
};
// Two bone strakes curving over the leaf, the upper short, the lower long, and a clipped lip.
const strakes = [[7.5, 1.05], [12, 0.55]].map(([long, up]) =>
{
    const half = (long ?? 0) / (2 * caseRadius * Math.cos(up ?? 0));
    return slab(domePoint(Math.PI / 2 - half, Math.PI / 2 + half, (up ?? 0) - 0.09, (up ?? 0) + 0.09), caseRadius - 0.2, caseRadius + 0.75, 4);
});
const leafLip = hull([[-6, caseBase, caseRadius - 1.5 + seamHalf], [6, caseBase, caseRadius - 1.5 + seamHalf], [-4.5, caseBase, caseRadius + seamHalf], [4.5, caseBase, caseRadius + seamHalf], [-6, caseBase + 1.5, caseRadius - 1.5 + seamHalf], [6, caseBase + 1.5, caseRadius - 1.5 + seamHalf], [-4.5, caseBase + 1.5, caseRadius + seamHalf - 0.3], [4.5, caseBase + 1.5, caseRadius + seamHalf - 0.3]]);

// A torn case: a short jagged wall, a tall bent-back shard, bone stumps and a black hollow; its torn
// edges bone.
const brokenWall = hull([[-7.5, caseBase, -8.25], [6, caseBase, -8.25], [-7.5, caseBase, -5.25], [6, caseBase, -6], [-4.5, caseBase + 4.5, -7.5], [3, caseBase + 2.25, -7.5]]);
const brokenShard = hull([[-6, caseBase, 4.5], [6, caseBase, 4.5], [-6, caseBase, 7.5], [6, caseBase, 7.5], [-3, caseBase + 7.5, 10.5], [3, caseBase + 6, 10.5], [0, caseBase + 9, 12]]);
const tornFaces: Pick = (_centroid, normal) => normal.y > 0.55 ? "whaleBoneShade" : normal.y < -0.3 ? "whaleHideShade" : "whaleHide";
function brokenShape(): BufferGeometry
{
    return paint([
        [tornFaces, [brokenWall, brokenShard]],
        ["whaleBoneDeep", [block(1.5, 3, 1.5, [-7.5, caseBase + 1.5, 0]), block(1.5, 2.25, 1.5, [7.5, caseBase + 1.125, -1.5]), block(1.5, 3.75, 1.5, [6, caseBase + 1.875, 6])]],
        ["carrierGraphiteDeep", [drum(6.75, 0.75, [0, caseBase + 0.375, 0], 8, false)]],
    ]);
}

// A socket for each pod: a dark drum sunk in the back, a bone lip round it and a darker well inside.
const socket = (x: number): BufferGeometry[] => [drum(10.5, 3, [x, caseBase - 2.25, 0], 8, false)];
const socketLip = (x: number): BufferGeometry[] => [drum(11.25, 1.5, [x, caseBase - 0.75, 0], 8, false)];
const socketWell = (x: number): BufferGeometry[] => [drum(8.25, 0.3, [x, caseBase + 0.15, 0], 8, false)];

// The head: a graphite underjaw jutting past the forehead, pale cheek plates, a dark mouth cleft
// wrapping round the front, a pale saddle over the brow and two dark eye sockets under brows,
// turned a little towards the nose so they still show head-on.
const jaw = hull([[45, -15, 13.5], [45, -15, -13.5], [45, -8.25, 13.5], [45, -8.25, -13.5], [66, -8.25, 9], [66, -8.25, -9], [66, -4.5, 9], [66, -4.5, -9]]);
const cheek = (side: number): BufferGeometry => hull([
    [45, -6, side * 15], [45, 3, side * 15], [45, -6, side * 18], [45, 3, side * 18],
    [54, -6, side * 13.5], [54, 3.75, side * 13.5], [54, -6, side * 16.5], [54, 3.75, side * 16.5],
    [61.5, -4.5, side * 7.5], [61.5, 1.5, side * 7.5], [61.5, -4.5, side * 10.5], [61.5, 1.5, side * 10.5],
]);
const cheekFaces: Pick = (_centroid, normal) => normal.y < -0.5 ? "whaleBoneShade" : "whaleBone";
const cleft = hull([[46.5, -8.25, 15], [46.5, -8.25, -15], [46.5, -6, 15], [46.5, -6, -15], [64.5, -8.25, 7.5], [64.5, -8.25, -7.5], [64.5, -6, 7.5], [64.5, -6, -7.5]]);
const mouth = block(1.5, 2.25, 15, [64.5, -6.375, 0]);
const saddleRadius = radiusAt(57) * squash;
const saddle = arc(1, saddleRadius - 0.75, saddleRadius + 1.5, -Math.PI / 3, Math.PI / 3, 6, 6, 0, 6).translate(57, 0, 0);
const eyeAt = [54, 4.5, 13.5] as const;
const eyeTurn = (27 * Math.PI) / 180;
const facing = (shape: BufferGeometry, side: number, at: readonly [number, number, number]): BufferGeometry => shape.rotateY(side * eyeTurn).translate(...at);
const sockets = [-1, 1].map(side => facing(block(6, 4.5, 1.5, [0, 0, 0]), side, [eyeAt[0], eyeAt[1], side * eyeAt[2]]));
const brows = [-1, 1].map(side => facing(block(7.5, 1.5, 3, [0, 0, 0]), side, [eyeAt[0], eyeAt[1] + 3, side * (eyeAt[2] - 0.75)]));

// Swept pectoral paddles behind the head: a broad root under the shoulder, a narrower tip out and
// back, oxblood above, shaded below, thick at the root.
const pectoral = (side: number): BufferGeometry => hull([[42, -3, 15], [27, -6, 15], [21, -9, 27], [15, -9.75, 25.5], [30, -6, 18]].flatMap(([x, y, z]) =>
{
    const thick = 3 - (1.5 * ((z ?? 15) - 15)) / 12;
    return [[x ?? 0, (y ?? 0) + thick / 2, side * (z ?? 0)], [x ?? 0, (y ?? 0) - thick / 2, side * (z ?? 0)]] as [number, number, number][];
}));
const fins = [pectoral(1), pectoral(-1)];
const finFaces: Pick = (_centroid, normal) => normal.y > 0.3 ? "whaleHide" : normal.y < -0.3 ? "whaleHideShade" : "whaleBoneShade";

// The keel: a graphite rail along the belly, tapering into the hide, a lighter edge, collars over the beads.
const keel = hull([[-42, -16.5, 1.5], [-42, -16.5, -1.5], [-36, -21, 3], [-36, -21, -3], [36, -21, 3], [36, -21, -3], [42, -16.5, 1.5], [42, -16.5, -1.5], [-36, -15, 3], [-36, -15, -3], [36, -15, 3], [36, -15, -3]]);
const keelEdges = [-1, 1].map(side => block(69, 1.5, 0.75, [0, -20.25, side * 3.375]));
const collars = beadX.map(x => drum(3.75, 3, [x, -21, 0], 8, false));

// The tail: a graphite peduncle with a bone cuff; the fluke is its own part.
const peduncle = drum(3.75, 9, [-55.5, 0, 0], 8);
const cuff = drum(4.5, 2.25, [-52.5, 0, 0], 8);
// The fluke: two lobes from the pivot, thick at the root and thin at the tip.
const lobePlan = [[-48, 0], [-54, 10.5], [-64.5, 30], [-67.5, 24.75], [-63, 7.5], [-57, 0]] as const;
const flukePivot = -48;
function lobe(side: number): BufferGeometry
{
    return hull(lobePlan.flatMap(([x, z]) =>
    {
        const thick = 4.5 - (3 * Math.abs(z)) / 30;
        return [[x, thick / 2, side * z], [x, -thick / 2, side * z]] as [number, number, number][];
    }));
}
const flukeFaces = finFaces;
const lobes = [lobe(1), lobe(-1)];

// Dark beds under the hoops.
const beds = hoopStations.map(([x, , , wide]) => aroundX([[x - wide / 2 - 1.5, radiusAt(x) + 0.4], [x + wide / 2 + 1.5, radiusAt(x) + 0.4]], sectors, axis));

const bodyShape = spindle();
const bodyGeometry = paint([
    [flesh, [bodyShape]],
    ["whaleHideDeep", [...beds, ...podX.flatMap(socket), drum(9, 1.5, [0, wellFloor, 0], 8, false)]],
    ["carrierGraphiteDeep", podX.flatMap(socketWell)],
    ["whaleBoneShade", [...podX.flatMap(socketLip), cuff]],
    ["carrierGraphite", [jaw, keel, peduncle, ...collars]],
    ["carrierGraphiteLight", keelEdges],
    [cheekFaces, [cheek(1), cheek(-1)]],
    [finFaces, fins],
    ["whaleHideDeep", [cleft, mouth, ...sockets]],
    ["whaleBoneLight", [saddle, ...brows]],
]);
const body = partMeshes(1, [[bodyGeometry, paintedToon()]]);
const hoops = partMeshes(hoopStations.length, [[paint([[ribFaces, [hoopBelt]], ["whaleBone", [vertebra]], ["whaleBoneShade", [vertebraFoot]]]), paintedToon()]]);
const ribs = ribShapes.map(shape => partMeshes(cageX.length, [[paint([[ribFaces, [shape]]]), paintedToon()]]));
const leaves = partMeshes(4, [[paint([[leafFaces, [leafBody]], ["whaleBone", strakes], ["whaleBoneShade", [leafLip]]]), paintedToon()]]);
const broken = partMeshes(2, [[brokenShape(), paintedToon()]]);
const fluke = partMeshes(1, [[paint([[flukeFaces, lobes]]), paintedToon()]]);
const rims = {
    body: rimmed(body.meshes[0], [bodyShape, jaw, cheek(1), cheek(-1), peduncle, ...fins]),
    hoops: rimmed(hoops.meshes[0], [hoopBelt]),
    ribs: ribs.map((each, side) => rimmed(each.meshes[0], [ribShapes[side] ?? hoopBelt])),
    leaves: rimmed(leaves.meshes[0], [leafBody]),
    broken: rimmed(broken.meshes[0], [brokenWall, brokenShard]),
    fluke: rimmed(fluke.meshes[0], lobes),
};

// The glowing parts draw unlit, coloured per instance.
function glowing(geometry: BufferGeometry, count: number): InstancedMesh
{
    const mesh = new InstancedMesh(geometry, new MeshBasicMaterial(), count);
    mesh.count = 0;
    mesh.frustumCulled = false;
    for (let i = 0; i < count; i++) {mesh.setColorAt(i, new Color());}
    return mesh;
}
const seamGlow = glowing(merge([block(18, 0.75, 1.5, [0, caseBase + caseTall + 0.2, 0]), block(1.5, 4.5, 1.5, [8.25, caseBase + caseTall - 2.25, 0]), block(1.5, 4.5, 1.5, [-8.25, caseBase + caseTall - 2.25, 0])]), 2);
const sacGlow = glowing(new SphereGeometry(6.75, 12, 6).scale(1, 10.5 / 13.5, 1).translate(0, caseBase + 2.25, 0), 2);
const crownGlow = glowing(new SphereGeometry(3, 8, 4).scale(1, 0.75, 1).translate(0, caseBase + 7.5, 0), 2);
// A gap band: a ring round the body, lifted over the back to run between the cage's ribs.
const bandGlow = glowing(merge([
    new CylinderGeometry(18.6, 18.6, 1.5, 16, 1, true).rotateZ(Math.PI / 2).scale(1, squash, 1).deleteAttribute("uv"),
    ...[1, -1].map(side => arc(side, 19.95, 20.55, 0, (55 * Math.PI) / 180, 1.5, 1.5, 0, 5)),
]), 5);
const bandX = [13.5, 6, 0, -6, -13.5] as const;
// The heart: a wide flat violet pearl round a flatter white centre; it rises as the cage spreads.
const heartShell = glowing(new SphereGeometry(1, 12, 6).scale(9, 5.25, 7.5).translate(0, 14.25, 0), 1);
const heartCore = glowing(new SphereGeometry(1, 8, 4).scale(4.5, 2.25, 4.5).translate(0, 18.75, 0), 1);
const heartRise = 3;
const beadGlow = glowing(new SphereGeometry(3, 8, 4).scale(1, 0.75, 1), 3);
const eyeGlow = glowing(block(3, 2.25, 0.75, [0, 0, 0]), 2);
const bayRamp = (["carrierBayDim", "carrierBayWarm", "carrierBayHot", "carrierBayWhite"] as const).map(role => new Color(color(role)));
const dead = new Color(color("carrierBayDead"));
const violet = (["carrierCoreDim", "carrierCore", "carrierCoreBright", "carrierCoreHot"] as const).map(role => new Color(color(role)));
const amber = new Color(color("whaleEye"));
const white = new Color(color("shotEnemyCore"));
for (let i = 0; i < 2; i++) {eyeGlow.setColorAt(i, amber);}

/** The meshes that draw the hive whale; add them to the scene once. */
export const whaleMeshes = [
    ...body.meshes, ...hoops.meshes, ...ribs.flatMap(each => each.meshes), ...leaves.meshes, ...broken.meshes, ...fluke.meshes,
    rims.body, rims.hoops, ...rims.ribs, rims.leaves, rims.broken, rims.fluke,
    seamGlow, sacGlow, crownGlow, bandGlow, heartShell, heartCore, beadGlow, eyeGlow,
];
for (const mesh of whaleMeshes) {mesh.visible = false;}

// --- The fight ---------------------------------------------------------------------------------

function pod(): Pod
{
    const full = Math.round(podHp * enemyToughness());
    return { hp: full, full, t: -1, spores: 0, hatched: false, bloom: 9, flash: 0, puff: 0 };
}

const podsLeft = (state: Whale): number => state.pods.filter(each => each.hp > 0).length;
const phaseOf = (state: Whale): number => 2 - podsLeft(state);
const heartOpen = (state: Whale): boolean => state.cage >= 1;

// How far a live pod's case is split, 0 to 1, and whether it's fully open (and takes hits).
function caseOpen(each: Pod): number
{
    if (each.hp <= 0 || each.t < podTell) {return 0;}
    return Math.max(0, Math.min(1, (each.t - podTell) / podSplit, (podTell + 2 * podSplit + podOpen - each.t) / podSplit));
}

// The world point at its height under one of its own points, as it's posed now.
function partAt(state: Whale, x: number, y: number, z = 0): { x: number; y: number }
{
    const screen = onScreen(x, y, z, state.heading);
    const offset = screenOffsetToWorld(screen.x, screen.y);
    return { x: state.x + offset.x, y: state.y + offset.y };
}

// Where it swims next: across the view, easing into the edge, or yawing round at it.
function swim(state: Whale, dt: number): void
{
    if (state.entering)
    {
        state.cx += entering * dt;
        if (state.cx >= leftEnd) {Object.assign(state, { cx: leftEnd, entering: false, crossing: 0, slots: 0 });}
        return;
    }
    if (state.turn >= 0)
    {
        state.turn += dt;
        const t = Math.min(1, state.turn / yawSeconds);
        const eased = t * t * (3 - 2 * t);
        state.heading = state.dir > 0 ? Math.PI * eased : Math.PI * (1 - eased);
        return;
    }
    state.crossing += dt;
    const end = state.dir > 0 ? rightEnd : leftEnd;
    const left = Math.abs(end - state.cx);
    const pace = cruise * (rush[phaseOf(state)] ?? 1) * Math.max(0.3, Math.min(1, left / easeDistance));
    state.cx += Math.sign(end - state.cx) * Math.min(left, pace * dt);
    if (Math.abs(end - state.cx) < 0.01) {state.turn = 0;}
}

// Ends a turn: the heart coughs a half-ring at the ship, and a new crossing starts the other way.
function endTurn(state: Whale, ship: Ship, shoot: Shoot | null): void
{
    if (state.turn < turnSeconds) {return;}
    const at = partAt(state, 0, coreTop);
    const orbs = coughOrbs[phaseOf(state)] ?? 9;
    for (let i = 0; i < orbs && shoot; i++) {shoot(at.x, at.y, airAltitude, ship.x, ship.y, (i / (orbs - 1) - 0.5) * coughSpread, coughPace);}
    state.dir = -state.dir;
    state.heading = state.dir > 0 ? 0 : Math.PI;
    Object.assign(state, { turn: -1, crossing: 0, slots: 0, ringFired: false });
}

// The pods' slots in this crossing: the head pod's, then the tail pod's (only the first with both gone).
function startSlots(state: Whale): void
{
    const due = slotTimes.filter(time => state.crossing >= time).length;
    while (state.slots < due)
    {
        const slot = state.slots++;
        if (phaseOf(state) === 2 && slot > 0) {continue;}
        const each = state.pods[slot === 0 ? 1 : 0];
        if (each.t < 0) {Object.assign(each, { t: 0, spores: 0, hatched: false });}
    }
}

// A pod's turn: a live one tells, splits and blooms spores down the view; a husk flickers and hatches drones.
function runPod(state: Whale, i: number, dt: number, shoot: Shoot | null): void
{
    const each = state.pods[i];
    if (!each || each.t < 0) {return;}
    each.t += dt;
    each.bloom += dt;
    const x = podX[i] ?? 0;
    if (each.hp <= 0)
    {
        if (each.t < hatchAt) {return;}
        if (!each.hatched)
        {
            each.hatched = true;
            const at = partAt(state, x, caseBase);
            const from = worldToScreen(at.x, at.y, airAltitude);
            sendGroup("drone", hatchSize, 0, "line", false, { pattern: hatchPatterns[i] ?? "swoop", after: "attack", share: hatchShare, from });
        }
        each.t = -1;
        return;
    }
    const opened = podTell + podSplit;
    const orbs = sporeOrbs[Math.min(1, phaseOf(state))] ?? 7;
    while (each.spores < orbs && each.t >= opened + each.spores * sporeGap)
    {
        const at = partAt(state, x, podTop);
        const below = screenOffsetToWorld(0, 100);
        const spread = (each.spores / (orbs - 1) - 0.5) * 2 * sporeSpread;
        shoot?.(at.x, at.y, airAltitude, at.x + below.x, at.y + below.y, spread, sporePaces[each.spores % 2]);
        each.spores++;
        each.bloom = 0;
    }
    if (each.t >= opened + podOpen + podSplit) {each.t = -1;}
}

// The keel ripple: each bead in turn glows, then fires one orb at the ship; held while a pod tells
// and through a turn, when the hull hides the beads.
function ripple(state: Whale, ship: Ship, dt: number, shoot: Shoot | null): void
{
    if (ripplePaused(state)) {return;}
    const phase = phaseOf(state);
    if (state.ripple < 0)
    {
        state.reload -= dt;
        if (state.reload > 0) {return;}
        state.reload = (rippleEvery[phase] ?? 2) / enemyToughness();
        state.ripple = 0;
    }
    const order = rippleOrder[phase] ?? rippleOrder[0];
    const before = state.ripple;
    state.ripple += dt;
    order.forEach((bead, k) =>
    {
        const at = k * rippleGap + beadTell;
        if (before >= at || state.ripple < at) {return;}
        state.fired[bead] = state.age;
        const from = partAt(state, beadX[bead], beadY);
        shoot?.(from.x, from.y, airAltitude, ship.x, ship.y, 0, ripplePace);
    });
    if (state.ripple > (order.length - 1) * rippleGap + beadTell) {state.ripple = -1;}
}

// With both pods gone: once a crossing, the hoops light head to tail, then a ring of orbs from the heart.
function heartRing(state: Whale, ship: Ship, dt: number, shoot: Shoot | null): void
{
    if (phaseOf(state) < 2 || state.turn >= 0 || state.ringFired) {return;}
    if (state.ring < 0)
    {
        if (state.crossing >= ringAt) {state.ring = 0;}
        return;
    }
    state.ring += dt;
    if (state.ring < ringTell) {return;}
    const at = partAt(state, 0, coreTop);
    for (let i = 0; i < ringOrbs && shoot; i++) {shoot(at.x, at.y, airAltitude, ship.x, ship.y, (i / ringOrbs) * Math.PI * 2, ringPace);}
    Object.assign(state, { ring: -1, ringFired: true });
}

// A damaged pod smokes in wisps; a husk billows.
function smoke(state: Whale, dt: number): void
{
    state.pods.forEach((each, i) =>
    {
        each.flash = Math.max(0, each.flash - 1);
        if (each.hp > each.full / 2) {return;}
        each.puff -= dt;
        if (each.puff > 0) {return;}
        each.puff = trailGap(each.hp > 0 ? damagedSmokeEvery : smokeEvery);
        const at = partAt(state, podX[i] ?? 0, caseBase);
        trailSmoke(at.x, at.y, airAltitude + 6, each.hp > 0 ? 1 : 1.15);
    });
}

function update(ship: Ship, dt: number, shoot: Shoot | null): void
{
    const state = whale;
    if (!state || state.core.hp <= 0) {return;}
    Object.assign(state, { px: state.x, py: state.y });
    state.age += dt;
    state.core.flash = Math.max(0, state.core.flash - 1);
    state.cageFlash = Math.max(0, state.cageFlash - 1);
    swim(state, dt);
    const bob = bobHeight * Math.sin((state.age / bobSeconds) * Math.PI * 2);
    const at = screenToWorld(state.cx, state.row + bob + airAltitude);
    Object.assign(state, { x: at.x, y: at.y });
    if (state.entering) {Object.assign(state, { px: at.x, py: at.y });}
    smoke(state, dt);
    const spread = phaseOf(state) === 2 || state.turn >= flushSeconds;
    state.cage = Math.max(0, Math.min(1, state.cage + (spread ? 1 : -1) * (dt / cageSeconds)));
    if (state.entering) {return;}
    endTurn(state, ship, shoot);
    startSlots(state);
    for (let i = 0; i < state.pods.length; i++) {runPod(state, i, dt, shoot);}
    ripple(state, ship, dt, shoot);
    heartRing(state, ship, dt, shoot);
}

// The parts a bolt or rocket meets: the live pods and the heart.
function parts(state: Whale): { x: number; y: number; part: number }[]
{
    const found: { x: number; y: number; part: number }[] = [];
    state.pods.forEach((each, i) =>
    {
        if (each.hp > 0) {found.push({ ...partAt(state, podX[i] ?? 0, podTop), part: i });}
    });
    found.push({ ...partAt(state, 0, coreTop), part: -1 });
    return found;
}

// Takes hit points off a pod (or the heart, with `part` -1) and reports it; a shut case or cage only sparks.
function damage(state: Whale, part: number, amount: number): Hit
{
    const each = state.pods[part];
    const at = partAt(state, each ? podX[part] ?? 0 : 0, each ? podTop : coreTop);
    const hit = { kind: "whale", x: at.x, y: at.y, z: airAltitude, killed: false, points: 0, colours } as const;
    if (each)
    {
        each.flash = flashSteps;
        if (caseOpen(each) < 1) {return hit;}
        each.hp = Math.max(0, each.hp - amount);
        if (each.hp > 0) {return hit;}
        each.t = -1;
        return { ...hit, killed: true, points: podPoints, power: 2.5 };
    }
    // While a pod lives the heart holds at half.
    const floor = podsLeft(state) > 0 ? Math.ceil(state.core.full / 2) : 0;
    if (!heartOpen(state) || state.core.hp <= floor)
    {
        state.cageFlash = flashSteps;
        return hit;
    }
    state.core.hp = Math.max(floor, state.core.hp - amount);
    state.core.flash = flashSteps;
    if (state.core.hp > 0) {return hit;}
    return { ...hit, killed: true, points: corePoints, power: 3, boss: true };
}

function strike(x0: number, y0: number, x1: number, y1: number): Strike | null
{
    const state = whale;
    if (!state || state.core.hp <= 0 || state.entering) {return null;}
    let best: { along: number; part: number } | null = null;
    for (const each of parts(state))
    {
        const { along, distance } = closest(x0, y0, x1, y1, each.x, each.y);
        if (distance <= partRadius && (!best || along < best.along)) {best = { along, part: each.part };}
    }
    if (!best) {return null;}
    const { part: struck } = best;
    return { along: best.along, apply: () => damage(state, struck, 1) };
}

// The ship ramming its body hurts the ship; the whale shrugs it off.
function ram(x: number, y: number, reach: number): Hit | null
{
    const state = whale;
    if (!state || state.core.hp <= 0) {return null;}
    const touching = bodySpots.some(spot =>
    {
        const at = partAt(state, spot, 0);
        return Math.hypot(at.x - x, at.y - y) <= bodyRadius + reach;
    });
    return touching ? { kind: "whale", x, y, z: airAltitude, killed: false, points: 0, colours } : null;
}

function targets(): Target[]
{
    const state = whale;
    if (!state || state.core.hp <= 0 || state.entering) {return [];}
    return parts(state)
        .filter(each => each.part >= 0 ? caseOpen(state.pods[each.part] ?? pod()) >= 1 : heartOpen(state))
        .map(each => ({ kind: "whale", x: each.x, y: each.y, radius: partRadius, hurt: amount => damage(state, each.part, amount) }));
}

// --- Drawing -----------------------------------------------------------------------------------

const matrix = new Matrix4();
const part = new Matrix4();
const turn = new Matrix4();
const step = new Matrix4();
const position = new Vector3();
// Its body lies along the screen's x: the yaw a heading of 0 (screen right) has.
const yaw = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), Math.PI / 4);
const scale = new Vector3(u, h, u);
const shadowKeys: Record<number, object> = Object.fromEntries(shadowSpots.map(spot => [spot, {}]));
const flukeTip = 18;
const flukeSwing = 4.5;
const flukeSeconds = 2.8;
const noseDip = 2.25;
const breathSeconds = 2.4;
const breathCross = 1.8;

// `base` moved by (x, y, z) in its own pixels, then turned by `then` if given.
function offset(base: Matrix4, x: number, y: number, z: number, then?: Matrix4): Matrix4
{
    part.makeTranslation(x, y, z).premultiply(base);
    return then ? part.multiply(then) : part;
}

// How much a hoop at `x` has swelled, 0 to 1.5 in texel steps: a crest runs along the body
// towards the pod that opens next, rising fast and settling slowly behind it.
function breath(state: Whale, x: number): number
{
    const towardsHead = state.turn >= 0 || state.crossing < slotTimes[0] || state.crossing >= slotTimes[1] + podTell + podSplit + podOpen;
    const sign = towardsHead ? 1 : -1;
    const run = ((state.age % breathSeconds) / breathCross) * 150 - 75;
    const passed = run - sign * x;
    const swell = passed < -8 || passed > 24 ? 0 : passed < 0 ? 1 + passed / 8 : 1 - passed / 24;
    return snapStep(1.5 * swell);
}

// The seam's colour: dim while shut, blinking faster over the tell, a hot flash at its end; a
// husk's fracture flickers before it hatches.
function seamColour(each: Pod): Color
{
    if (each.hp <= 0) {return each.t >= 0 && Math.floor(each.t * 20) % 2 === 0 ? bayRamp[2] ?? dead : dead;}
    if (each.flash > 0) {return bayRamp[3] ?? dead;}
    if (each.t < 0 || each.t >= podTell) {return bayRamp[0] ?? dead;}
    if (each.t > podTell - 0.1) {return bayRamp[3] ?? dead;}
    const t = each.t;
    const cycles = 3 * t + ((8 - 3) * t * t) / (2 * podTell);
    return bayRamp[Math.floor(cycles * 2) % 2 === 0 ? 2 : 0] ?? dead;
}

// One pod: its case leaves rolling open on their outer edges (or the torn husk), its seam, sac and crown.
function drawPod(state: Whale, i: number, counts: Record<"leaves" | "broken" | "seams" | "sacs", number>): void
{
    const each = state.pods[i];
    if (!each) {return;}
    const x = podX[i] ?? 0;
    if (each.hp <= 0)
    {
        broken.meshes[0]?.setMatrixAt(counts.broken++, offset(matrix, x, 0, 0));
        seamGlow.setMatrixAt(counts.seams, offset(matrix, x, -caseTall + 1.5, 0));
        seamGlow.setColorAt(counts.seams++, seamColour(each));
        return;
    }
    const open = caseOpen(each);
    const roll = (60 * Math.PI) / 180 * open;
    const out = snapStep(3 * open);
    const drop = snapStep(leafDrop * open);
    for (const side of [1, -1])
    {
        const leaf = offset(matrix, x, 0, 0, turn.makeRotationY(side > 0 ? 0 : Math.PI));
        leaf.multiply(step.makeTranslation(0, leafHinge[0] - drop, leafHinge[1] + out)).multiply(turn.makeRotationX(roll)).multiply(step.makeTranslation(0, -leafHinge[0], -leafHinge[1]));
        leaves.meshes[0]?.setMatrixAt(counts.leaves, leaf);
        leaves.flashes.setX(counts.leaves++, each.flash > 0 ? 1 : 0);
    }
    if (open <= 0)
    {
        seamGlow.setMatrixAt(counts.seams, offset(matrix, x, 0, 0));
        seamGlow.setColorAt(counts.seams++, seamColour(each));
    }
    if (open > 0) {drawSac(each, x, open, counts.sacs++);}
}

// An open pod's sac, rising as the case splits, its crown pulsing with each spore.
function drawSac(each: Pod, x: number, open: number, i: number): void
{
    const rise = snapStep(3 * open);
    sacGlow.setMatrixAt(i, offset(matrix, x, rise, 0));
    sacGlow.setColorAt(i, violet[each.flash > 0 ? 3 : 1] ?? dead);
    crownGlow.setMatrixAt(i, offset(matrix, x, rise, 0));
    crownGlow.setColorAt(i, violet[each.bloom < 0.06 || each.flash > 0 ? 3 : 2] ?? dead);
}

// The cage's ribs rolling apart, head pair first, and the heart under them.
function drawCage(state: Whale): void
{
    const lead = ribStagger / cageSeconds;
    cageX.forEach((x, k) =>
    {
        const open = Math.max(0, Math.min(1, (state.cage * (1 + lead * (cageX.length - 1)) - lead * k)));
        const eased = open * open * (3 - 2 * open);
        ribs.forEach((each, i) =>
        {
            each.meshes[0]?.setMatrixAt(k, offset(matrix, x, 0, 0, turn.makeRotationX((i === 0 ? 1 : -1) * ribSpread * eased)));
            each.flashes.setX(k, state.cageFlash > 0 ? 1 : 0);
        });
    });
    const coughing = state.turn >= turnSeconds - coughTell;
    const [shell, centre] = !heartOpen(state) ? [violet[0], violet[0]] : state.core.flash > 0 || coughing ? [white, white] : [violet[1], violet[2]];
    const ringing = state.ring >= 0;
    const up = Math.max(0, Math.min(1, state.cage * 2 - 1));
    const lift = offset(matrix, 0, snapStep(heartRise * up * up * (3 - 2 * up)), 0);
    heartShell.setMatrixAt(0, lift);
    heartShell.setColorAt(0, shell ?? dead);
    heartCore.setMatrixAt(0, lift);
    heartCore.setColorAt(0, (ringing ? white : centre) ?? dead);
}

// The bands in the hoop gaps: a crimson flush head to tail before the cage spreads; with both pods
// gone, a violet chase before a ring. Only lit bands draw.
function drawBands(state: Whale): void
{
    let lit = 0;
    const flush = state.turn >= 0 && state.turn < flushSeconds ? (state.turn / flushSeconds) * (bandX.length + 2) : -1;
    const chase = state.ring >= 0 ? (state.ring / ringTell) * bandX.length : -1;
    bandX.forEach((x, i) =>
    {
        let tone: Color | undefined;
        if (flush >= 0)
        {
            const behind = flush - i;
            tone = behind >= 0 && behind < 3 ? bayRamp[3 - Math.floor(behind)] : undefined;
        }
        else if (chase >= i) {tone = violet[chase - i < 1 ? 3 : 1];}
        if (!tone) {return;}
        bandGlow.setMatrixAt(lit, offset(matrix, x, 0, 0));
        bandGlow.setColorAt(lit++, tone);
    });
    bandGlow.count = lit;
}

// The keel beads: dim, charging through the violet ramp before they fire, white as they do.
function beadColour(state: Whale, bead: number): Color
{
    if (state.age - (state.fired[bead] ?? -1) < beadFlash) {return white;}
    if (state.ripple < 0 || ripplePaused(state)) {return violet[0] ?? dead;}
    const order = rippleOrder[phaseOf(state)] ?? rippleOrder[0];
    const k = order.findIndex((each, n) => each === bead && state.ripple < n * rippleGap + beadTell);
    if (k < 0) {return violet[0] ?? dead;}
    const charge = (state.ripple - k * rippleGap) / beadTell;
    return charge < 0 ? violet[0] ?? dead : violet[Math.min(3, 1 + Math.floor(charge * 3))] ?? dead;
}

// Poses the whale `blend` through the last step, with blob shadows under it.
function draw(blend: number, shadows: AirShadow[]): void
{
    const state = whale?.core.hp ? whale : null;
    for (const mesh of whaleMeshes) {mesh.visible = state !== null;}
    if (!state) {return;}
    const [x, y] = [state.px + (state.x - state.px) * blend, state.py + (state.y - state.py) * blend];
    aimRims();
    snapToView(toScene(x, y, airAltitude, position));
    matrix.compose(position, yaw, scale).multiply(turn.makeRotationY(-state.heading));
    // The nose dips a little through the middle of a turn.
    const dip = state.turn >= 0 ? Math.sin(Math.PI * Math.min(1, state.turn / yawSeconds)) : 0;
    matrix.multiply(turn.makeRotationZ(-Math.atan2(snapStep(noseDip * dip), 63)));
    for (const spot of shadowSpots)
    {
        const screen = onScreen(spot, 0, 0, state.heading);
        const at = screenOffsetToWorld(screen.x, screen.y);
        shadows.push({ x: x + at.x, y: y + at.y, radius: shadowRadius, key: shadowKeys[spot] ?? state });
    }
    body.meshes[0]?.setMatrixAt(0, matrix);
    hoopStations.forEach(([hx, tall, deep, wide], i) =>
    {
        const swell = breath(state, hx);
        hoops.meshes[0]?.setMatrixAt(i, offset(matrix, hx, 0, 0, turn.makeScale(wide / 4.5, (tall + swell) / hoopOuter, (deep + 2 * swell) / hoopOuter)));
    });
    const sweep = snapStep(flukeSwing * Math.sin(((state.age - 0.4) / flukeSeconds) * Math.PI * 2));
    fluke.meshes[0]?.setMatrixAt(0, offset(matrix, flukePivot, 0, 0, turn.makeRotationZ(sweep / flukeTip)).multiply(step.makeTranslation(-flukePivot, 0, 0)));
    const counts = { leaves: 0, broken: 0, seams: 0, sacs: 0 };
    drawPod(state, 0, counts);
    drawPod(state, 1, counts);
    drawCage(state);
    drawBands(state);
    beadX.forEach((bx, b) =>
    {
        beadGlow.setMatrixAt(b, offset(matrix, bx, beadY, 0));
        beadGlow.setColorAt(b, beadColour(state, b));
    });
    [-1, 1].forEach((side, e) => eyeGlow.setMatrixAt(e, offset(matrix, eyeAt[0], eyeAt[1], side * eyeAt[2], turn.makeRotationY(side * eyeTurn)).multiply(step.makeTranslation(0, 0, side * 1.125))));
    const drawn: [InstancedMesh | undefined, number][] = [
        [body.meshes[0], 1], [rims.body, 1], [hoops.meshes[0], hoopStations.length], [rims.hoops, hoopStations.length],
        ...ribs.map(each => [each.meshes[0], cageX.length] as [InstancedMesh | undefined, number]), ...rims.ribs.map(rim => [rim, cageX.length] as [InstancedMesh, number]),
        [leaves.meshes[0], counts.leaves], [rims.leaves, counts.leaves], [broken.meshes[0], counts.broken], [rims.broken, counts.broken], [fluke.meshes[0], 1], [rims.fluke, 1],
        [seamGlow, counts.seams], [sacGlow, counts.sacs], [crownGlow, counts.sacs], [bandGlow, bandGlow.count], [heartShell, 1], [heartCore, 1], [beadGlow, 3], [eyeGlow, 2],
    ];
    for (const [mesh, count] of drawn)
    {
        if (!mesh) {continue;}
        mesh.count = count;
        mesh.instanceMatrix.needsUpdate = true;
        if (mesh.instanceColor) {mesh.instanceColor.needsUpdate = true;}
    }
    for (const each of [hoops, ...ribs, leaves, broken, fluke, body]) {each.flashes.needsUpdate = true;}
}

/** Moves the whale's swimming line down the view (game pixels), for the field guide's letterbox. */
export function setWhaleRow(row: number): void
{
    if (whale) {whale.row = row;}
}

/** Where the whale is, or null when it isn't up, for the field guide's checks. */
export function whaleAt(): { x: number; y: number } | null
{
    return whale && whale.core.hp > 0 ? { x: whale.x, y: whale.y } : null;
}

/** Stage 5's boss: a hive whale whose pods, open only in their turn, and then its heart must be shot out. */
export const whaleBoss: Boss = {
    name: "HIVE WHALE",
    enter: () =>
    {
        const at = screenToWorld(enterFrom, swimY + airAltitude);
        const full = Math.round(coreHp * enemyToughness());
        whale = {
            x: at.x, y: at.y, px: at.x, py: at.y, age: 0, cx: enterFrom, dir: 1, entering: true, row: swimY, heading: 0, turn: -1, crossing: 0, slots: 0,
            pods: [pod(), pod()], core: { hp: full, full, flash: 0 }, cage: 0, cageFlash: 0,
            reload: rippleEvery[0], ripple: -1, fired: [-1, -1, -1], ring: -1, ringFired: false,
        };
    },
    left: () => whale ? whale.core.hp > 0 ? 1 : 0 : 1,
    health: () =>
    {
        if (!whale) {return 1;}
        const { pods, core } = whale;
        return (pods[0].hp + pods[1].hp + core.hp) / (pods[0].full + pods[1].full + core.full);
    },
    update: (ship, dt, shoot) => { update(ship, dt, shoot); },
    strike,
    ram,
    targets,
    draw,
    save: () => structuredClone(whale),
    restore: saved => { whale = structuredClone(saved as Whale | null) ?? null; },
    clear: () => { whale = null; },
};

