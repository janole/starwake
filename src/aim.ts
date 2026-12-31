// A trial of new flight and aim rules, on with `?aim=track` in the page's address for as long as the
// page is open and never kept: on a stage's course the ship rides the moving view and its bolts
// leave along the nose, which turns towards an enemy while fire is held. Runs flown by them are neither recorded nor scored on a board, since the
// normal game wouldn't replay them.

let tracking = new URLSearchParams(location.search).get("aim") === "track";

/** Whether the player's stage runs fly by the trial's rules; a replay never does. */
export function aimTrackOn(): boolean
{
    return tracking;
}

/** Turns the trial on or off for this session (for the checks). */
export function setAimTrack(on: boolean): void
{
    tracking = on;
}
