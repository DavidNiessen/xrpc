/** Titles and keys, written the way the user wants them. */

/** What DJ versions are called when the song itself is meant. */
const plain =
  /^(?:(?:original|extended|radio|album|single|main|full|intro|outro|clean|dirty|explicit|quick|short|long|hit|mix|version|edit)[\s\-/&+]*)+$/i;

const brackets = /\s*[([]([^()[\]]*)[)\]]/g;

/** "Nights (Original Mix)" is just "Nights". Remixes and guests stay. */
export function cleanTitle(title: string): string {
  const short = title
    .replace(brackets, (part, content: string) => (plain.test(content.trim()) ? "" : part))
    .replace(/\s+-\s+(.+)$/, (part, content: string) => (plain.test(content.trim()) ? "" : part))
    .replace(/\s{2,}/g, " ")
    .trim();
  return short || title.trim();
}

/** Files without tags are often named "Artist - Title". */
export function splitTitle(title: string, artist: string): { title: string; artist: string } {
  const [, before, after] = /^(.+?)\s+[-–—]\s+(.+)$/.exec(title) ?? [];
  return artist || !before || !after ? { title, artist } : { title: after, artist: before };
}

export type KeyNotation = "shown" | "camelot" | "openkey" | "musical";

/** By number on the Camelot wheel. */
const MINOR = ["A♭m", "E♭m", "B♭m", "Fm", "Cm", "Gm", "Dm", "Am", "Em", "Bm", "F♯m", "D♭m"];
const MAJOR = ["B", "F♯", "D♭", "A♭", "E♭", "B♭", "F", "C", "G", "D", "A", "E"];

const SEMITONES: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

function semitone(name: string): number {
  const base = SEMITONES[name.charAt(0).toUpperCase()] ?? 0;
  const shift = /[#♯]/.test(name) ? 1 : /^.[b♭]/.test(name) ? -1 : 0;
  return (base + shift + 12) % 12;
}

interface Key {
  /** 1 to 12 on the Camelot wheel. */
  number: number;
  minor: boolean;
}

function parseKey(text: string): Key | null {
  const key = text.replace(/\s/g, "");
  const [, digits, letter = ""] = /^(\d{1,2})([ABmd])$/i.exec(key) ?? [];
  if (digits) {
    const number = Number(digits);
    if (number < 1 || number > 12) return null;
    // Open Key has the same circle, but starts elsewhere.
    if (/[md]/i.test(letter)) {
      return { number: ((number + 6) % 12) + 1, minor: letter.toLowerCase() === "m" };
    }
    return { number, minor: letter.toUpperCase() === "A" };
  }
  const [, note, mode = ""] = /^([A-G][#b♯♭]?)(m|min|maj)?$/.exec(key) ?? [];
  if (!note) return null;
  const minor = mode === "m" || mode === "min";
  const names = minor ? MINOR : MAJOR;
  return { number: names.findIndex((name) => semitone(name) === semitone(note)) + 1, minor };
}

/** Leaves a key alone that it cannot read. */
export function writeKey(text: string, notation: KeyNotation): string {
  const key = notation === "shown" ? null : parseKey(text);
  if (!key) return text;
  const { number, minor } = key;
  if (notation === "camelot") return `${number}${minor ? "A" : "B"}`;
  if (notation === "openkey") return `${((number + 4) % 12) + 1}${minor ? "m" : "d"}`;
  return (minor ? MINOR : MAJOR)[number - 1] ?? text;
}
