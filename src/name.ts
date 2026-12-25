// Entering a name for the shared board, apart from any keys or buttons: 1 to 9 characters from A–Z
// and 0–9, typed one after the other or stepped through the alphabet at the cursor. The cursor runs
// from the first character to the place after the last, so a name has no holes. The last name sent
// is kept in storage, guarded like the high score, to start from next time.

/** A name being entered, and the place the cursor is on (its length: past the last character). */
export interface NameEntry {
    text: string;
    cursor: number;
}

const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
// The key dates from when names were three initials; keeping it keeps those.
const storageKey = "starwake.initials";
/** The most characters a name can have. */
export const nameLength = 9;
const pattern = /^[A-Z0-9]{1,9}$/;

/** Starts from the name last sent, or an empty one, with the cursor after it. */
export function rememberedName(): NameEntry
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
    const text = pattern.test(kept) ? kept : "";
    return { text, cursor: text.length };
}

/** Keeps a name that went on the board, to start from next time. */
export function rememberName(name: string): void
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

/** What a name keeps of any text: letters as capitals and digits, up to its length. */
export function cleanName(text: string): string
{
    return text.replaceAll(/[^A-Za-z0-9]/g, "").toUpperCase().slice(0, nameLength);
}

/** The place the cursor marks: with a full name, the last one. */
export function markedPlace(entry: NameEntry): number
{
    return Math.min(entry.cursor, nameLength - 1);
}

/** Steps the character at the cursor through the alphabet, wrapping round both ways; an empty place starts at either end of it. */
export function changeLetter(entry: NameEntry, delta: number): void
{
    entry.cursor = markedPlace(entry);
    const index = alphabet.indexOf(entry.text.charAt(entry.cursor) || (delta > 0 ? "9" : "A"));
    put(entry, alphabet.charAt((index + delta + alphabet.length * Math.abs(delta)) % alphabet.length));
}

/** Puts a typed letter or digit at the cursor and moves on; a full name takes no more at its end. */
export function typeLetter(entry: NameEntry, char: string): void
{
    if (char.length !== 1 || !alphabet.includes(char) || entry.cursor >= nameLength) {return;}
    put(entry, char);
    entry.cursor++;
}

/** Deletes the character before the cursor, closing the gap. */
export function deleteLetter(entry: NameEntry): void
{
    if (entry.cursor === 0) {return;}
    entry.cursor--;
    entry.text = entry.text.slice(0, entry.cursor) + entry.text.slice(entry.cursor + 1);
}

/** Moves the cursor to another place, stopping at the first and at the one after the last character. */
export function moveCursor(entry: NameEntry, delta: number): void
{
    entry.cursor = Math.max(0, Math.min(entry.text.length, markedPlace(entry) + delta));
}

function put(entry: NameEntry, char: string): void
{
    entry.text = entry.text.slice(0, entry.cursor) + char + entry.text.slice(entry.cursor + 1);
}
