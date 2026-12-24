// The shared high score's client: every request to the scores service (Topten) goes through here.
// The service's address is a build setting, VITE_SCORES_URL; without it nothing here makes a
// request, so the double-click build stays offline. A run that a player starts asks for a run
// token in the background; game over keeps the run's claim (score, kills, whole seconds) for the
// initials screen to send. Requests time out quickly and never throw: a failure only means no
// online board. Starting another run, or a check hook or saved scene changing this one, drops the
// token, and a late answer for an earlier run is ignored.

declare global
{
    interface ImportMetaEnv {
        readonly VITE_SCORES_URL?: string;
    }
    interface ImportMeta {
        readonly env: ImportMetaEnv;
    }
}

/** One place on a board: the player's rank, initials, score and when it was set (ms since 1970). */
export interface Standing {
    rank: number;
    name: string;
    score: number;
    at: number;
}

/** A board: its top 10, and this player's best run on it (null if none). */
export interface Board {
    top: Standing[];
    you: Standing | null;
}

/** How sending a score went: on the board, initials refused, or any other failure. */
export type SendResult = { kind: "sent"; you: Standing } | { kind: "bad_name" } | { kind: "failed" };

/** A finished run's claim, as the service checks it. */
interface Claim {
    score: number;
    kills: number;
    seconds: number;
}

// The board's id stays "starwake" even if the game is renamed, so the board survives. Raise the
// season, in Topten first, when a balance change makes old scores unfair.
const gameId = "starwake";
const season = 1;
const playerKey = "starwake.player";
const timeout = 4000;
const baseUrl = (import.meta.env.VITE_SCORES_URL ?? "").replace(/\/+$/, "");
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

// Counts runs, so an answer arriving after its run was dropped finds a newer number and is ignored.
let run = 0;
let token: string | null = null;
let claim: Claim | null = null;
let player: string | null = null;

/** Whether this build talks to a scores service at all. */
export function scoresEnabled(): boolean
{
    return baseUrl !== "";
}

/** Asks for a token for the run a player just started, dropping any earlier one. */
export function requestRunToken(): void
{
    dropRunToken();
    if (!scoresEnabled()) {return;}
    const asked = run;
    void request("/v1/runs", { method: "POST", body: { game: gameId, season } }).then(answer =>
    {
        const value = answer?.body["token"];
        if (asked === run && answer?.status === 201 && typeof value === "string") {token = value;}
    });
}

/** Forgets the run's token and claim: it won't be sent. */
export function dropRunToken(): void
{
    run++;
    token = null;
    claim = null;
}

/** Whether the run has its token, so it may count for the board. */
export function hasRunToken(): boolean
{
    return token !== null;
}

/** Keeps a run that ended in game over for sending, if it has a token and scored. */
export function finishRun(score: number, kills: number, seconds: number): void
{
    claim = token !== null && score > 0 ? { score, kills, seconds: Math.floor(seconds) } : null;
}

/** Whether the run that just ended can go on the board. */
export function canSendScore(): boolean
{
    return token !== null && claim !== null;
}

/** Sends the finished run under these initials; sending it again after a lost answer is safe. */
export async function sendScore(name: string): Promise<SendResult>
{
    if (token === null || claim === null) {return { kind: "failed" };}
    const answer = await request("/v1/scores", { method: "POST", body: { token, player: playerId(), name, ...claim } });
    if (answer?.body["error"] === "bad_name") {return { kind: "bad_name" };}
    const you = answer && (answer.status === 200 || answer.status === 201) ? asStanding(answer.body["you"]) : null;
    return you ? { kind: "sent", you } : { kind: "failed" };
}

/** Loads the current season's board with this player's best run; null if the service isn't there. A player who has never sent a score has no id yet and asks without one. */
export async function loadBoard(): Promise<Board | null>
{
    if (!scoresEnabled()) {return null;}
    const answer = await request(`/v1/boards/${gameId}?season=${String(season)}`, { method: "GET", player: storedPlayerId() ?? undefined });
    if (answer?.status !== 200 || !Array.isArray(answer.body["top"])) {return null;}
    const top = answer.body["top"].map(asStanding);
    if (top.some(entry => entry === null)) {return null;}
    return { top: top.filter(entry => entry !== null), you: asStanding(answer.body["you"]) };
}

// One request with a short timeout; null for no answer, an answer that isn't a JSON object, or any failure.
async function request(path: string, options: { method: "GET" | "POST"; body?: object; player?: string }): Promise<{ status: number; body: Record<string, unknown> } | null>
{
    const headers: Record<string, string> = {};
    if (options.body) {headers["Content-Type"] = "application/json";}
    if (options.player) {headers["Topten-Player"] = options.player;}
    try
    {
        const response = await fetch(baseUrl + path, { method: options.method, headers, body: options.body ? JSON.stringify(options.body) : undefined, signal: AbortSignal.timeout(timeout) });
        const body: unknown = await response.json();
        return isRecord(body) ? { status: response.status, body } : null;
    }
    catch
    {
        return null;
    }
}

function isRecord(value: unknown): value is Record<string, unknown>
{
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

function asStanding(value: unknown): Standing | null
{
    if (!isRecord(value)) {return null;}
    const { rank, name, score, at } = value;
    if (typeof rank !== "number" || typeof name !== "string" || typeof score !== "number" || typeof at !== "number") {return null;}
    return { rank, name, score, at };
}

// The player's id: a random UUID kept in storage, guarded like the high score, made when a score
// is first sent. It works like a password for posting as this player, so it is never shown or logged.
function playerId(): string
{
    const kept = storedPlayerId();
    if (kept) {return kept;}
    player = randomId();
    try
    {
        localStorage.setItem(playerKey, player);
    }
    catch
    {
        // Session only.
    }
    return player;
}

// The id this player already has, or null if they have never sent a score.
function storedPlayerId(): string | null
{
    if (player) {return player;}
    try
    {
        const kept = localStorage.getItem(playerKey);
        if (kept && uuidPattern.test(kept)) {return player = kept;}
    }
    catch
    {
        // Session only.
    }
    return null;
}

// A version 4 UUID from the browser's randomness; randomUUID needs a secure context, this doesn't.
function randomId(): string
{
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40;
    bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
    const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, "0")).join("");
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
