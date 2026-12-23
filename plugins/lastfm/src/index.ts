import { definePlugin, type PluginContext } from "@xrpc/sdk";
import { findTrack } from "@xrpc/sdk/music";

interface Settings {
  username: string;
  apiKey: string;
  showLast: boolean;
  lastHours: number;
  showPlays: boolean;
  showLoved: boolean;
  showTime: boolean;
  lookup: boolean;
}

interface Track {
  name: string;
  url?: string;
  artist: { name?: string; "#text"?: string; url?: string };
  album?: { "#text"?: string };
  image?: { size: string; "#text": string }[];
  loved?: string;
  date?: { uts: string };
  "@attr"?: { nowplaying?: string };
}

interface RecentTracks {
  recenttracks?: { track?: Track | Track[]; "@attr"?: { user?: string } };
}

const API = "https://ws.audioscrobbler.com/2.0/";
/** The grey star Last.fm shows for albums without a cover. */
const PLACEHOLDER = "2a96cbd8b46e442fc41c2b86b821562f";

/** Something the user has to fix, unlike an outage that passes on its own. */
class SetupError extends Error {}

function setupMessage(code: number | undefined, username: string): string | null {
  switch (code) {
    case 6:
      return `Last.fm does not know a user called "${username}".`;
    case 10:
      return "Last.fm does not accept the API key. Copy it again from last.fm/api/accounts.";
    case 17:
      return 'Your Last.fm profile hides what you listen to. Turn off "Hide recent listening information" in the privacy settings of Last.fm.';
    case 26:
      return "Last.fm has suspended this API key. Create a new one at last.fm/api/account/create.";
    default:
      return null;
  }
}

async function request<T>(
  ctx: PluginContext<Settings>,
  method: string,
  query: Record<string, string | number>,
): Promise<T> {
  const response = await ctx.http.fetch(API, {
    query: { method, ...query, api_key: ctx.settings.apiKey.trim(), format: "json" },
  });
  let body: (T & { error?: number; message?: string }) | null = null;
  try {
    body = response.json();
  } catch {
    // During outages Last.fm answers with an HTML page.
  }
  if (response.ok && body && !body.error) return body;
  throw new Error(`${body?.message ?? `status ${response.status}`}`, { cause: body?.error });
}

/** Last.fm sometimes answers with the songs of somebody else, so the name is checked. */
async function recentTrack(ctx: PluginContext<Settings>): Promise<Track | null> {
  const username = ctx.settings.username.trim();
  for (let attempt = 0; attempt < 2; attempt++) {
    let answer: RecentTracks;
    try {
      answer = await request(ctx, "user.getrecenttracks", {
        user: username,
        limit: 1,
        extended: 1,
      });
    } catch (error) {
      const code = error instanceof Error ? (error.cause as number | undefined) : undefined;
      const message = setupMessage(code, username);
      throw message ? new SetupError(message) : error;
    }
    const owner = answer.recenttracks?.["@attr"]?.user;
    if (!owner || owner.toLowerCase() === username.toLowerCase()) {
      return [answer.recenttracks?.track ?? []].flat()[0] ?? null;
    }
  }
  return null;
}

export function cover(images: Track["image"] = []): string | null {
  const url = images.findLast((image) => image["#text"])?.["#text"];
  return url?.startsWith("https://") && !url.includes(PLACEHOLDER) ? url : null;
}

export function ago(ms: number): string {
  const minutes = Math.max(1, Math.round(ms / 60_000));
  const [count, unit] = minutes < 60 ? [minutes, "minute"] : [Math.round(minutes / 60), "hour"];
  return `${count} ${unit}${count === 1 ? "" : "s"} ago`;
}

export const playsText = (plays: number) =>
  `${String(plays).replace(/\B(?=(\d{3})+$)/g, ",")} play${plays === 1 ? "" : "s"}`;

let current: { id: string; startedAt: number; plays: number | null } | null = null;

export default definePlugin<Settings>({
  activate() {
    current = null;
  },

  async update(ctx) {
    const { settings } = ctx;
    let track: Track | null;
    try {
      track = await recentTrack(ctx);
    } catch (error) {
      if (error instanceof SetupError) throw error;
      ctx.log.warn("Last.fm did not answer:", error);
      return null;
    }
    const playing = track?.["@attr"]?.nowplaying === "true";
    if (!playing) current = null;
    if (!track) return null;

    const age = Date.now() - Number(track.date?.uts ?? 0) * 1000;
    if (!playing && !(settings.showLast && age < settings.lastHours * 3_600_000)) return null;

    const title = track.name;
    const artist = track.artist.name ?? track.artist["#text"] ?? "";
    const album = track.album?.["#text"] ?? "";
    const id = `${artist}\n${title}`;
    let song = current;
    if (song?.id !== id) {
      song = { id, startedAt: Date.now(), plays: null };
      if (settings.showPlays) {
        try {
          const info = await request<{ track?: { userplaycount?: string } }>(ctx, "track.getinfo", {
            artist,
            track: title,
            username: settings.username.trim(),
          });
          song.plays = Number(info.track?.userplaycount) || null;
        } catch (error) {
          ctx.log.debug("No play count for this song:", error);
        }
      }
      // The last played song is remembered too, so that its count is not asked for every time.
      current = song;
    }

    const artwork =
      cover(track.image) ??
      (settings.lookup ? (await findTrack(ctx, { title, artist, album })).artwork : null);
    const plays = settings.showPlays ? song.plays : null;
    const artistUrl = `https://www.last.fm/music/${encodeURIComponent(artist.toWellFormed())}`;
    return {
      variables: {
        title,
        artist,
        album,
        artwork,
        url: track.url,
        artistUrl: track.artist.url || artistUrl,
        playing,
        playedAgo: playing ? null : ago(age),
        plays,
        playsText: plays && playsText(plays),
        loved: settings.showLoved && track.loved === "1",
        username: settings.username.trim(),
        profileUrl: `https://www.last.fm/user/${encodeURIComponent(settings.username.trim())}`,
        startedAt: playing && settings.showTime ? song.startedAt : null,
      },
    };
  },
});
