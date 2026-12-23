import type { JsonValue, MediaSession, PluginContext } from "./index";

export interface TrackInfo {
  artwork: string | null;
  /** Page of the song on Apple Music. */
  url: string | null;
  artistUrl: string | null;
  [key: string]: JsonValue;
}

interface SearchResult {
  trackName?: string;
  artistName?: string;
  collectionName?: string;
  artworkUrl100?: string;
  trackViewUrl?: string;
  artistViewUrl?: string;
}

const CACHE_KEY = "tracks";
const CACHE_SIZE = 200;
const nothing: TrackInfo = { artwork: null, url: null, artistUrl: null };

/** Letters and digits only, so that "(feat. X)" and accents do not prevent a match. */
export function normalizeTitle(text: string): string {
  return text
    .toLowerCase()
    .replace(/[([].*?[)\]]/g, "")
    .replace(/\s-\s.*$/, "")
    .normalize("NFKD")
    .replace(/[^\p{L}\p{N}]/gu, "");
}

function score(result: SearchResult, song: Pick<MediaSession, "title" | "artist" | "album">) {
  const same = (a = "", b = "") => {
    const [x, y] = [normalizeTitle(a), normalizeTitle(b)];
    if (!x || !y) return 0;
    if (x === y) return 2;
    return x.includes(y) || y.includes(x) ? 1 : 0;
  };
  const title = same(result.trackName, song.title);
  const artist = same(result.artistName, song.artist);
  return title && artist ? title * 4 + artist * 2 + same(result.collectionName, song.album) : 0;
}

/**
 * Finds cover and links of a song through the iTunes Search API and remembers
 * the result. Needs `network: ["itunes.apple.com"]`.
 */
export async function findTrack(
  ctx: Pick<PluginContext, "http" | "storage" | "log">,
  song: Pick<MediaSession, "title" | "artist" | "album">,
  country = "us",
): Promise<TrackInfo> {
  if (!song.title || !song.artist) return nothing;
  const id = [country, song.artist, song.title, song.album].map(normalizeTitle).join("|");
  const cache = (await ctx.storage.get<Record<string, TrackInfo>>(CACHE_KEY)) ?? {};
  const known = cache[id];
  if (known) return known;

  let results: SearchResult[];
  try {
    const response = await ctx.http.fetch("https://itunes.apple.com/search", {
      query: { term: `${song.artist} ${song.title}`, entity: "song", limit: 25, country },
    });
    if (!response.ok) throw new Error(`status ${response.status}`);
    results = response.json<{ results: SearchResult[] }>().results;
  } catch (error) {
    // Not cached, so the next update tries again.
    ctx.log.warn("Cover lookup failed:", error);
    return nothing;
  }
  const [best] = results
    .map((result) => ({ result, points: score(result, song) }))
    .filter(({ points }) => points > 0)
    .sort((a, b) => b.points - a.points);
  const track: TrackInfo = {
    artwork: best?.result.artworkUrl100?.replace("100x100bb", "512x512bb") ?? null,
    url: best?.result.trackViewUrl ?? null,
    artistUrl: best?.result.artistViewUrl ?? null,
  };
  const entries = [...Object.entries(cache), [id, track] as const].slice(-CACHE_SIZE);
  await ctx.storage.set(CACHE_KEY, Object.fromEntries(entries));
  return track;
}
