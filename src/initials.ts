// Picking three initials for the shared board, apart from any keys or buttons: each place cycles
// through A–Z then 0–9 or takes a typed one, the cursor moves between the three places, and the last initials sent are
// kept in storage, guarded like the high score, to start from next time.

/** Three initials being picked, and which of them the cursor is on. */
export interface Initials {
    chars: string[];
    cursor: number;
}

const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
const storageKey = "starwake.initials";
const length = 3;
const pattern = /^[A-Z0-9]{3}$/;

/** Starts from the initials last sent, or AAA, with the cursor on the first. */
export function rememberedInitials(): Initials
{
    let kept = "";
    try
    {
        kept = localStorage.getItem(storageKey) ?? "";
    }
    catch
    {
        // Session only.
    }
    const name = pattern.test(kept) ? kept : "A".repeat(length);
    return { chars: Array.from({ length }, (_, i) => name.charAt(i)), cursor: 0 };
}

/** Keeps initials that went on the board, to start from next time. */
export function rememberInitials(name: string): void
{
    if (!pattern.test(name)) {return;}
    try
    {
        localStorage.setItem(storageKey, name);
    }
    catch
    {
        // Session only.
    }
}

/** Steps the initial under the cursor through the alphabet, wrapping round both ways. */
export function changeInitial(picked: Initials, delta: number): void
{
    const index = alphabet.indexOf(picked.chars[picked.cursor] ?? "A");
    picked.chars[picked.cursor] = alphabet.charAt((index + delta + alphabet.length * Math.abs(delta)) % alphabet.length);
}

/** Sets the initial under the cursor to a typed letter or digit and moves on, staying on the last. */
export function typeInitial(picked: Initials, char: string): void
{
    if (!alphabet.includes(char) || char.length !== 1) {return;}
    picked.chars[picked.cursor] = char;
    moveCursor(picked, 1);
}

/** Moves the cursor to another place, stopping at the ends. */
export function moveCursor(picked: Initials, delta: number): void
{
    picked.cursor = Math.max(0, Math.min(length - 1, picked.cursor + delta));
}

/** The initials as one name. */
export function initialsName(picked: Initials): string
{
    return picked.chars.join("");
}
