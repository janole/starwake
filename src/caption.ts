// Sentences typed one at a time at a pace that can be read along, for the field guide's narration
// and the intro's story.

/** When the first sentence starts, how long a finished one holds, and the pause before the next, in seconds. */
export interface CaptionPace {
    start: number;
    hold: number;
    gap: number;
}

// Characters typed a second.
const typeRate = 18;

/** The sentence under way at a time and how many of its characters are typed, or null before the first and in a pause. Past the last, it holds. */
export function captionAt(sentences: readonly string[], pace: CaptionPace, at: number): { index: number; typed: number } | null
{
    let time = at - pace.start;
    for (const [index, { length }] of sentences.entries())
    {
        if (time < 0) {return null;}
        const typing = length / typeRate;
        if (time < typing) {return { index, typed: Math.floor(time * typeRate) };}
        if (index === sentences.length - 1 || time < typing + pace.hold) {return { index, typed: length };}
        time -= typing + pace.hold + pace.gap;
    }
    return null;
}

/** When the last sentence is fully typed. */
export function captionTyped(sentences: readonly string[], pace: CaptionPace): number
{
    const typing = sentences.reduce((sum, { length }) => sum + length / typeRate, 0);
    return pace.start + typing + (sentences.length - 1) * (pace.hold + pace.gap);
}
