import { definePlugin } from "@xrpc/sdk";
import { findTrack } from "@xrpc/sdk/music";
import { askServer, baseUrl } from "./server";

interface Settings {
  server: string;
  token: string;
  username: string;
  content: string[];
  hiddenLibraries: string[];
  showPaused: boolean;
  lookup: boolean;
}

/** Numbers may arrive as text, depending on the version of the server. */
type Numeric = number | string;

interface Item {
  type?: string;
  title?: string;
  /** Series of an episode or album artist of a song. */
  grandparentTitle?: string;
  /** Season of an episode or album of a song. */
  parentTitle?: string;
  parentIndex?: Numeric;
  index?: Numeric;
  /** Artist of a song if it differs from the album artist. */
  originalTitle?: string;
  year?: Numeric;
  contentRating?: string;
  Genre?: { tag?: string }[];
  librarySectionTitle?: string;
  /** Milliseconds */
  duration?: Numeric;
  viewOffset?: Numeric;
  live?: Numeric | boolean;
  ratingKey?: string;
  sessionKey?: string;
  User?: { title?: string };
  Player?: { title?: string; product?: string; state?: string };
}

type Kind = "film" | "series" | "song" | "live" | "video";

const number = (value: Numeric | undefined) => {
  const result = Number(value);
  return value === undefined || value === "" || !Number.isFinite(result) ? null : result;
};

export function kindOf(item: Item): Kind | null {
  if (["1", "true"].includes(String(item.live))) return "live";
  switch (item.type) {
    case "movie":
      return "film";
    case "episode":
      return "series";
    case "track":
      return "song";
    case "photo":
      return null;
    default:
      return "video";
  }
}

export function episodeCode(season: number | null, episode: number | null): string | null {
  if (episode === null) return null;
  const pad = (n: number) => String(n).padStart(2, "0");
  return season === null ? `E${pad(episode)}` : `S${pad(season)}E${pad(episode)}`;
}

/** Players report the position only every ten seconds or so. */
const REPORT_GAP = 15_000;
let anchor: { id: string; startedAt: number } | null = null;

/**
 * A late report makes the start look later than it was, never earlier. So the
 * earliest start is the right one, until it moves by more than a late report.
 */
export function steadyStart(id: string, startedAt: number): number {
  const late = startedAt - (anchor?.startedAt ?? 0);
  if (anchor?.id !== id || late < 0 || late > REPORT_GAP) anchor = { id, startedAt };
  return anchor.startedAt;
}

export default definePlugin<Settings>({
  activate() {
    anchor = null;
  },

  async update(ctx) {
    const { settings } = ctx;
    const username = settings.username.trim().toLowerCase();
    const hidden = settings.hiddenLibraries.map((name) => name.trim().toLowerCase());
    const answer = await askServer<{ MediaContainer?: { Metadata?: Item[] } }>(ctx, {
      name: "Plex",
      base: baseUrl(settings.server),
      path: "/status/sessions",
      headers: { accept: "application/json", "x-plex-token": settings.token.trim() },
      denied:
        "Plex does not accept the token. It has to belong to the account that owns the server, and it changes when you change your password.",
    });
    const candidates = (answer?.MediaContainer?.Metadata ?? []).flatMap((item) => {
      const kind = kindOf(item);
      const paused = item.Player?.state === "paused";
      const visible =
        kind !== null &&
        item.User?.title?.toLowerCase() === username &&
        settings.content.includes(kind === "song" ? "music" : kind) &&
        !hidden.includes((item.librarySectionTitle ?? "").trim().toLowerCase() || "\n") &&
        (settings.showPaused || !paused);
      return visible ? [{ item, kind, paused }] : [];
    });
    const found = candidates.find(({ paused }) => !paused) ?? candidates[0];
    if (!found || found.paused) anchor = null;
    if (!found) return null;

    const { item, kind, paused } = found;
    const title = item.title ?? "";
    const artist = kind === "song" ? (item.originalTitle ?? item.grandparentTitle ?? "") : "";
    const album = kind === "song" ? (item.parentTitle ?? "") : "";
    const show = kind === "series" || kind === "live" ? (item.grandparentTitle ?? "") : "";
    const season = kind === "series" ? number(item.parentIndex) : null;
    const episode = kind === "series" ? number(item.index) : null;
    const code = episodeCode(season, episode);
    const year = number(item.year);
    const genres = (item.Genre ?? [])
      .flatMap(({ tag }) => tag ?? [])
      .slice(0, 2)
      .join(", ");

    let [headline, subline] = [show || title, artist];
    if (kind === "film") {
      headline = year ? `${title} (${year})` : title;
      subline = genres;
    } else if (show) {
      subline = [code, title].filter(Boolean).join(" · ");
    }

    const position = number(item.viewOffset);
    const duration = number(item.duration);
    const startedAt =
      paused || position === null || kind === "live"
        ? null
        : steadyStart(`${item.sessionKey}/${item.ratingKey}`, Date.now() - position);
    return {
      variables: {
        headline,
        subline,
        kind,
        title,
        show,
        season,
        episode,
        episodeCode: code,
        artist,
        album,
        year,
        genres,
        contentRating: item.contentRating,
        library: item.librarySectionTitle,
        artwork:
          kind === "song" && settings.lookup
            ? (await findTrack(ctx, { title, artist, album, durationMs: duration })).artwork
            : null,
        player: item.Player?.product,
        device: item.Player?.title,
        user: item.User?.title,
        paused,
        position,
        duration,
        startedAt,
        endsAt: startedAt !== null && duration ? startedAt + duration : null,
      },
      presence: { type: kind === "song" ? "listening" : "watching" },
    };
  },
});
