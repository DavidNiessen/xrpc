import { definePlugin } from "@xrpc/sdk";
import { findTrack } from "@xrpc/sdk/music";
import { askServer, baseUrl } from "./server";

interface Settings {
  server: string;
  apiKey: string;
  username: string;
  content: string[];
  showPaused: boolean;
  lookup: boolean;
  serverIsPublic: boolean;
  publicAddress: string;
}

interface Item {
  Id: string;
  Name?: string | null;
  Type?: string;
  MediaType?: string;
  /** 100 ns each */
  RunTimeTicks?: number | null;
  ProductionYear?: number | null;
  Genres?: string[] | null;
  OfficialRating?: string | null;
  ProviderIds?: Record<string, string | null> | null;
  ImageTags?: Record<string, string | null> | null;
  SeriesName?: string | null;
  SeriesId?: string | null;
  SeriesPrimaryImageTag?: string | null;
  ParentIndexNumber?: number | null;
  IndexNumber?: number | null;
  Artists?: string[] | null;
  AlbumArtist?: string | null;
  Album?: string | null;
  AlbumId?: string | null;
  AlbumPrimaryImageTag?: string | null;
  CurrentProgram?: Item | null;
}

interface Session {
  UserName?: string | null;
  Client?: string | null;
  DeviceName?: string | null;
  NowPlayingItem?: Item | null;
  PlayState?: { PositionTicks?: number | null; IsPaused?: boolean } | null;
}

type Kind = "film" | "series" | "song" | "music video" | "live" | "video";

const TICKS_PER_MS = 10_000;

export function kindOf(item: Item): Kind {
  switch (item.Type) {
    case "Movie":
      return "film";
    case "Episode":
      return "series";
    case "MusicVideo":
      return "music video";
    case "TvChannel":
    case "LiveTvChannel":
    case "Program":
    case "LiveTvProgram":
      return "live";
    case "Audio":
    case "AudioBook":
      return "song";
    default:
      return item.MediaType === "Audio" ? "song" : "video";
  }
}

const contentOf = (kind: Kind) => (kind === "song" || kind === "music video" ? "music" : kind);

export function episodeCode(season?: number | null, episode?: number | null): string | null {
  if (episode == null) return null;
  const pad = (n: number) => String(n).padStart(2, "0");
  return season == null ? `E${pad(episode)}` : `S${pad(season)}E${pad(episode)}`;
}

/** The API key never becomes part of the address. Jellyfin serves images without one. */
export function imageUrl(settings: Settings, item: Item): string | null {
  if (!settings.serverIsPublic) return null;
  const base = baseUrl(settings.publicAddress.trim() || settings.server);
  if (!/^https:/i.test(base)) return null;
  const own = [item.Id, item.ImageTags?.Primary];
  const series = [item.SeriesId, item.SeriesPrimaryImageTag];
  const album = [item.AlbumId, item.AlbumPrimaryImageTag];
  const [id, tag] = [series, own, album].find(([id, tag]) => id && tag) ?? [];
  return id && tag
    ? `${base}/Items/${id}/Images/Primary?maxWidth=512&tag=${encodeURIComponent(tag)}`
    : null;
}

export default definePlugin<Settings>({
  async update(ctx) {
    const { settings } = ctx;
    const username = settings.username.trim().toLowerCase();
    const sessions = await askServer<Session[]>(ctx, {
      name: "Jellyfin",
      base: baseUrl(settings.server),
      path: "/Sessions",
      query: { activeWithinSeconds: 600 },
      headers: {
        accept: "application/json",
        authorization: `MediaBrowser Token="${encodeURIComponent(settings.apiKey.trim())}"`,
      },
      denied:
        "Jellyfin does not accept the API key. Create a new one in Jellyfin under Dashboard > API Keys.",
    });
    const candidates = (sessions ?? []).filter(
      ({ UserName, NowPlayingItem, PlayState }) =>
        UserName?.toLowerCase() === username &&
        NowPlayingItem &&
        NowPlayingItem.MediaType !== "Photo" &&
        settings.content.includes(contentOf(kindOf(NowPlayingItem))) &&
        (settings.showPaused || !PlayState?.IsPaused),
    );
    const session = candidates.find(({ PlayState }) => !PlayState?.IsPaused) ?? candidates[0];
    const item = session?.NowPlayingItem;
    if (!item) return null;

    const kind = kindOf(item);
    const title = item.Name ?? "";
    const artist = item.Artists?.join(", ") || item.AlbumArtist || "";
    const album = item.Album ?? "";
    const code = kind === "series" ? episodeCode(item.ParentIndexNumber, item.IndexNumber) : null;
    const genres = item.Genres?.slice(0, 2).join(", ") ?? "";
    const isMusic = contentOf(kind) === "music";

    let [headline, subline] = [title, ""];
    if (kind === "film") {
      headline = item.ProductionYear ? `${title} (${item.ProductionYear})` : title;
      subline = genres;
    } else if (kind === "series") {
      headline = item.SeriesName || title;
      subline = [code, item.SeriesName ? title : ""].filter(Boolean).join(" · ");
    } else if (kind === "live") {
      subline = item.CurrentProgram?.Name ?? "";
    } else if (isMusic) {
      subline = artist;
    }

    const paused = session.PlayState?.IsPaused === true;
    const ticks = session.PlayState?.PositionTicks;
    const position = ticks == null ? null : Math.round(ticks / TICKS_PER_MS);
    const duration = item.RunTimeTicks ? Math.round(item.RunTimeTicks / TICKS_PER_MS) : null;
    const startedAt = paused || position === null || kind === "live" ? null : Date.now() - position;
    const imdb = item.ProviderIds?.Imdb;
    return {
      variables: {
        headline,
        subline,
        kind,
        title,
        show: item.SeriesName,
        season: kind === "series" ? item.ParentIndexNumber : null,
        episode: kind === "series" ? item.IndexNumber : null,
        episodeCode: code,
        artist: isMusic ? artist : null,
        album: isMusic ? album : null,
        year: item.ProductionYear,
        genres,
        contentRating: item.OfficialRating,
        artwork:
          imageUrl(settings, item) ??
          (kind === "song" && settings.lookup
            ? (await findTrack(ctx, { title, artist, album, durationMs: duration })).artwork
            : null),
        imdbUrl: imdb ? `https://www.imdb.com/title/${encodeURIComponent(imdb)}/` : null,
        player: session.Client,
        device: session.DeviceName,
        user: session.UserName,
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
