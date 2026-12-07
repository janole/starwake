import { avenuePitch, cellTiles, hash, settlementCentre } from "./world.ts";

// Lines across the in-between land from one settlement to the next: roads, rail lines and
// pipelines. Each pair of neighbouring cells with settlements in both may be joined. A line leaves
// one settlement along the avenue nearest its centre, runs straight to near the cells' shared
// border, steps across to the other settlement's avenue there and runs on into it, so its legs
// follow the tile grid. Lines only show outside settlements; inside, the streets take over.

/** What a corridor carries. */
export type Line = "road" | "rail" | "pipeline";

/** A line on one tile, and the sides it leaves the tile by. */
export interface LineTile {
    line: Line;
    xMinus: boolean;
    xPlus: boolean;
    yMinus: boolean;
    yPlus: boolean;
}

// A line's corners in tile coordinates; each leg between two corners runs along x or along y.
interface Path {
    line: Line;
    corners: (readonly [number, number])[];
}

// What a joined pair of settlements gets, as cumulative shares: each line with its offset across
// from the avenue in tiles. A pipeline beside a road or rail keeps a few tiles off it.
const lineSets: readonly (readonly [number, readonly (readonly [Line, number])[]])[] = [
    [0.35, [["road", 0], ["pipeline", 3]]],
    [0.6, [["rail", 0], ["pipeline", -3]]],
    [0.8, [["road", 0]]],
    [1, [["pipeline", 0]]],
];
const joinedShare = 0.8;
// The step across lies this many tiles either side of the cells' shared border.
const stepJitter = 8;

// The lines joining the settlement in cell (cx, cy) to the one in the next cell along x or along y.
function edgePaths(cx: number, cy: number, alongX: boolean): Path[]
{
    const salt = alongX ? 40 : 44;
    const a = settlementCentre(cx, cy);
    const b = alongX ? settlementCentre(cx + 1, cy) : settlementCentre(cx, cy + 1);
    if (!a || !b || hash(cx, cy, salt) > joinedShare) {return [];}
    // In the edge's own frame: u runs from one settlement to the other, v across.
    const [ua, va, ub, vb] = alongX ? [a.x, a.y, b.x, b.y] : [a.y, a.x, b.y, b.x];
    // Each end takes one of the three avenues nearest its settlement's centre.
    const [rowA, rowB] = [(Math.round(va / avenuePitch) + Math.floor(hash(cx, cy, salt + 3) * 3) - 1) * avenuePitch, (Math.round(vb / avenuePitch) + Math.floor(hash(cx, cy, salt + 4) * 3) - 1) * avenuePitch];
    const step = ((alongX ? cx : cy) + 1) * cellTiles + Math.round((hash(cx, cy, salt + 1) * 2 - 1) * stepJitter);
    const turn = Math.sign(rowB - rowA);
    const roll = hash(cx, cy, salt + 2);
    const set = lineSets.find(([upTo]) => roll < upTo)?.[1] ?? [];
    return set.map(([line, offset]) =>
    {
        // A line beside another moves its step by the same offset, to the inside of the turn, so
        // the two stay parallel and never cross.
        const across = turn === 0 ? offset : -offset * turn;
        const corners = [[Math.floor(ua), rowA + across], [step + offset, rowA + across], [step + offset, rowB + across], [Math.floor(ub), rowB + across]] as const;
        return { line, corners: alongX ? [...corners] : corners.map(([u, v]) => [v, u] as const) };
    });
}

// Every line that might cross a tile: those of the cell edges whose span holds it.
function pathsNear(x: number, y: number): Path[]
{
    const [cx, cy] = [Math.floor(x / cellTiles), Math.floor(y / cellTiles)];
    return [...edgePaths(cx - 1, cy, true), ...edgePaths(cx, cy, true), ...edgePaths(cx, cy - 1, false), ...edgePaths(cx, cy, false)];
}

// Whether a path's legs come within `margin` tiles of the rectangle from (x0, y0) to (x1, y1).
function pathNear(path: Path, x0: number, y0: number, x1: number, y1: number, margin: number): boolean
{
    for (let i = 1; i < path.corners.length; i++)
    {
        const [ax, ay] = path.corners[i - 1] ?? [0, 0];
        const [bx, by] = path.corners[i] ?? [0, 0];
        if (Math.max(ax, bx) >= x0 - margin && Math.min(ax, bx) <= x1 + margin && Math.max(ay, by) >= y0 - margin && Math.min(ay, by) <= y1 + margin) {return true;}
    }
    return false;
}

/** The lines on a tile, each with the sides it leaves by (settlement tiles included: callers skip those). */
export function linesAt(x: number, y: number): LineTile[]
{
    const found: LineTile[] = [];
    for (const path of pathsNear(x, y))
    {
        const on = (tx: number, ty: number): boolean => pathNear(path, tx, ty, tx, ty, 0);
        if (!on(x, y)) {continue;}
        found.push({ line: path.line, xMinus: on(x - 1, y), xPlus: on(x + 1, y), yMinus: on(x, y - 1), yPlus: on(x, y + 1) });
    }
    return found;
}

/** Whether any line comes within `margin` tiles of the tiles from (x0, y0) to (x1, y1), corners included. */
export function nearLine(x0: number, y0: number, x1: number, y1: number, margin: number): boolean
{
    return pathsNear(x0, y0).some(path => pathNear(path, x0, y0, x1, y1, margin)) || pathsNear(x1, y1).some(path => pathNear(path, x0, y0, x1, y1, margin));
}
