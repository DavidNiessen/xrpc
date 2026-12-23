import { definePlugin } from "@xrpc/sdk";
import { findTrack } from "@xrpc/sdk/music";
import { mediaType, parseFileName } from "./filename";

/** Part of the plugin runtime. */

interface Settings {
  server: string;
  password: string;
  hidden: string[];
  showPaused: boolean;
  lookup: boolean;
}

interface Meta {
  filename?: string;
  title?: string;
  artist?: string;
  album?: string;
  /** Title of the current song of a radio station. */
  now_playing?: string;
  artwork_url?: string;
  show_name?: string;
  season?: string;
  episode?: string;
}

interface Status {
  state?: "playing" | "paused" | "stopped";
  /** Seconds */
  time?: number;
  /** Seconds, 0 or -1 for streams */
  length?: number;
  rate?: number;
  /** Only while there is a picture. */
  aspectratio?: string;
  information?: { category?: { meta?: Meta } };
}

type Kind = "video" | "series" | "song" | "stream";

/** VLC takes the password in UTF-8, btoa only takes single bytes. */
export const basicAuth = (password: string) =>
  `Basic ${btoa(
    `:${encodeURIComponent(password).replace(/%([0-9A-F]{2})/g, (_, hex) =>
      String.fromCharCode(Number.parseInt(hex, 16)),
    )}`,
  )}`;

const statusUrl = (server: string) => {
  const text = server.trim().replace(/\/+$/, "");
  return `${/^https?:\/\//i.test(text) ? text : `http://${text}`}/requests/status.json`;
};

export function episodeCode(season: number | null, episode: number | null): string | null {
  if (episode === null) return null;
  const pad = (n: number) => String(n).padStart(2, "0");
  return season === null ? `E${pad(episode)}` : `S${pad(season)}E${pad(episode)}`;
}

const wholeNumber = (text: string | undefined) =>
  text && /^\d+$/.test(text) ? Number(text) : null;

export function describe(meta: Meta, hasPicture: boolean) {
  const filename = meta.filename ?? "";
  const type = mediaType(filename);
  const file = parseFileName(filename);
  const artist = meta.artist?.trim() ?? "";
  const embedded = meta.title?.trim() ?? "";
  const parts = {
    kind: "video" as Kind,
    title: file.title,
    show: null as string | null,
    season: null as number | null,
    episode: null as number | null,
    year: null as number | null,
    artist: null as string | null,
    album: null as string | null,
  };

  if (type === null) {
    // An address says nothing, so the title of the stream has to do.
    const title = meta.now_playing?.trim() || embedded || file.title;
    return { ...parts, kind: hasPicture ? "stream" : ("song" as Kind), title, artist };
  }
  if (type === "audio") {
    const title = embedded || file.title;
    return { ...parts, kind: "song" as Kind, title, artist, album: meta.album?.trim() ?? "" };
  }
  const show = meta.show_name?.trim();
  if (show || file.episode !== null) {
    return {
      ...parts,
      kind: "series" as Kind,
      title: file.episodeTitle || (show ? embedded : ""),
      show: show || file.title,
      season: wholeNumber(meta.season) ?? file.season,
      episode: wholeNumber(meta.episode) ?? file.episode,
      year: file.year,
    };
  }
  // File names are cleaner than embedded titles, which often advertise a release.
  return { ...parts, year: file.year };
}

export default definePlugin<Settings>({
  async update(ctx) {
    const { settings } = ctx;
    let status: Status;
    try {
      const response = await ctx.http.fetch(statusUrl(settings.server), {
        headers: { authorization: basicAuth(settings.password) },
      });
      if (response.status === 401) {
        throw new RangeError("VLC does not accept the password. Compare it with the one in VLC.");
      }
      if (!response.ok) throw new Error(`status ${response.status}`);
      status = response.json<Status>();
    } catch (error) {
      if (error instanceof RangeError) throw error;
      // VLC is closed most of the time, so this is no failure.
      ctx.log.debug("VLC does not answer:", error);
      return null;
    }
    const paused = status.state === "paused";
    if (status.state !== "playing" && !(paused && settings.showPaused)) return null;

    const meta = status.information?.category?.meta ?? {};
    if (!meta.filename && !meta.title) return null;
    const names = `${meta.filename ?? ""}\n${meta.title ?? ""}\n${meta.now_playing ?? ""}`;
    const isHidden = settings.hidden.some((entry) => {
      const text = entry.trim().toLowerCase();
      return text !== "" && names.toLowerCase().includes(text);
    });
    if (isHidden) return null;

    const media = describe(meta, status.aspectratio !== undefined);
    const code = episodeCode(media.season, media.episode);
    const isSong = media.kind === "song";
    const cover = meta.artwork_url?.startsWith("https://") ? meta.artwork_url : null;
    const track =
      isSong && !cover && settings.lookup && media.artist
        ? await findTrack(ctx, {
            title: media.title,
            artist: media.artist,
            album: media.album ?? "",
            durationMs: (status.length ?? 0) > 0 ? (status.length ?? 0) * 1000 : null,
          })
        : null;

    const position = Math.max(0, status.time ?? 0) * 1000;
    const duration = (status.length ?? 0) > 0 ? (status.length ?? 0) * 1000 : null;
    // At double speed, the progress bar of Discord has to be half as long.
    const rate = status.rate && status.rate > 0 ? status.rate : 1;
    const startedAt = paused ? null : Math.round(Date.now() - position / rate);
    return {
      variables: {
        headline: media.show ?? media.title,
        subline: media.show
          ? [code, media.title].filter(Boolean).join(" · ")
          : media.artist || media.year,
        kind: media.kind,
        title: media.title,
        show: media.show,
        season: media.season,
        episode: media.episode,
        episodeCode: code,
        year: media.year,
        artist: media.artist,
        album: media.album,
        artwork: cover ?? track?.artwork,
        filename: meta.filename,
        paused,
        position,
        duration,
        startedAt,
        endsAt: startedAt !== null && duration ? Math.round(startedAt + duration / rate) : null,
      },
      presence: { type: isSong ? "listening" : "watching" },
    };
  },
});
