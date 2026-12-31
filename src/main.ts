import { aimTrackOn, setAimTrack } from "./aim.ts";
import type { AirShadow } from "./air-shadows.ts";
import { airShadowMesh, drawAirShadows } from "./air-shadows.ts";
import { moveAtmosphere } from "./atmosphere.ts";
import { audioState, play, setAudioQuiet, setEffectsOff, toggleMute } from "./audio.ts";
import { updateBossShadow } from "./boss-shadow.ts";
import { bossPhase } from "./bosses.ts";
import { bugMeshes, bugNear, bugsInView, bugTargets, clearBugs, drawBugs, strikeBugs, updateBugs } from "./bugs.ts";
import { animateWater } from "./canal.ts";
import { carrierMeshes } from "./carrier.ts";
import { stateChecksum } from "./checksum.ts";
import type { SceneClock } from "./clock.ts";
import { advanceClock, clock, setClock } from "./clock.ts";
import type { AirSpot } from "./clouds.ts";
import { markAir, updateClouds } from "./clouds.ts";
import { clearCrates, crateCount, crateMeshes, drawCrates, dropCrate, updateCrates } from "./crates.ts";
import { crawlerMeshes } from "./crawler.ts";
import { drawCreatures } from "./creatures.ts";
import type { Effect } from "./effects.ts";
import { effectNames, effects } from "./effects.ts";
import type { AirKind, EnemyKind, EnemyPose, Hit } from "./enemies.ts";
import { airTargets, clearEnemies, drawEnemies, enemiesInView, enemyCount, enemyMeshes, incomingDrones, ram, sendGroup, setSpawning, spawnEnemy, strike, threatPull, updateEnemies } from "./enemies.ts";
import type { Target } from "./enemy-parts.ts";
import { nearest, setEnemyToughness } from "./enemy-parts.ts";
import { clearEnemyShots, drawEnemyShots, enemyShotCount, enemyShotMeshes, fireAt, stopEnemyShots, strikeTarget, updateEnemyShots } from "./enemy-shots.ts";
import { atan2, cos, sin } from "./exact.ts";
import { debrisCount, drawExplosions, explode, explosionCount, explosionMeshes, particleCount, restoreExplosions, sparks, splat, updateExplosions } from "./explosions.ts";
import { setTube, stageToFrame } from "./fill.ts";
import type { Velocity, View } from "./flight.ts";
import { bodyOffset, fly, follow, keepInView, reframe, ride, slide } from "./flight.ts";
import type { Phase, RunState } from "./game.ts";
import { addBonus, addKill, canLeaveGameOver, currentPhase, damage, deaths, endReplay, enterGuide, fullShield, graceLeft, highScore, isInvulnerable, isNewHighScore, kills, leaveGameOver, leaveGuide, lives, pause, quitToTitle, refillShield, runSeconds, runState, score, setInvulnerable, shield, startRun, switchPhase, threatLevel, togglePause, updateRun, updateThreat } from "./game.ts";
import { chunkCount, rebuildGround, updateGround } from "./ground.ts";
import type { GuideEntry, Subject } from "./guide.ts";
import { browseGuide, guideAge, guideCurtain, guideEntries, guideEntry, guideIndex, narrationAt, openGuide, replayGuide, titleShown, updateGuide } from "./guide.ts";
import { gunshipSpots } from "./gunships.ts";
import { updateHaze } from "./haze.ts";
import type { FilmPanel, HudLine, HudState } from "./hud.ts";
import { drawHud, popup, popupCount, restorePopups, tapAt } from "./hud.ts";
import type { Action } from "./input.ts";
import { backspace, clearInput, isHeld, isTyping, setTyping, takePress, takeTyped } from "./input.ts";
import { advanceIntro, endIntro, introCurtain, introLines, introPlaying, introShadow, introTube } from "./intro.ts";
import type { FrameShape, WorldPoint } from "./iso.ts";
import { applyFrame, camera, frameShape, frameWidth, isPortrait, screenOffsetToWorld, setCamera, shake, stopShake, viewHeight, viewWidth, worldToScreen } from "./iso.ts";
import { animateKit } from "./kit.ts";
import type { Credit, Link, TopLine } from "./legend.ts";
import { linkAt } from "./legend.ts";
import type { GameMode } from "./mode.ts";
import { cycleGameMode, gameMode, isExploring, setGameMode } from "./mode.ts";
import { followThreat, gameOverSting, musicState, scheduleMusic, setBossMusic, stageClearSting } from "./music.ts";
import { clearLock, trackNose } from "./nose.ts";
import type { PlaybackResult } from "./playback.ts";
import { Playback } from "./playback.ts";
import { resetStreams, seeded } from "./random.ts";
import type { StepInput } from "./recording.ts";
import { Recorder, recordingSteps, roundSteering } from "./recording.ts";
import type { Fit, FrameStats, RenderScale } from "./renderer.ts";
import { canvas, fitState, frameStats, nextRenderScale, render, renderScaleState, resize, scene, setFit, setRenderScale } from "./renderer.ts";
import { clearRockets, drawRockets, fireRockets, rackAlarm, refillRockets, rocketAmmo, rocketCount, rocketMeshes, startRockets, updateRockets } from "./rockets.ts";
import type { ScoreboardState } from "./scoreboard.ts";
import { changePicked, closeScoreboard, confirmName, deletePicked, movePicked, openScoreboard, pickedName, scoreboardHoldsEnter, scoreboardLines, scoreboardState, settleScoreboard, skipName, typePicked } from "./scoreboard.ts";
import type { Standing } from "./scores.ts";
import { canSendScore, dropRunToken, finishRun, hasRunToken, keepRecording, loadBoard, loadRecording, requestRunToken, scoresEnabled, sendScore } from "./scores.ts";
import { autoScrollEnabled, setAutoScroll } from "./scroll.ts";
import type { SelfCheck } from "./self-check.ts";
import { selfCheck } from "./self-check.ts";
import { serpentMeshes } from "./serpent.ts";
import type { Ship } from "./ship.ts";
import { buildShip, flashShip, heatWings, poseShip } from "./ship.ts";
import { clearShots, drawShots, gunHeat, shotCount, shotMeshes, strikeBolts, updateShots } from "./shots.ts";
import { updateSilhouettes } from "./silhouette.ts";
import { updateSmoke } from "./smoke.ts";
import type { Scene } from "./snapshot.ts";
import { download, restoreScene, saveScene, screenshot } from "./snapshot.ts";
import { pushOut, shipReach, shotStop } from "./solids.ts";
import { allBosses, beatenBoss, bossBar, bossFight, bossWarning, coursePoint, stageBoss, stageCurtain, stageLegs, stageLevel, stageMessages, stageResting, stageToughness, startStage, updateStage } from "./stage.ts";
import { firingTurnRate, setStrafe, strafeOn, toggleStrafe } from "./strafe.ts";
import { reframeStudio, stageSubject, stepStudio, subjectFocus, subjectsInView } from "./studio.ts";
import type { TiltSetting } from "./tilt.ts";
import { focusTilt, tilt } from "./tilt.ts";
import { advanceTitleBoard, chooseRun, chosenRun, closeTitleBoard, hasTitleBoard, loadTitleBoard, moveChosen, openTitleBoard, tellTitleBoard, titleBoardLines, titleBoardOpen, titleBoardShown, titleNotice } from "./title-board.ts";
import type { LoadedRun } from "./title-run.ts";
import { cutCurtain, cutSteps, dropTitleRun, runCredit, titleRun } from "./title-run.ts";
import { advanceTour, stopTour, tourCurtain, tourVelocity } from "./title-tour.ts";
import { touchControls } from "./touch.ts";
import { drawTraffic } from "./traffic.ts";
import { clearTurrets, drawTurrets, strikeTurrets, turretMeshes, turretNear, turretsInView, turretTargets, updateTurrets } from "./turrets.ts";
import { changeSpeed, setWatched, watchBar, watchedRun, watchSpeed } from "./watch.ts";
import { whaleMeshes } from "./whale.ts";
import { airAltitude, zoneAt } from "./world.ts";

// The game's heart: each drawn frame runs as many fixed 60 Hz simulation steps as the time since
// the last frame holds, then draws the scene blended between the last two steps. A step moves the
// ship, its bolts, the enemies and their orbs and resolves every hit; a kill or a hit on the ship
// freezes a few steps (hit-stop) and shakes the view. Behind the title the hidden ship drifts so
// the world scrolls by. `window.starwake` at the bottom is the one global, for the checks.

const ship: Ship = { x: 0, y: 0, altitude: airAltitude, angle: -Math.PI / 2, bank: 0, bankRate: 0 };
const velocity: Velocity = { x: 0, y: 0 };
// The view's own velocity while the ship rides it (see aim.ts), else null; `velocity` is then relative to it.
let carry: Velocity | null = null;
const view: View = { scrollX: 0, scrollY: 0, scrollVelocity: { x: 0, y: 0 }, courseTime: 0, followX: 0, followY: 0, threatX: 0, threatY: 0 };
const model = buildShip();
scene.add(model, airShadowMesh, ...shotMeshes, ...rocketMeshes, ...crateMeshes, ...enemyMeshes, ...enemyShotMeshes, ...turretMeshes, ...bugMeshes, ...explosionMeshes, ...carrierMeshes, ...serpentMeshes, ...crawlerMeshes, ...whaleMeshes);
markAir("ship", [model, ...shotMeshes, ...rocketMeshes, ...crateMeshes]);
markAir("enemy", [...enemyMeshes, ...enemyShotMeshes, ...carrierMeshes, ...serpentMeshes, ...crawlerMeshes, ...whaleMeshes]);

const step = 1 / 60;
// The checks can't hold keys during a step, so they fire through this.
let firingHook = false;
// A press of Z (or the checks' hook) waiting for the next step to launch a rocket pair.
let rocketPressed = false;
// A rocket burst shakes the view a little, and the rack flashes this many times a second when empty.
const blastShake = 2;
const alarmBlink = 8;
// A kill freezes the simulation for a few steps (hit-stop) and shakes the view by a few texels,
// more for a bigger blast (a gunship's).
const killFreeze = 3;
const killShake = 3;
// Turret orbs climb from the roofs slower than the drones' fly, and bug venom as slowly.
const turretOrbSpeed = 70;
// A boss beaten: a long hit-stop and the hardest shake, then a chain of big blasts this far apart
// round where its last part went down, each shaking the view again.
const defeatFreeze = 18;
const defeatShake = 10;
const defeatBlasts = 6;
const defeatEvery = 0.16;
const defeatSpread = 1.2;
const defeatPower = 2.5;
const defeatRandom = seeded(733);
// Where the boss's last part went down, and the blasts of its chain still to come.
let bossDown: Hit | null = null;
const defeat = { left: 0, next: 0 };
// Kills this run by kind, for the checks.
const killsByKind: Record<EnemyKind, number> = { drone: 0, gunship: 0, turret: 0, bug: 0, carrier: 0, serpent: 0, crawler: 0, whale: 0 };
let frozen = 0;
// The recorder of the stage run being played, the last one that ended in game over, and the
// playback that steers in the player's place.
let recorder: Recorder | null = null;
let recording: Uint8Array<ArrayBuffer> | null = null;
let playback: Playback | null = null;
// The run playing behind the title: its playback, and the frame and screen it is at, which stand in
// for the title's own only while it steps. `age` counts its steps, and `after` those since it ended.
interface TitleReplay {
    run: Standing;
    playback: Playback;
    frame: FrameShape;
    phase: Phase;
    age: number;
    after: number;
}
let titleReplay: TitleReplay | null = null;
// Steps the title flight has flown since the title came up, and those since it began to fade out for a run.
let flown = 0;
let leaving = 0;
// Counts the runs asked for on the top 10, so one that arrives after another choice isn't played.
let watchLoads = 0;
// The touch layout's last size, to fit a watched run's frame into.
let viewport: Parameters<typeof resize>[0];
// The ship's hit circle in tiles: well inside its silhouette (about 0.8 tiles long), so near misses miss.
const shipRadius = 0.2;
// The radius of the blob shadow under the ship, in tiles.
const shipShadow = 0.24;
// A hit flashes the ship white, freezes briefly and shakes harder than a kill; dying blows the
// ship up bigger than a drone, with a longer freeze and the hardest shake.
const hurtFlash = 6;
const hurtFreeze = 4;
const hurtShake = 5;
const deathPower = 2.5;
const deathFreeze = 8;
const deathShake = 8;
const shipColours = ["hull", "hullDark", "wingTrim"] as const;
// A rocket's own blast is smaller than a drone's, with bits of its body.
const rocketColours = ["rocketBody", "rocketNose"] as const;
const rocketPower = 0.5;
// A run behind the title rests this many steps before it starts again; the view is this dark behind
// the title lines and behind the top 10, which stand on a darker band.
const restSteps = 150;
const titleVeil = 0.25;
const boardVeil = 0.4;
// The ship blinks this many times a second while hits pass through it.
const blinkRate = 8;
let flashing = 0;
// Behind the title the hidden ship tours the stage courses (title-tour.ts), the camera following
// it; with motion reduced, or auto-scroll off (the media captures pose the title themselves), it
// drifts by slowly instead, in screen pixels a second. "PRESS ENTER" blinks this many times a second.
const titleDrift = { x: 14, y: -9 };
const blinkRateText = 2;
// The field guide's REC dot blinks this many times a second.
const recBlink = 1;
// How the title and the switch popup name each control mode.
const modeNames: Record<GameMode, string> = { play: "PLAY", explore: "EXPLORE" };
// Whether the last frame was paused, so pausing and resuming each blip once.
let wasPaused = false;
// The top line's links: the captain's log beside the page (it opens from the double-clicked file
// too) and the repository.
const links: Record<Exclude<Link, "guide" | "board">, string> = { log: "log/index.html", github: "https://github.com/janole/starwake" };
// The top-line entry under the mouse, and whether the two lines are drawn at all (the media
// captures turn them off).
let hover: Link | null = null;
let crtLinesOn = true;
const stage = canvas.parentElement;
const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");

// Where the ship and camera were before the last step; frames between steps blend from here.
const before = { x: 0, y: 0, angle: 0, bank: 0, cameraX: 0, cameraY: 0 };

function remember(): void
{
    Object.assign(before, { x: ship.x, y: ship.y, angle: ship.angle, bank: ship.bank, cameraX: camera.x, cameraY: camera.y });
}

const touch = touchControls({ start: startFromMenu, guide: startGuide, replay: replayEntry, board: openTitleBoard, back: goBack, title: returnToTitle, watchBar: () => watchBar(playback?.result.steps ?? 0, currentPhase()), syncPause, refit: fit, links });

// A run the player starts asks for a run token, so it can go on the shared board; explore runs score nothing.
function startFromMenu(): void
{
    beginRun();
    if (!isExploring() && !aimTrackOn()) {requestRunToken();}
    play("confirm");
}

// Drops the run's claim and closes its board screen, so a late answer changes nothing; a run cut short isn't recorded.
function dropRun(): void
{
    recorder = null;
    dropRunToken();
    closeScoreboard();
}

function returnToTitle(): void
{
    if (!quitToTitle() && !leaveGameOver()) {return;}
    dropRun();
    clearAir();
    if (touch) {clearShots();}
    loadTitleBoard();
    play("confirm");
}

function clearControls(): void
{
    clearInput();
    touch?.clear();
    rocketPressed = false;
}

// Whether this run is in explore mode, and whether it scrolls along the stages; a replay always is a stage run.
function exploring(): boolean
{
    return !playback && isExploring();
}

function scrolling(): boolean
{
    return playback !== null || (autoScrollEnabled() && !isExploring());
}

// Whether this run flies by the trial's rules: a stage run of the player's own, never a replay.
function tracking(): boolean
{
    return aimTrackOn() && !playback && scrolling();
}

// The ship's velocity through the world.
function worldVelocity(): Velocity
{
    return carry ? { x: velocity.x + carry.x, y: velocity.y + carry.y } : velocity;
}

// A displaced stick takes priority until it returns to centre.
function flightInput(dx: number, dy: number): StepInput
{
    const contact = touch?.sample();
    if (contact && (contact.dx || contact.dy))
    {
        dx = contact.dx;
        dy = contact.dy;
    }
    return { dx: roundSteering(dx), dy: roundSteering(dy), fire: isHeld("fire") || firingHook || contact?.fire === true, launch: rocketPressed || contact?.launch === true, turnRate: firingTurnRate() };
}

// The input of the step about to run: the player's, which is recorded, or the recording's.
function stepInput(dx: number, dy: number): StepInput
{
    if (playback) {return playback.next();}
    const input = flightInput(dx, dy);
    recorder?.step(input, frameShape());
    return input;
}

function checksum(): number
{
    return stateChecksum({ ship, velocity, view, frozen, flashing, defeat });
}

// After a step: a replay moves on in its recording; a run records a checksum when it's due, and is complete at game over.
function endStep(): void
{
    playback?.advance();
    if (watchedRun() && playback?.done) {endWatched(playback.result);}
    if (!recorder) {return;}
    const over = currentPhase() === "over";
    if (over || recorder.checksumDue()) {recorder.checksum(checksum());}
    if (!over) {return;}
    recording = recorder.finish();
    keepRecording(recording);
    recorder = null;
}

function tick(dx: number, dy: number): void
{
    if (frozen > 0)
    {
        frozen--;
        return;
    }
    const phase = currentPhase();
    if (phase === "paused") {return;}
    const input = stepInput(dx, dy);
    remember();
    advanceClock(step);
    const turn = updateRun(step);
    if (turn === "respawn")
    {
        respawn();
        refillRockets();
        play("respawn", ship);
    }
    else if (turn === "over") {endRun();}
    settleBoard();
    // The wreck takes no input: it lies still until the respawn or game over.
    const alive = phase === "playing" && runState() === "playing";
    flashing = Math.max(0, flashing - 1);
    const firing = alive && input.fire;
    carry = rideView(phase);
    if (phase === "title") {flyTitle();}
    else {steer(alive ? input.dx : 0, alive ? input.dy : 0, firing ? input.turnRate : null);}
    moveView(phase);
    if (updateShots(ship, velocity, firing, step, carry)) {play("shot", ship);}
    if (input.launch && alive) {launchRockets();}
    rocketPressed = false;
    if (phase === "playing") {runStage();}
    blastDefeat();
    updateAir(phase, alive);
    endStep();
}

// Whether the music and the score popups follow what plays: a run, or one being watched, but not a
// replay played at once or behind the title.
function followed(): boolean
{
    return !playback || watchedRun() !== null;
}

// Game over: the sting, and the board screen for a run that may go on it.
function endRun(): void
{
    if (followed()) {gameOverSting();}
    if (playback || held || aimTrackOn()) {return;}
    finishRun(score(), kills(), runSeconds());
    openScoreboard();
}

// One fixed step of whichever screen is on: the field guide's studio, or the game.
function simulate(dx: number, dy: number): void
{
    if (currentPhase() === "title")
    {
        titleStep();
        return;
    }
    stopTour();
    flown = 0;
    endIntro();
    if (currentPhase() === "guide") {guideStep();}
    else {tick(dx, dy);}
}

// One step of the title: the best run recorded in the screen's own format behind it, over and over,
// or the title flight until one is loaded. A live run would come before it here, as its own source.
function titleStep(): void
{
    const moving = autoScrollEnabled() && !reducedMotion.matches;
    const loaded = moving ? titleRun(isPortrait()) : null;
    // The flight stays until the intro is over; the run loads meanwhile.
    const next = introPlaying() ? null : loaded;
    if (titleReplay && (!moving || titleReplay.frame.portrait !== isPortrait())) {stopTitleReplay();}
    if (titleReplay)
    {
        stepTitleReplay(titleReplay, next);
        return;
    }
    leaving = next ? leaving + 1 : 0;
    // The flight only fades out if it was seen.
    if (next && (flown === 0 || leaving > cutSteps))
    {
        startTitleReplay(next);
        return;
    }
    flown++;
    if (!introPlaying()) {advanceTitleBoard(step);}
    tick(0, 0);
}

function stepTitleReplay(replaying: TitleReplay, next: LoadedRun | null): void
{
    advanceTitleBoard(step);
    followThreat(0, step);
    behindTitle(replaying, () => { tick(0, 0); });
    replaying.age++;
    const { done, result } = replaying.playback;
    if (!done) {return;}
    if (result.differsAt !== null)
    {
        dropTitleRun(replaying.run);
        stopTitleReplay();
        return;
    }
    if (++replaying.after < restSteps) {return;}
    stopTitleReplay();
    if (next) {startTitleReplay(next);}
}

function startTitleReplay({ run, bytes }: LoadedRun): void
{
    stopTour();
    flown = 0;
    leaving = 0;
    titleReplay = { run, playback: new Playback(bytes, { setFrame: replayFrame, checksum }), frame: frameShape(), phase: "title", age: 0, after: 0 };
    const { playback: starting } = titleReplay;
    behindTitle(titleReplay, () =>
    {
        beginRun();
        starting.advance();
    });
}

// Does something in the run behind the title, unheard, with the title's own frame and screen back afterwards.
function behindTitle(replaying: TitleReplay, act: () => void): void
{
    const own = frameShape();
    applyFrame(replaying.frame);
    switchPhase(replaying.phase);
    playback = replaying.playback;
    setEffectsOff(true);
    try {act();}
    finally
    {
        replaying.frame = frameShape();
        replaying.phase = switchPhase("title");
        playback = null;
        setEffectsOff(held);
        applyFrame(own);
    }
}

// Ends the run behind the title, before anything else uses the simulation.
function stopTitleReplay(): void
{
    if (!titleReplay) {return;}
    titleReplay = null;
    clearPlayback();
}

// Whose run plays behind the title, or null.
function titleCredit(): Credit | null
{
    return titleReplay && { who: runCredit(titleReplay.run), top: touch !== null };
}

// How dark the view behind the title is: its run dimmed for the lines over it, more for the top 10, and the fades between.
function titleCurtain(): number
{
    if (!titleReplay) {return Math.max(tourCurtain(), cutCurtain(leaving));}
    return Math.max(titleBoardShown() ? boardVeil : titleVeil, stageCurtain(), cutCurtain(cutSteps - titleReplay.age), cutCurtain(titleReplay.after - restSteps + cutSteps));
}

// Runs the stage one step: its waves, the clear and its bonus, and the cut to the next stage.
function runStage(): void
{
    const event = updateStage(view.courseTime, step, sendGroup, shield(), deaths());
    if (followed()) {setBossMusic(bossFight());}
    if (event?.kind === "warning") {play("warning");}
    else if (event?.kind === "clear")
    {
        addBonus(event.points);
        play("stageClear");
        if (followed()) {stageClearSting();}
        startDefeat();
    }
    else if (event?.kind === "next") {enterStage(stageLevel() + 1, 0);}
}

// The boss is beaten: freeze and shake, and start the chain of blasts where it went down.
function startDefeat(): void
{
    if (!bossDown) {return;}
    frozen = Math.max(frozen, defeatFreeze);
    shake(defeatShake);
    Object.assign(defeat, { left: defeatBlasts, next: defeatEvery });
}

// One step of the defeat chain: the next big blast when it's due, a little way off the wreck.
function blastDefeat(): void
{
    if (defeat.left === 0 || !bossDown) {return;}
    defeat.next -= step;
    if (defeat.next > 0) {return;}
    defeat.next = defeatEvery;
    defeat.left--;
    const spot = bossDown.blasts?.[defeatBlasts - defeat.left - 1];
    const [x, y] = spot ? [spot.x, spot.y] : [bossDown.x + (defeatRandom() * 2 - 1) * defeatSpread, bossDown.y + (defeatRandom() * 2 - 1) * defeatSpread];
    explode(x, y, bossDown.z, bossDown.colours, defeatPower);
    play("bigExplosion", { x, y });
    shake(killShake + 2);
}

// Starts stage `n` `time` seconds into its course: the enemies toughen, the air clears, and the
// view cuts (under the fade) to where the course is then, with the ship at its centre.
function enterStage(n: number, time: number): void
{
    startStage(n, time, deaths());
    setEnemyToughness(stageToughness(n));
    clearAir();
    refillShield();
    const point = coursePoint(n, time);
    Object.assign(view, { scrollX: point.x, scrollY: point.y, followX: 0, followY: 0, threatX: 0, threatY: 0, courseTime: time });
    setCamera({ x: point.x, y: point.y });
    respawn();
    Object.assign(before, { cameraX: camera.x, cameraY: camera.y });
    play("stageStart");
}

// Under the trial's rules, moves the view and the ship on it, before the ship flies across it; returns the view's velocity, or null.
function rideView(phase: Phase): Velocity | null
{
    return phase !== "title" && tracking() ? ride(view, ship, step, stageLegs(stageLevel())) : null;
}

// Moves the camera one step. Runs in play mode auto-scroll along the stage's course, keeping the
// flying ship inside the view; the title and explore mode roam freely.
function moveView(phase: Phase): void
{
    const onCourse = phase !== "title" && scrolling();
    // A riding ship's view has moved already.
    if (!carry) {follow(view, ship, velocity, step, threatPull(ship), onCourse ? stageLegs(stageLevel()) : null);}
    if (onCourse && runState() === "playing") {keepInView(ship, velocity, carry ? { x: 0, y: 0 } : view.scrollVelocity);}
}

// Moves everything else in the air one step and resolves the hits.
function updateAir(phase: Phase, alive: boolean): void
{
    // Enemies only arrive during a run, and never in explore mode; those left after game over fly
    // on, holding their fire, as they do while a cleared stage rests. A stage sends its own waves
    // instead of the timed spawner, which only the checks' free flight still uses.
    const calm = exploring();
    const armed = alive && !stageResting();
    updateEnemies(ship, worldVelocity(), view.scrollVelocity, step, armed ? enemyFire : null, phase === "playing" && !calm, stageLevel() === 0);
    const boss = stageBoss();
    boss?.update?.(ship, step, armed ? enemyFire : null, bossPhase(boss));
    beatenBoss()?.linger?.(step);
    updateTurrets(ship, step, armed ? turretFire : null, !calm);
    updateBugs(ship, worldVelocity(), step, armed ? bugFire : null, !calm);
    updateEnemyShots(step);
    stopEnemyShots(orbStopped);
    updateExplosions(step);
    strikeBolts(hit);
    updateRockets(step, rocketTargets, rocketBurst, rocketBurnOut);
    updateCrates(step, ship, alive, takeCrate);
    if (armed && !calm) {collide();}
    followFight(calm);
}

// The soundtrack's layers follow how hot the fight is; exploring keeps them at their calmest, and a replay played at once leaves them alone.
function followFight(calm: boolean): void
{
    updateThreat(calm ? 0 : enemiesInView() + turretsInView() + bugsInView(), calm ? 0 : enemyShotCount(), step, bossFight());
    if (followed()) {followThreat(threatLevel(), step);}
}

// Every enemy a rocket may seek or the nose track: drones, gunships and a boss's parts, and the turrets and bugs below.
function rocketTargets(): Target[]
{
    return [...airTargets(), ...(stageBoss()?.targets?.() ?? []), ...turretTargets(), ...bugTargets()];
}

// Z: a rocket pair leaves the wings, or the rack clicks empty.
function launchRockets(): void
{
    const salvo = fireRockets(ship, worldVelocity(), rocketTargets());
    if (salvo === "fired") {play("rocketLaunch", ship);}
    else if (salvo === "empty") {play("rocketEmpty", ship);}
}

// A rocket bursts: a small blast, then each enemy it hurt sparks or blows up.
function rocketBurst(x: number, y: number, hits: Hit[]): void
{
    explode(x, y, airAltitude, rocketColours, rocketPower);
    play("rocketBlast", { x, y });
    shake(blastShake);
    for (const struck of hits)
    {
        if (struck.killed) {kill(struck);}
        else {sparks(struck.x, struck.y, struck.z, struck.x - x, struck.y - y, struck.kind === "bug");}
    }
}

// The ship flies through a crate: the rack restocks, with a chime and a popup.
function takeCrate(x: number, y: number, added: number): void
{
    if (followed()) {popup("+" + String(added), x, y, airAltitude);}
    play("pickup", { x, y });
}

// A rocket that found nothing burns out with a pop.
function rocketBurnOut(x: number, y: number): void
{
    sparks(x, y, airAltitude, 0, 0);
    play("hit", { x, y });
}

// Moves the ship by the steering axes, round anything solid. Firing (`turnRate` isn't null) slows the
// nose's turn, or with the strafe lock on holds the heading, so the ship strafes while it shoots.
// By the trial's rules it always strafes, and the nose tracks an enemy instead.
function steer(dx: number, dy: number, turnRate: number | null): void
{
    const tracked = turnRate === null ? null : carry;
    fly(ship, velocity, dx, dy, step, tracked ? 0 : turnRate, carry !== null);
    slide(ship, velocity, carry ?? undefined);
    if (tracked) {trackNose(ship, velocity, tracked, rocketTargets(), step);}
    else {clearLock();}
}

function switchStrafe(): void
{
    if (strafes()) {popup("STRAFE " + (toggleStrafe() ? "ON" : "OFF"), ship.x, ship.y, ship.altitude);}
}

// Whether C and the Strafe setting do anything in the player's runs: not by the trial's rules, which explore runs don't fly by.
function strafes(): boolean
{
    return !aimTrackOn() || isExploring();
}

// A drone, gunship or boss fires an orb, and it's heard.
function enemyFire(x: number, y: number, z: number, targetX: number, targetY: number, turn = 0, pace?: number): void
{
    fireAt(x, y, z, targetX, targetY, turn, pace);
    play("enemyShot", { x, y, z });
}

// A turret lobs a slower orb up from its roof.
function turretFire(x: number, y: number, z: number, targetX: number, targetY: number): void
{
    fireAt(x, y, z, targetX, targetY, 0, turretOrbSpeed);
    play("enemyShot", { x, y, z });
}

// A bug spits venom up from the woods.
function bugFire(x: number, y: number, z: number, targetX: number, targetY: number): void
{
    fireAt(x, y, z, targetX, targetY, 0, turretOrbSpeed, true);
    play("spit", { x, y, z });
}

// Behind the title the hidden ship tours the stage courses, cutting to each one's start, or drifts.
function flyTitle(): void
{
    if (!autoScrollEnabled() || reducedMotion.matches)
    {
        stopTour();
        Object.assign(velocity, titleDrift);
    }
    else
    {
        const cut = advanceTour(step);
        if (cut)
        {
            const body = bodyOffset(ship);
            setShip({ x: cut.x - body.x, y: cut.y - body.y, angle: -Math.PI / 2, bank: 0 });
        }
        tourVelocity(velocity);
    }
    const move = screenOffsetToWorld(velocity.x * step, velocity.y * step);
    ship.x += move.x;
    ship.y += move.y;
}

// Starts a run: in play mode with auto-scroll at stage 1's start, else from wherever the view is;
// no enemies, the ship at the view centre. Whatever was played or shown before, everything the
// simulation reads starts the same, so a recorded stage run replays exactly.
function beginRun(): void
{
    if (!playback)
    {
        stopTitleReplay();
        if (touch) {clearControls();}
    }
    clearShots();
    dropRun();
    resetStreams();
    ship.altitude = airAltitude;
    setCamera({ z: 0 });
    Object.assign(view.scrollVelocity, { x: 0, y: 0 });
    startRun(playback !== null || held || tracking());
    refillRockets();
    for (const kind of Object.keys(killsByKind) as EnemyKind[]) {killsByKind[kind] = 0;}
    frozen = 0;
    flashing = 0;
    if (scrolling())
    {
        enterStage(1, 0);
        if (playback) {return;}
        recording = null;
        if (!tracking()) {recorder = new Recorder();}
        return;
    }
    startStage(0, 0, 0);
    setEnemyToughness(1);
    Object.assign(view, { scrollX: camera.x, scrollY: camera.y, followX: 0, followY: 0, courseTime: 0 });
    clearAir();
    respawn();
}

// Plays a recording to its end at once, unseen and unheard, and reports the first checksum that
// differs. Only from the title, where it ends too, leaving the player's own things as they were.
function replay(bytes: Uint8Array): PlaybackResult
{
    if (currentPhase() !== "title") {throw new Error("A replay starts from the title.");}
    stopTitleReplay();
    const own = frameShape();
    setAudioQuiet(true);
    playback = new Playback(bytes, { setFrame: replayFrame, checksum });
    try
    {
        beginRun();
        playback.advance();
        while (!playback.done) {simulate(0, 0);}
        return playback.result;
    }
    finally
    {
        clearPlayback();
        applyFrame(own);
        setAudioQuiet(document.hidden);
    }
}

// Ends the playback on a clean title.
function clearPlayback(): void
{
    playback = null;
    endReplay();
    clearAir();
    clearShots();
    restorePopups([]);
    restoreExplosions({ particles: [], debris: [], blasts: [] });
    stopShake();
    frozen = 0;
    flashing = 0;
}

// Loads the run chosen on the open top 10 and plays it, unless the board was left or another run chosen meanwhile.
function watchChosen(): void
{
    const run = chosenRun();
    if (!run?.recording) {return;}
    const asked = ++watchLoads;
    tellTitleBoard("LOADING...");
    void loadRecording(run.recording.id).then(bytes =>
    {
        if (asked !== watchLoads || currentPhase() !== "title" || !titleBoardOpen()) {return;}
        const steps = bytes && recordingSteps(bytes);
        if (bytes && steps) {startWatching(run, bytes, steps);}
        else
        {
            loadTitleBoard();
            tellTitleBoard("THIS RUN CAN'T BE LOADED");
        }
    });
}

// Plays another player's run on the screen, in the frame it was played in.
function startWatching(run: Standing, bytes: Uint8Array, steps: number): void
{
    tellTitleBoard("");
    stopTitleReplay();
    clearControls();
    setWatched(run, steps);
    playback = new Playback(bytes, { setFrame: replayFrame, checksum });
    beginRun();
    playback.advance();
    play("confirm");
}

// The watched run's recording is over: game over stays on the screen, but a run that came out differently goes at once.
function endWatched(result: PlaybackResult): void
{
    if (result.differsAt !== null) {stopWatching("REPLAY STOPPED: IT DIFFERS FROM THE RUN");}
    else if (currentPhase() !== "over") {stopWatching();}
}

// Back from the watched run to the top 10, in the viewer's own frame.
function stopWatching(message = ""): void
{
    setWatched(null);
    clearPlayback();
    clearControls();
    setBossMusic(false);
    fit();
    tellTitleBoard(message);
}

function replayFrame(frame: FrameShape, reframed: boolean): void
{
    const before = framing();
    if (watchedRun()) {resize(viewport, frame);}
    else {applyFrame(frame);}
    if (reframed) {reframeRun(before);}
}

// Clears the enemies and their orbs, and brings destroyed turrets and dead bugs back, for a fresh run or the title.
function clearAir(): void
{
    clearEnemies();
    for (const boss of allBosses()) {boss.clear?.();}
    Object.assign(defeat, { left: 0, next: 0 });
    bossDown = null;
    clearEnemyShots();
    clearTurrets();
    clearBugs();
    clearRockets();
    clearCrates();
    clearLock();
}

// B on the title opens the field guide: the air cleared, the stage and toughness as before stage 1,
// and the entry it opens on staged in its habitat.
function startGuide(): void
{
    stopTitleReplay();
    if (!enterGuide()) {return;}
    if (touch) {fit();}
    startStage(0, 0, 0);
    setEnemyToughness(1);
    frozen = 0;
    velocity.x = 0;
    velocity.y = 0;
    // Presses left from flying or the title don't browse.
    for (const action of ["left", "right", "confirm"] as const) {takePress(action);}
    stageEntry(openGuide());
    play("confirm");
}

// Clears what the last entry put up and stages an entry, the blend starting from there.
function stageEntry(entry: GuideEntry): void
{
    clearAir();
    stageSubject(entry, ship);
    remember();
}

// The touch menu's Back.
function goBack(): void
{
    if (watchedRun()) {stopWatching();}
    else if (titleBoardOpen()) {leaveBoard();}
    else {stopGuide();}
}

function leaveBoard(): void
{
    watchLoads++;
    closeTitleBoard();
}

// Escape leaves the guide for the title, which drifts on from where the camera is.
function stopGuide(): void
{
    if (!leaveGuide()) {return;}
    if (touch) {fit();}
    clearAir();
    const body = bodyOffset(ship);
    setShip({ x: camera.x - body.x, y: camera.y - body.y, angle: -Math.PI / 2, bank: 0 });
    play("confirm");
}

// One step of the guide: the scene clock, the fade between entries (the next staged once it is
// dark), and the subject with the camera on it; the music settles to its calmest.
function guideStep(): void
{
    remember();
    advanceClock(step);
    const next = updateGuide(step);
    if (next) {stageEntry(next);}
    stepStudio(guideEntry(), ship, step);
    updateThreat(0, 0, step);
    followThreat(threatLevel(), step);
}

function replayEntry(): void
{
    replayGuide();
    stageEntry(guideEntry());
}

// Left and right browse the guide, Enter plays the entry again, Escape goes back to the title.
function handleGuideKeys(): void
{
    if (takePress("back")) {stopGuide();}
    else if (takePress("confirm")) {replayEntry();}
    else if (takePress("left")) {browseGuide(-1);}
    else if (takePress("right")) {browseGuide(1);}
}

// Switches one of the scenery experiments; the canal's two change what the ground chunks hold,
// and the glass how the stage fits the window.
function setEffect(name: Effect, on: boolean): void
{
    if (effects[name] === on) {return;}
    effects[name] = on;
    if (name === "canal" || name === "water") {rebuildGround();}
    if (name === "glass") {fit();}
}

// Enter starts a run from the title, resumes a paused one and leaves game over (after its
// lockout) for the title; P pauses and resumes; Escape pauses, and pressed again goes to the
// title; M mutes; C switches the strafe lock, and X on the title play or explore; K while paused
// saves a snapshot. The audio goes quiet while paused. While a name is typed, keys only type.
function handleKeys(): void
{
    if (touch?.blocked()) {clearControls();}
    else if (watchedRun()) {handleWatchKeys();}
    else if (currentPhase() === "title" && titleBoardOpen()) {handleBoardKeys();}
    else if (!handleTyping()) {handleGameKeys();}
    syncPause();
}

// While a run is watched, P, Enter or Space pause it, left and right change its speed and Escape
// goes back to the top 10; no other key does anything, then or later.
function handleWatchKeys(): void
{
    if (takePress("mute")) {toggleMute();}
    const over = currentPhase() === "over";
    const pauses = [takePress("confirm"), takePress("pause"), takePress("fire")].includes(true);
    if (takePress("back") || over && pauses && canLeaveGameOver()) {stopWatching();}
    else if (pauses) {togglePause();}
    else if (takePress("right")) {changeSpeed(1);}
    else if (takePress("left")) {changeSpeed(-1);}
    clearInput();
}

// On the open top 10, up and down choose a run, Enter plays it and Escape or T go back to the title.
function handleBoardKeys(): void
{
    if (takePress("mute")) {toggleMute();}
    if (takePress("back") || takePress("board")) {leaveBoard();}
    else if (takePress("confirm")) {watchChosen();}
    else if (takePress("up")) {chooseNext(-1);}
    else if (takePress("down")) {chooseNext(1);}
    clearInput();
}

function chooseNext(delta: 1 | -1): void
{
    watchLoads++;
    moveChosen(delta);
}

function handleGameKeys(): void
{
    if (takePress("mute")) {toggleMute();}
    if (takePress("rocket") && currentPhase() === "playing") {rocketPressed = true;}
    if (takePress("snapshot") && currentPhase() === "paused") {saveSnapshot();}
    effectNames.forEach((name, i) =>
    {
        if (!takePress(`effect${String(i + 1)}` as Action)) {return;}
        setEffect(name, !effects[name]);
        popup(name.toUpperCase() + (effects[name] ? " ON" : " OFF"), ship.x, ship.y, ship.altitude);
    });
    // A run keeps the mode it started in; it only changes on the title.
    if (takePress("mode") && currentPhase() === "title") {cycleGameMode();}
    if (takePress("guide") && currentPhase() === "title") {startGuide();}
    if (takePress("board") && currentPhase() === "title") {openTitleBoard();}
    if (takePress("strafe")) {switchStrafe();}
    if (takePress("renderScale")) {popup("RES " + nextRenderScale().toUpperCase(), ship.x, ship.y, ship.altitude);}
    handleFlowKeys();
}

function syncPause(): void
{
    const paused = currentPhase() === "paused";
    if (touch && paused !== wasPaused)
    {
        clearControls();
        previous = null;
    }
    // Resume first, so the blip that ends a pause plays.
    if (!paused && !document.hidden) {setAudioQuiet(false);}
    if (paused !== wasPaused) {play("pause");}
    wasPaused = paused;
    setAudioQuiet(paused || document.hidden);
}

// Pause, Escape and Enter move between the title, a run, its pause and game over.
function handleFlowKeys(): void
{
    if (takePress("pause")) {togglePause();}
    else if (currentPhase() === "guide") {handleGuideKeys();}
    else if (takePress("back"))
    {
        if (currentPhase() === "paused") {returnToTitle();}
        else {pause();}
    }
    else if (takePress("confirm"))
    {
        const phase = currentPhase();
        if (phase === "title") {startFromMenu();}
        else if (phase === "paused") {togglePause();}
        else if (phase === "over" && enterLeavesGameOver()) {returnToTitle();}
    }
}

// Game over's lockout has ended: the board screen settles on what it has. Picking a name turns
// the keys to typing, which drops the presses from before the pick.
function settleBoard(): void
{
    if (!canLeaveGameOver() || scoreboardState() !== "loading") {return;}
    settleScoreboard(score());
    setTyping(scoreboardHoldsEnter());
}

// Keys type a name while picking or sending; true if they did this frame.
function handleTyping(): boolean
{
    setTyping(scoreboardHoldsEnter());
    if (!isTyping()) {return false;}
    handleNameKeys();
    setTyping(scoreboardHoldsEnter());
    return true;
}

// While picking, a typed letter or digit goes in at the cursor, Backspace deletes, up and down
// change the character there, left and right move, Enter sends and Escape skips. While sending, Escape leaves
// for the title, and the answer, whenever it comes, changes nothing.
function handleNameKeys(): void
{
    if (scoreboardState() === "sending")
    {
        if (takePress("back")) {returnToTitle();}
        return;
    }
    for (let char = takeTyped(); char !== undefined; char = takeTyped())
    {
        if (char === backspace) {deletePicked();}
        else {typePicked(char);}
    }
    if (takePress("confirm")) {confirmName();}
    else if (takePress("back")) {skipName();}
    else if (takePress("up")) {changePicked(1);}
    else if (takePress("down")) {changePicked(-1);}
    else if (takePress("left")) {movePicked(-1);}
    else if (takePress("right")) {movePicked(1);}
}

// Saves the paused moment as a 2× screenshot and a scene file with the same name, for the docs.
function saveSnapshot(): void
{
    const name = "starwake-" + new Date().toISOString().slice(0, 19).replaceAll(/[:T]/g, "-");
    download(screenshot(() => { draw(1, false); }), name + ".png");
    const file = URL.createObjectURL(new Blob([JSON.stringify(currentScene(), null, 2)], { type: "application/json" }));
    download(file, name + ".json");
    setTimeout(() => { URL.revokeObjectURL(file); }, 1000);
}

function currentScene(): Scene
{
    return saveScene({ ship, velocity, view, flashing }, isExploring(), effects);
}

// Puts a saved scene back, ready to draw; the frame loop's own parts go back here.
function loadScene(scene: Scene): void
{
    stopTitleReplay();
    restoreScene(scene, { ship, velocity, view, flashing });
    dropRun();
    flashing = scene.flashing;
    frozen = 0;
    setGameMode(scene.explore ? "explore" : "play");
    // A switch newer than the scene is on.
    for (const name of effectNames) {setEffect(name, scene.effects[name] ?? true);}
    remember();
}

// The title's lines, or the top 10 in its turn or open.
function titleLines(blink: (text: string) => string, digits: (value: number) => string): HudLine[]
{
    if (titleBoardShown()) {return titleBoardLines(touch !== null);}
    const hints = touch?.hints();
    return [
        { text: "STARWAKE", size: 4, role: "hudTitle" },
        { text: hints?.flight ?? blink("PRESS ENTER"), size: 2, role: "hudText" },
        { text: "HIGH SCORE " + digits(highScore()), size: 2, role: "hudNotice" },
        { text: hints?.rockets ?? "MODE: " + modeNames[gameMode()] + "   X TO CHANGE", size: 1, role: "hudText" },
    ];
}

// The centred message lines for the screen the game is on.
function messageLines(phase: Phase, time: number): HudLine[]
{
    const blinkOn = Math.floor(time * blinkRateText * 2) % 2 === 0;
    // A blinked-off line keeps its place as blanks, so the lines round it don't jump.
    const blink = (text: string): string => blinkOn ? text : " ".repeat(text.length);
    const digits = (value: number): string => String(value).padStart(6, "0");

    if (phase === "title") {return introPlaying() ? introLines() : titleLines(blink, digits);}
    if (phase === "paused")
    {
        return [
            { text: "PAUSED", size: 2, role: "hudText" },
            // The watched run has its keys along the bottom.
            ...watchedRun() ? [] : [{ text: touch?.hints().resume ?? "ENTER OR P TO RESUME   ESC FOR TITLE", size: 1, role: "hudText" as const }],
        ];
    }
    if (phase === "playing") {return isPortrait() && bossWarning() ? [] : stageMessages();}
    const lines: HudLine[] = [
        { text: "GAME OVER", size: 3, role: "hudTitle" },
        { text: "SCORE " + digits(score()), size: 2, role: "hudText" },
    ];
    if (isNewHighScore()) {lines.push({ text: "NEW HIGH SCORE", size: 2, role: "hudNotice" });}
    lines.push(...scoreboardLines(touch !== null));
    if (!touch && enterLeavesGameOver()) {lines.push({ text: blink("PRESS ENTER"), size: 2, role: "hudText" });}
    return lines;
}

// Past the lockout, Enter leaves game over unless the board screen is picking or sending a name.
function enterLeavesGameOver(): boolean
{
    return canLeaveGameOver() && !scoreboardHoldsEnter();
}

// The links on top and the controls at the bottom show on the title and on pause only, and not
// on touch, which has its own menu; the ENTER cap lights up with the title's "PRESS ENTER", unless
// motion is reduced.
function crtLinesShown(phase: Phase): boolean
{
    return crtLinesOn && !touch && !introPlaying() && !watchedRun() && (phase === "title" && !titleBoardOpen() || phase === "paused");
}

function crtLines(phase: Phase, time: number): HudState["crt"]
{
    if (!crtLinesShown(phase)) {return null;}
    const lit = phase === "title" && !reducedMotion.matches && Math.floor(time * blinkRateText * 2) % 2 === 0;
    return { hover: linkOpen(hover, phase) ? hover : null, enterLit: lit, strafe: strafes(), ...topLine(phase) };
}

function topLine(phase: Phase): TopLine
{
    return { scoreRow: phase === "paused", board: phase === "title" && hasTitleBoard() };
}

// The guide and the top 10 open from the title only; the log and GitHub wherever the top line shows.
function linkOpen(link: Link | null, phase: Phase): link is Link
{
    return link !== null && crtLinesShown(phase) && (phase === "title" || link !== "guide" && link !== "board");
}

function pointAway(): void
{
    hover = null;
    if (stage) {stage.style.cursor = "";}
}

function openLink(link: Link): void
{
    if (!linkOpen(link, currentPhase())) {return;}
    if (link === "guide") {startGuide();}
    else if (link === "board") {openTitleBoard();}
    else {window.open(links[link], "_blank", "noopener");}
}

// A kill: the blast (a bug's splat), the score and its popup.
function blowUp(struck: Hit): void
{
    const power = struck.power ?? 1;
    const bug = struck.kind === "bug";
    if (bug) {splat(struck.x, struck.y, struck.z, struck.colours);}
    else {explode(struck.x, struck.y, struck.z, struck.colours, power);}
    addKill(struck.points);
    killsByKind[struck.kind]++;
    if (struck.boss) {bossDown = struck;}
    if (followed()) {popup("+" + String(struck.points), struck.x, struck.y, struck.z);}
    if (!exploring()) {dropCrate(struck.kind, struck.x, struck.y, struck.z);}
    play(bug ? "splat" : power > 2 ? "bigExplosion" : "explosion", struck);
    play("chime", struck);
}

// Enemy fire and drones against the ship's hit circle, unless hits pass through; a rammed drone is destroyed too.
function collide(): void
{
    if (isInvulnerable()) {return;}
    // A gunship only loses a few hit points to a ram, unless they were its last.
    const rammed = ram(ship.x, ship.y, shipRadius) ?? stageBoss()?.ram?.(ship.x, ship.y, shipRadius) ?? null;
    if (rammed?.killed) {blowUp(rammed);}
    const shot = strikeTarget(ship.x, ship.y, shipRadius);
    if (!rammed && !shot) {return;}
    if (damage() === "hit")
    {
        flashing = hurtFlash;
        frozen = Math.max(frozen, hurtFreeze);
        shake(hurtShake);
        play("playerHit", ship);
        return;
    }
    explode(ship.x, ship.y, ship.altitude, shipColours, deathPower);
    play("bigExplosion", ship);
    play("death", ship);
    // The blast wipes the enemy fire out, so the respawn doesn't land in it.
    clearEnemyShots();
    frozen = Math.max(frozen, deathFreeze);
    shake(deathShake);
    velocity.x = 0;
    velocity.y = 0;
}

// Puts the ship back at the centre of the view (or the nearest spot clear of solids), at rest, facing up the screen.
function respawn(): void
{
    // The camera frames the ship's body, so its ground point lies that far down the screen from the view centre.
    const body = bodyOffset(ship);
    Object.assign(ship, { x: camera.x - body.x, y: camera.y - body.y, angle: -Math.PI / 2, bank: 0, bankRate: 0 });
    pushOut(ship, shipReach);
    velocity.x = 0;
    velocity.y = 0;
    remember();
}

// Whether an orb's path this step ends on a spire, which sparks.
function orbStopped(x0: number, y0: number, x1: number, y1: number): boolean
{
    const stop = shotStop(x0, y0, x1, y1);
    if (stop) {sparks(stop.x, stop.y, airAltitude, x1 - x0, y1 - y0);}
    return stop !== null;
}

// A bolt's path this step against the enemies, as far as a spire lets it: a hit sparks, a kill explodes, scores, freezes and shakes.
function hit(x0: number, y0: number, x1: number, y1: number): boolean
{
    const stop = shotStop(x0, y0, x1, y1);
    const [ex, ey] = [stop?.x ?? x1, stop?.y ?? y1];
    // A ground target (turret or bug) is only struck where no air enemy took the bolt first.
    // A boss's own parts are struck where no drone or gunship took the bolt first.
    const struck = strike(x0, y0, ex, ey) ?? nearest([stageBoss()?.strike?.(x0, y0, ex, ey) ?? null]) ?? nearest([strikeTurrets(x0, y0, ex, ey), strikeBugs(x0, y0, ex, ey)]);
    if (!struck)
    {
        if (stop) {sparks(stop.x, stop.y, airAltitude, x1 - x0, y1 - y0);}
        return stop !== null;
    }
    if (!struck.killed)
    {
        const bug = struck.kind === "bug";
        sparks(struck.x, struck.y, struck.z, x1 - x0, y1 - y0, bug);
        play(bug ? "squelch" : "hit", struck);
        return true;
    }
    kill(struck);
    return true;
}

// A kill by a bolt or a rocket: it blows up, and the simulation freezes and shakes, more for a bigger blast.
function kill(struck: Hit): void
{
    blowUp(struck);
    const big = Math.max(0, (struck.power ?? 1) - 1);
    frozen = Math.max(frozen, Math.round(killFreeze + big * 1.5));
    shake(killShake + big * 1.5);
}

// Places the ship at rest with the camera centred on it, as if it had hovered there.
function setShip(pose: Partial<Ship>): void
{
    Object.assign(ship, { bankRate: 0 }, pose);
    velocity.x = 0;
    velocity.y = 0;
    const body = bodyOffset(ship);
    Object.assign(view, { scrollX: ship.x + body.x, scrollY: ship.y + body.y, followX: 0, followY: 0, threatX: 0, threatY: 0, courseTime: 0 });
    setCamera({ x: view.scrollX, y: view.scrollY });
    remember();
}

// Draws the scene `blend` of the way from the previous step to the current one, so a display
// faster than the 60 Hz steps still sees motion every frame. The checks draw the current step, and
// a snapshot leaves out the message lines ("PAUSED").
function draw(blend = 1, messages = true): void
{
    const mix = (from: number, to: number): number => from + (to - from) * blend;
    const turn = atan2(sin(ship.angle - before.angle), cos(ship.angle - before.angle));
    const { x, y } = camera;
    // A run from a screen of another height keeps its top edge, where the enemies come in, at this one's.
    const lower = titleReplay ? screenOffsetToWorld(0, viewHeight / 2 - titleReplay.frame.height * viewWidth / frameWidth / 2) : { x: 0, y: 0 };
    setCamera({ x: mix(before.cameraX, x) + lower.x, y: mix(before.cameraY, y) + lower.y });
    updateGround();
    updateSmoke();
    updateHaze();
    updateSilhouettes();
    const posed = { ...ship, x: mix(before.x, ship.x), y: mix(before.y, ship.y), angle: before.angle + turn * blend, bank: mix(before.bank, ship.bank) };
    const time = clock.play - step * (1 - blend);
    poseShip(model, posed, time);
    animateWater(time);
    animateKit(time);
    drawTraffic(time);
    drawCreatures(time);
    moveAtmosphere(time);
    updateBossShadow(introShadow());
    const guiding = currentPhase() === "guide";
    model.visible = shipShown(guiding);
    flashShip(flashing > 0 ? 1 : 0);
    heatWings(gunHeat());
    drawShots(posed, blend, time);
    const shadows: AirShadow[] = model.visible ? [{ x: posed.x, y: posed.y, radius: shipShadow, key: ship }] : [];
    drawRockets(blend, shadows);
    drawCrates(blend, time, shadows);
    drawEnemies(blend, time, shadows);
    // In the guide any boss the studio staged is drawn; each hides itself when it isn't there. A
    // beaten boss stays drawn (its wreck) while the cleared stage rests.
    for (const boss of guiding ? allBosses() : [stageBoss() ?? beatenBoss()]) {boss?.draw?.(blend, shadows);}
    drawTurrets();
    drawBugs(blend);
    drawAirShadows(shadows);
    const spots: AirSpot[] = [...shadows];
    drawEnemyShots(blend, spots);
    updateClouds(time, spots);
    drawExplosions(blend);
    const focus = guiding ? subjectFocus(guideEntry(), time) : { ...posed, z: ship.altitude };
    focusTilt(focus.x, focus.y, focus.z);
    // Every drawn frame also keeps the soundtrack scheduled ahead, paused or not.
    scheduleMusic();
    // Popups track their kill through the same blended camera as the scene; the HUD is drawn
    // first, since filling the window composites it into the frame.
    const phase = currentPhase();
    touch?.show();
    if (hover && !linkOpen(hover, phase)) {pointAway();}
    drawHudFor(phase, time, messages);
    setTube(introTube());
    render();
    setCamera({ x, y });
}

// Dead, the ship is gone; while hits pass through after one, it blinks (never in explore mode,
// where nothing hits). In the guide it shows only as its own entry's subject.
function shipShown(guiding: boolean): boolean
{
    if (guiding) {return guideEntry().subject === "ship";}
    const grace = graceLeft();
    if (currentPhase() === "title" && !titleReplay) {return false;}
    return runState() === "playing" && (grace === 0 || !titleReplay && exploring() || Math.floor(grace * blinkRate * 2) % 2 === 0);
}

// The HUD for the screen the game is on; outside a run it shows only the message lines. Explore
// mode shows a tag where the score would be, so a screenshot never looks like a broken run.
function drawHudFor(phase: Phase, time: number, messages: boolean): void
{
    const guiding = phase === "guide";
    const inRun = phase !== "title" && !guiding;
    drawHud({ stats: inRun && !exploring(), tag: inRun && exploring() ? "EXPLORE" : "", score: score(), shield: shield(), maxShield: fullShield, lives: lives(), rockets: rocketAmmo(), rocketSlots: startRockets, rocketAlarm: rackFlashing(time), boss: bossBar(), warning: isPortrait() && phase !== "playing" ? null : bossWarning(), lines: messages && !guiding ? messageLines(phase, time) : [], curtain: curtain(phase), film: guiding ? filmPanel(time) : null, radar: titleReplay ? [] : radarPoints(guiding), crt: messages ? crtLines(phase, time) : null, watch: !touch && playback ? watchBar(playback.result.steps, phase) : null, band: titleReplay !== null, credit: messages ? titleCredit() : null }, time);
}

// How dark the fade over the view is on this screen.
function curtain(phase: Phase): number
{
    if (phase === "guide") {return guideCurtain();}
    if (phase !== "title") {return stageCurtain();}
    return introPlaying() ? introCurtain() : titleCurtain();
}

// A multipart boss gets one halo. Portrait also warns of drones approaching from the sides or below.
function radarPoints(guiding: boolean): { key: unknown; x: number; y: number; z: number }[]
{
    const points: { key: unknown; x: number; y: number; z: number }[] = gunshipSpots().map(gunship => ({ key: gunship, x: gunship.x, y: gunship.y, z: airAltitude }));
    if (isPortrait())
    {
        for (const drone of incomingDrones()) {points.push({ key: drone, x: drone.x, y: drone.y, z: airAltitude });}
    }
    for (const boss of guiding ? allBosses() : [stageBoss()])
    {
        const parts = boss?.targets?.() ?? [];
        if (parts.length === 0) {continue;}
        const sum = parts.reduce((total, part) => ({ x: total.x + part.x, y: total.y + part.y }), { x: 0, y: 0 });
        points.push({ key: boss, x: sum.x / parts.length, y: sum.y / parts.length, z: airAltitude });
    }
    return points;
}

// The guide's documentary frame for the entry showing: its title and stat line, and the narration as typed so far.
function filmPanel(time: number): FilmPanel
{
    const entry = guideEntry();
    const age = guideAge();
    const caption = narrationAt(entry, age);
    return { name: entry.name, habitat: entry.habitat, title: titleShown(age), group: entry.group.toUpperCase(), stats: entry.stats, caption: caption.text, typed: caption.typed, showKeys: !touch, rec: Math.floor(time * recBlink * 2) % 2 === 0 };
}

// Whether the rack's empty slots show lit this frame, while it flashes after Z found it empty.
function rackFlashing(time: number): boolean
{
    return rackAlarm() && Math.floor(time * alarmBlink * 2) % 2 === 0;
}

let previous: number | null = null;
let accumulator = 0;
let frameId = 0;
// Whether the self-check has taken over the stepping and drawing, until the page is reloaded.
let held = false;

function frame(now: number): void
{
    handleKeys();
    // Paused, time stands still and the scene stays drawn as it was.
    const paused = currentPhase() === "paused";
    if (previous !== null && !paused)
    {
        const passed = Math.min((now - previous) / 1000, 0.1);
        advanceIntro(passed);
        accumulator += passed * watchSpeed();
    }
    previous = now;
    while (accumulator >= step)
    {
        simulate(Number(isHeld("right")) - Number(isHeld("left")), Number(isHeld("down")) - Number(isHeld("up")));
        accumulator -= step;
    }
    // A frozen step shows where the last one ended, without blending back.
    draw(frozen > 0 ? 1 : accumulator / step);
    frameId = requestAnimationFrame(frame);
}

function holdLoop(): void
{
    held = true;
    cancelAnimationFrame(frameId);
    endIntro();
    setEffectsOff(true);
    setAudioQuiet(true);
    pointAway();
}

function syncLoop(): void
{
    if (held) {return;}
    // A hidden tab pauses the run, so it doesn't go on without the player.
    if (document.hidden) {pause();}
    setAudioQuiet(document.hidden || currentPhase() === "paused");
    clearControls();
    cancelAnimationFrame(frameId);
    previous = null;
    accumulator = 0;
    if (!document.hidden) {frameId = requestAnimationFrame(frame);}
}

// A check hook that changes the run drops its token, so the run no longer counts for the board.
function changesRun<Args extends unknown[], Result>(hook: (...args: Args) => Result): (...args: Args) => Result
{
    return (...args) =>
    {
        dropRun();
        return hook(...args);
    };
}

// The one deliberate global: the checks in tools/ pose the clock, camera and ship, steer the ship
// one step at a time and draw single frames. The next step places the camera behind the ship again.
interface StarwakeHandle {
    canvas: HTMLCanvasElement;
    /** Draws the current step. */
    draw(): void;
    readonly clock: Readonly<SceneClock>;
    setClock(time: Partial<SceneClock>): void;
    readonly camera: Readonly<WorldPoint>;
    setCamera(point: Partial<WorldPoint>): void;
    readonly ship: Readonly<Ship>;
    setShip(pose: Partial<Ship>): void;
    step(dx: number, dy: number): void;
    chunkCount(): number;
    frameStats(): FrameStats;
    /** Holds the fire button down or lets it go. */
    setFiring(on: boolean): void;
    shotCount(): number;
    /** Presses Z for the next step: a rocket pair, if the rack and cooldown allow. */
    fireRockets(): void;
    /** Rockets in flight, and left in the rack. */
    rocketCount(): number;
    rocketAmmo(): number;
    /** Rocket crates waiting in the air. */
    crateCount(): number;
    /** Puts an air enemy of a kind at a pose. */
    spawnEnemy(kind: AirKind, pose: EnemyPose): void;
    enemyCount(): number;
    /** Kills this run of one kind of enemy. */
    killsOf(kind: EnemyKind): number;
    /** The rooftop turret the world puts nearest a point, within some tiles, unless destroyed. */
    turretNear(x: number, y: number, within: number): ReturnType<typeof turretNear>;
    /** The venom bug nearest a point within some tiles, where it is now if awake, unless dead. */
    bugNear(x: number, y: number, within: number): ReturnType<typeof bugNear>;
    /** Turns the timed enemy spawner on or off. */
    setSpawning(on: boolean): void;
    /** Explosions still showing, fire and spark particles alive, and debris chunks alive. */
    explosionCount(): number;
    particleCount(): number;
    debrisCount(): number;
    /** Points and kills this run. */
    score(): number;
    kills(): number;
    /** Enemy orbs in flight. */
    enemyShotCount(): number;
    /** Keeps the ship from taking hits, or lets them land again. */
    setInvulnerable(on: boolean): void;
    /** Shield points left, whether the ship is flying or dead, and how often it died. */
    shield(): number;
    runState(): RunState;
    deaths(): number;
    /** Score popups still floating over the view. */
    popupCount(): number;
    /** Opens the field guide from the title. */
    openGuide(): void;
    /** Starts the fade to the next (1) or previous (-1) guide entry. */
    browseGuide(step: 1 | -1): void;
    /** Leaves the guide for the title. */
    closeGuide(): void;
    /** The guide entry showing and how many there are, and how many of its subject show in the view. */
    guide(): { index: number; count: number; subject: Subject; tile: { x: number; y: number }; zone: string; inView: number };
    /** Skips the title: starts a fresh run with the ship at the view centre (at stage 1's start, under auto-scroll). */
    startRun(): void;
    /** Jumps a run into stage `n`, `time` seconds into its course. */
    startStage(n: number, time: number): void;
    /** Seconds into the stage's course, the stage (0 for none) and whether it is cleared. */
    stageTime(): number;
    stage(): { level: number; cleared: boolean };
    /** The boss bar's name and fill, filling through the warning; null outside a boss fight. */
    bossBar(): ReturnType<typeof bossBar>;
    /** Whether the intro is playing in place of the title. */
    intro(): boolean;
    /** The screen the game is on, ships left this run and the best score so far. */
    phase(): Phase;
    lives(): number;
    highScore(): number;
    /** The audio context's state, voices sounding and whether muted. */
    audioState(): ReturnType<typeof audioState>;
    /** The soundtrack's loop bar, steps played and stem levels, and the threat level they follow. */
    musicState(): ReturnType<typeof musicState>;
    threat(): number;
    /** The zone a tile belongs to. */
    zoneAt(x: number, y: number): ReturnType<typeof zoneAt>;
    /** The scenery experiments' switches, and how to flip one. */
    readonly effects: Readonly<typeof effects>;
    setEffect(name: Effect, on: boolean): void;
    /** The tilt-shift pass's strengths, and how to change them. */
    readonly tilt: Readonly<typeof tilt>;
    setTilt(settings: Partial<Record<TiltSetting, number>>): void;
    /** The render scale of the passes after the pixel pass, and how to change it. */
    renderScale(): ReturnType<typeof renderScaleState>;
    setRenderScale(mode: RenderScale): void;
    /** How the stage fits the window (filling past whole pixels or not), and how to change it. */
    fit(): ReturnType<typeof fitState>;
    setFit(mode: Fit): void;
    /** Whether runs are in explore mode (no enemies, nothing hits the ship); with a value, uses that for this session. */
    explore(on?: boolean): boolean;
    /** Whether holding fire locks the heading; with a value, uses that for this session. */
    strafe(on?: boolean): boolean;
    /** Whether stage runs fly by the `?aim=track` trial's rules; with a value, uses that for this session. */
    aimTrack(on?: boolean): boolean;
    /** Whether runs in play mode auto-scroll and the title tours the courses; with a value, uses that for this session. */
    autoScroll(on?: boolean): boolean;
    /** The view's scroll position, scroll velocity and course time. */
    readonly view: Readonly<View>;
    /** The moment the game is at as a scene, and how to put one back. */
    scene(): Scene;
    loadScene(scene: Scene): void;
    /** Whether the title and pause show their two lines (links and controls); with a value, uses that for this session. */
    crtLines(on?: boolean): boolean;
    /** Draws the current step without message lines and returns it as a 1280 × 720 PNG data URL. */
    snapshot(): string;
    /** Whether this build talks to the scores service, whether the run has its token, whether the run that ended can be sent, the run's seconds so far, where game over's board screen is, the name picked there, whether the title shows the top 10 now, and what that says under its rows. */
    scores(): { enabled: boolean; token: boolean; canSend: boolean; seconds: number; screen: ScoreboardState; name: string; titleBoard: boolean; titleNotice: string };
    /** Sends the run that ended under this name, as the board screen does. */
    sendScore(name: string): ReturnType<typeof sendScore>;
    /** Loads the shared board, or null without one. */
    loadBoard(): ReturnType<typeof loadBoard>;
    /** The run being watched from the top 10, with how far it is and how fast it plays, or null. */
    watching(): ReturnType<typeof watchBar>;
    /** The run playing behind the title: whose it is, and the steps, checksums and first difference of its replay so far, or null. */
    titleRun(): PlaybackResult & { who: string } | null;
    /** The last stage run that ended in game over, as a recording, until the next one starts. */
    recording(): Uint8Array | null;
    /** Plays a recording to its end from the title, unseen, and says whether every checksum matched. */
    replay(recording: Uint8Array): PlaybackResult;
    /** The page's short check of itself on the real GPU; reload to play after it. */
    selfCheck: SelfCheck;
}
declare global
{
    interface Window {
        starwake: StarwakeHandle;
    }
}
window.starwake = { canvas, draw: () => { draw(); }, clock, setClock, camera, setCamera, ship, setShip: changesRun(setShip), step: simulate, chunkCount, frameStats, setFiring: (on: boolean) => { firingHook = on; }, shotCount, fireRockets: () => { rocketPressed = true; }, rocketCount, rocketAmmo, crateCount, spawnEnemy: changesRun(spawnEnemy), enemyCount, killsOf: kind => killsByKind[kind], turretNear, bugNear, setSpawning: changesRun(setSpawning), explosionCount, particleCount, debrisCount, score, kills, enemyShotCount, setInvulnerable: changesRun(setInvulnerable), shield, runState, deaths, popupCount, openGuide: startGuide, browseGuide, closeGuide: stopGuide, guide: () => ({ index: guideIndex(), count: guideEntries.length, subject: guideEntry().subject, tile: guideEntry().tile, zone: guideEntry().zone, inView: subjectsInView(guideEntry(), ship) }), startRun: beginRun, startStage: changesRun(enterStage), stageTime: () => view.courseTime, stage: () => ({ level: stageLevel(), cleared: stageResting() }), bossBar, intro: introPlaying, phase: currentPhase, lives, highScore, audioState, musicState, threat: threatLevel, zoneAt, effects, setEffect, tilt, setTilt: settings => { Object.assign(tilt, settings); }, renderScale: renderScaleState, setRenderScale, fit: fitState, setFit: mode =>
{
    setFit(mode);
    fit();
}, explore: on =>
{
    if (on !== undefined)
    {
        dropRun();
        setGameMode(on ? "explore" : "play");
    }
    return isExploring();
}, strafe: on =>
{
    if (on !== undefined) {setStrafe(on);}
    return strafeOn();
}, aimTrack: on =>
{
    if (on !== undefined)
    {
        dropRun();
        setAimTrack(on);
    }
    return aimTrackOn();
}, autoScroll: on =>
{
    if (on !== undefined)
    {
        dropRun();
        setAutoScroll(on);
    }
    return autoScrollEnabled();
}, crtLines: on =>
{
    if (on !== undefined) {crtLinesOn = on;}
    return crtLinesOn;
}, view, scene: currentScene, loadScene, snapshot: () => screenshot(() => { draw(1, false); }), scores: () => ({ enabled: scoresEnabled(), token: hasRunToken(), canSend: canSendScore(), seconds: runSeconds(), screen: scoreboardState(), name: pickedName(), titleBoard: currentPhase() === "title" && titleBoardShown(), titleNotice: titleNotice() }), sendScore, loadBoard, watching: () => watchBar(playback?.result.steps ?? 0, currentPhase()), titleRun: () => titleReplay && { who: titleReplay.run.name, ...titleReplay.playback.result }, recording: () => recording, replay, selfCheck: selfCheck({ ship, hold: holdLoop, startRun: beginRun, startStage: changesRun(enterStage), setFiring: on => { firingHook = on; }, step: simulate, draw }) };

function interrupt(): void
{
    if (held) {return;}
    pause();
    clearControls();
    syncPause();
}

// The frame as it is and where the ship shows in it, to move a run into another.
function framing(): { frame: FrameShape; width: number; ship: { x: number; y: number } }
{
    return { frame: frameShape(), width: viewWidth, ship: worldToScreen(ship.x, ship.y) };
}

// The frame changed under a paused run: the view moves to keep the ship inside, the boss along with it.
function reframeRun(before: ReturnType<typeof framing>): void
{
    reframe(view, ship);
    const now = worldToScreen(ship.x, ship.y);
    stageBoss()?.reframe?.(now.x - before.ship.x, now.y - before.ship.y, before.width);
    remember();
}

// The frame point under the pointer, through the glass the way the picture shows it.
function framePoint(event: PointerEvent): { x: number; y: number }
{
    const box = canvas.parentElement?.getBoundingClientRect() ?? new DOMRect();
    return stageToFrame((event.clientX - box.left) / box.width, (event.clientY - box.top) / box.height, effects.glass);
}

// The recording of the marked run under the pointer on the title's top 10, or null; a button over it comes first.
function runAt(event: PointerEvent): string | null
{
    if (currentPhase() !== "title" || touch?.blocked() || event.target instanceof HTMLButtonElement) {return null;}
    const { x, y } = framePoint(event);
    return tapAt(x, y);
}

function fit(): void
{
    // A watched run keeps the frame it was played in.
    const watched = watchedRun() ? frameShape() : undefined;
    if (touch)
    {
        const layout = touch.fit(fitState().mode === "fill");
        viewport = layout;
        const before = framing();
        if (!touch.blocked()) {resize(viewport, watched);}
        // Turning the phone doesn't touch a watched run.
        const changed = layout.changed && !watched;
        if (touch.blocked() || changed) {interrupt();}
        if (changed && currentPhase() === "paused" && !touch.blocked())
        {
            reframeRun(before);
            recorder?.reframe(before.frame, frameShape());
        }
        if (changed && currentPhase() === "guide" && !touch.blocked())
        {
            reframeStudio(guideEntry(), ship, before.width);
            remember();
        }
        touch.show();
    }
    else {resize(undefined, watched);}
}

fit();
loadTitleBoard();
draw();
syncLoop();
window.addEventListener("resize", fit);
if (touch)
{
    window.visualViewport?.addEventListener("resize", fit);
    window.visualViewport?.addEventListener("scroll", fit);
    document.addEventListener("freeze", interrupt);
    window.addEventListener("pagehide", interrupt);
    window.addEventListener("blur", interrupt);
    window.addEventListener("orientationchange", () =>
    {
        if (!watchedRun()) {interrupt();}
    });
    matchMedia("(orientation: portrait)").addEventListener("change", clearControls);
}
// F toggles fullscreen, straight from the key event, since browsers allow it only from a gesture;
// Escape leaves it too, and either way the resize that follows fits the stage again.
window.addEventListener("keydown", event =>
{
    if (event.code !== "KeyF" || event.repeat || !document.fullscreenEnabled || isTyping()) {return;}
    event.preventDefault();
    if (document.fullscreenElement) {void document.exitFullscreen();}
    else {void document.documentElement.requestFullscreen();}
});
// L and G open the log and GitHub straight from the key event, since browsers allow new tabs only
// from a gesture; with Shift they switch scenery experiments instead (see input.ts).
window.addEventListener("keydown", event =>
{
    const link: Link | undefined = event.code === "KeyL" ? "log" : event.code === "KeyG" ? "github" : undefined;
    if (!link || event.repeat || event.shiftKey || event.ctrlKey || event.metaKey || event.altKey || isTyping()) {return;}
    event.preventDefault();
    openLink(link);
});
// The top line's entries answer the mouse, found through the glass the way the picture shows them.
if (stage && !touch)
{
    const pointAt = (event: PointerEvent): Link | null =>
    {
        const { x, y } = framePoint(event);
        const link = linkAt(x, y, topLine(currentPhase()));
        return linkOpen(link, currentPhase()) ? link : null;
    };
    stage.addEventListener("pointermove", event =>
    {
        hover = pointAt(event);
        stage.style.cursor = hover ?? runAt(event) ? "pointer" : "";
    });
    stage.addEventListener("pointerleave", pointAway);
    stage.addEventListener("click", event =>
    {
        const link = pointAt(event);
        if (link) {openLink(link);}
    });
}
// A tap or click on a marked run plays it, whether the top 10 is open or only has its turn. The
// press finds the run, since it also ends the board's turn before the click.
let pressedRun: string | null = null;
window.addEventListener("pointerdown", event => { pressedRun = runAt(event); });
window.addEventListener("click", () =>
{
    if (!pressedRun || currentPhase() !== "title") {return;}
    if (!titleBoardOpen()) {openTitleBoard();}
    chooseRun(pressedRun);
    pressedRun = null;
    watchChosen();
});
document.addEventListener("visibilitychange", syncLoop);
