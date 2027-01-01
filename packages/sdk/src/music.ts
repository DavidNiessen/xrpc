import type { JsonValue, MediaSession, PluginContext } from "./index";

export interface TrackInfo {
  artwork: string | null;
  /** Page of the song on Apple Music. */
  url: string | null;
  artistUrl: string | null;
  [key: string]: JsonValue;
}

export type Song = Pick<MediaSession, "title" | "artist" | "album"> &
  Partial<Pick<MediaSession, "durationMs">>;

/** A search result in the same form, whoever it came from. */
interface Result extends TrackInfo {
  title: string;
  artist: string;
  album: string;
  durationMs: number | null;
}

/** An answer that is incomplete is only good for a while. */
interface Known extends TrackInfo {
  until: number | null;
}

const CACHE_KEY = "tracks";
const CACHE_SIZE = 200;
const DAY = 24 * 60 * 60 * 1000;
const AFTER_FAILURE = 60 * 1000;
const nothing: TrackInfo = { artwork: null, url: null, artistUrl: null };

const letters = (text: string) =>
  text
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^\p{L}\p{N}]/gu, "");

/** Letters and digits only, so that "(feat. X)" and accents do not prevent a match. */
export function normalizeTitle(text: string): string {
  return letters(text.replace(/[([].*?[)\]]/g, "").replace(/\s-\s.*$/, ""));
}

/** What is in brackets or after a dash, unless every version of the song could have it. */
function versionOf(title: string): string {
  const parts = [...title.matchAll(/[([](.*?)[)\]]/g)].map(([, part = ""]) => part);
  const [, dashed] = /\s-\s(.*)$/.exec(title.replace(/[([].*?[)\]]/g, "")) ?? [];
  return [...parts, dashed ?? ""]
    .filter((part) => !/^(feat|ft|featuring|with|prod)\b|remaster|explicit|bonus/i.test(part))
    .map(letters)
    .join("");
}

/** Versions that come with a cover of their own. */
const ownCover = /remix|mix$|live|instrumental|karaoke|acoustic|demo|cover|spedup|slowed/;

/** How well a result fits, or 0 if it is another song. */
function score(result: Result, song: Song): number {
  const same = (x: string, y: string) => {
    if (!x || !y) return 0;
    if (x === y) return 2;
    return x.includes(y) || y.includes(x) ? 1 : 0;
  };
  const title = same(normalizeTitle(result.title), normalizeTitle(song.title));
  // One side often lists everybody and the other only the first.
  const artist = same(letters(result.artist), letters(song.artist));
  if (!title || !artist) return 0;
  const versions = [versionOf(result.title), versionOf(song.title)] as const;
  const sameVersion = versions[0] === versions[1];
  if (!sameVersion && versions.some((version) => ownCover.test(version))) return 0;
  const apart =
    result.durationMs && song.durationMs ? Math.abs(result.durationMs - song.durationMs) : null;
  return (
    title * 8 +
    artist * 4 +
    (sameVersion ? 3 : 0) +
    same(normalizeTitle(result.album), normalizeTitle(song.album)) +
    (apart === null ? 0 : apart < 2500 ? 2 : apart > 20_000 ? -2 : 0)
  );
}

interface AppleResults {
  results: {
    trackName?: string;
    artistName?: string;
    collectionName?: string;
    trackTimeMillis?: number;
    artworkUrl100?: string;
    trackViewUrl?: string;
    artistViewUrl?: string;
  }[];
}

interface DeezerResults {
  data?: {
    title?: string;
    duration?: number;
    artist?: { name?: string };
    album?: { title?: string; cover_big?: string };
  }[];
}

type Http = Pick<PluginContext, "http">;

async function searchApple({ http }: Http, song: Song, country: string): Promise<Result[]> {
  const response = await http.fetch("https://itunes.apple.com/search", {
    query: { term: `${song.artist} ${song.title}`, entity: "song", limit: 25, country },
  });
  if (!response.ok) throw new Error(`Apple answered with status ${response.status}`);
  return response.json<AppleResults>().results.map((result) => ({
    title: result.trackName ?? "",
    artist: result.artistName ?? "",
    album: result.collectionName ?? "",
    durationMs: result.trackTimeMillis ?? null,
    artwork: result.artworkUrl100?.replace("100x100bb", "512x512bb") ?? null,
    url: result.trackViewUrl ?? null,
    artistUrl: result.artistViewUrl ?? null,
  }));
}

async function searchDeezer({ http }: Http, song: Song): Promise<Result[]> {
  const response = await http.fetch("https://api.deezer.com/search", {
    query: { q: `${song.artist} ${song.title}`, limit: 25 },
  });
  // Too many requests are reported with the status 200.
  const { data } = response.json<DeezerResults>();
  if (!response.ok || !data) throw new Error(`Deezer answered with status ${response.status}`);
  return data.map((result) => ({
    ...nothing,
    title: result.title ?? "",
    artist: result.artist?.name ?? "",
    album: result.album?.title ?? "",
    durationMs: result.duration ? result.duration * 1000 : null,
    artwork: result.album?.cover_big ?? null,
  }));
}

function pick(results: Result[], song: Song): Result | null {
  let best: { result: Result; points: number } | null = null;
  for (const result of results) {
    const points = score(result, song);
    if (points > 0 && points > (best?.points ?? 0)) best = { result, points };
  }
  return best?.result ?? null;
}

/**
 * Finds cover and links of a song and remembers the result. Apple's search comes
 * first. It leaves out songs that can be streamed but not bought, so Deezer is
 * asked for a cover when Apple has none.
 *
 * Needs `network: ["itunes.apple.com", "api.deezer.com"]` and
 * `images: ["*.mzstatic.com", "*.dzcdn.net"]`.
 */
export async function findTrack(
  ctx: Pick<PluginContext, "http" | "storage" | "log">,
  song: Song,
  country = "us",
): Promise<TrackInfo> {
  if (!song.title || !song.artist) return nothing;
  const id = [
    country,
    letters(song.artist),
    normalizeTitle(song.title),
    versionOf(song.title),
    normalizeTitle(song.album),
  ].join("|");
  const cache = (await ctx.storage.get<Record<string, Known>>(CACHE_KEY)) ?? {};
  const known = cache[id];
  if (known && (known.until === null || known.until > Date.now())) return known;

  let failed = false;
  const ask = async (search: () => Promise<Result[]>) => {
    try {
      return pick(await search(), song);
    } catch (error) {
      failed = true;
      ctx.log.warn("Cover lookup failed:", error);
      return null;
    }
  };
  const apple = await ask(() => searchApple(ctx, song, country));
  const deezer = apple?.artwork ? null : await ask(() => searchDeezer(ctx, song));

  const track: Known = {
    artwork: apple?.artwork ?? deezer?.artwork ?? known?.artwork ?? null,
    url: apple?.url ?? known?.url ?? null,
    artistUrl: apple?.artistUrl ?? known?.artistUrl ?? null,
    until: apple?.artwork ? null : Date.now() + (failed ? AFTER_FAILURE : DAY),
  };
  const { [id]: _, ...others } = cache;
  const entries = [...Object.entries(others), [id, track] as const].slice(-CACHE_SIZE);
  await ctx.storage.set(CACHE_KEY, Object.fromEntries(entries));
  return track;
}

/** What DJ versions are called when the song itself is meant. */
const plainVersion =
  /^(?:(?:original|extended|radio|album|single|main|full|intro|outro|clean|dirty|explicit|quick|short|long|hit|mix|version|edit)[\s\-/&+]*)+$/i;

const brackets = /\s*[([]([^()[\]]*)[)\]]/g;

/** "Nights (Original Mix)" is just "Nights". Remixes and guests stay. */
export function cleanTitle(title: string): string {
  const short = title
    .replace(brackets, (part, content: string) => (plainVersion.test(content.trim()) ? "" : part))
    .replace(/\s+-\s+(.+)$/, (part, content: string) =>
      plainVersion.test(content.trim()) ? "" : part,
    )
    .replace(/\s{2,}/g, " ")
    .trim();
  return short || title.trim();
}

/** Files without tags are often named "Artist - Title". */
export function splitTitle(title: string, artist: string): { title: string; artist: string } {
  const [, before, after] = /^(.+?)\s+[-–—]\s+(.+)$/.exec(title) ?? [];
  return artist || !before || !after ? { title, artist } : { title: after, artist: before };
}

/** `shown` leaves a key as it is. */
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

/** Reads Camelot, Open Key and names. */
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

/** Writes a musical key in another notation. Leaves a key alone that it cannot read. */
export function writeKey(text: string, notation: KeyNotation): string {
  const key = notation === "shown" ? null : parseKey(text);
  if (!key) return text;
  const { number, minor } = key;
  if (notation === "camelot") return `${number}${minor ? "A" : "B"}`;
  if (notation === "openkey") return `${((number + 4) % 12) + 1}${minor ? "m" : "d"}`;
  return (minor ? MINOR : MAJOR)[number - 1] ?? text;
}
