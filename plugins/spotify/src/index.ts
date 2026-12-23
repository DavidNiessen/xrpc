import { definePlugin, type MediaSession, playbackTimes } from "@xrpc/sdk";
import { findTrack } from "@xrpc/sdk/music";

interface Settings {
  showPaused: boolean;
  links: boolean;
  lookup: boolean;
}

/** Also matches spotifyd, spotify_player and the package of the Microsoft Store. */
const isSpotify = (app: string) => /spotify|^ncspot/i.test(app);

/** Ads arrive as songs without an artist, or with the name of the app as the title. */
export function isAd(song: Pick<MediaSession, "title" | "artist" | "url">): boolean {
  return (
    !song.artist.trim() ||
    /^(advertisement|spotify)$/i.test(song.title.trim()) ||
    /open\.spotify\.com\/ad\/|spotify:ad:/.test(song.url ?? "")
  );
}

const search = (...words: string[]) =>
  `https://open.spotify.com/search/${encodeURIComponent(words.join(" ").toWellFormed())}`;

export default definePlugin<Settings>({
  async update(ctx) {
    const { showPaused, links, lookup } = ctx.settings;
    const sessions = (await ctx.media.sessions()).filter(
      (session) => isSpotify(session.app) && session.title && session.state !== "stopped",
    );
    const song = sessions.find((session) => session.state === "playing") ?? sessions[0];
    if (!song || isAd(song)) return null;
    if (song.state === "paused" && !showPaused) return null;

    const artwork =
      song.artworkUrl ?? (lookup ? (await findTrack(ctx, song)).artwork : null) ?? null;
    return {
      variables: {
        title: song.title,
        artist: song.artist,
        album: song.album,
        artwork,
        url: links ? (song.url ?? search(song.artist, song.title)) : null,
        artistUrl: links ? `${search(song.artist)}/artists` : null,
        paused: song.state === "paused",
        position: song.positionMs,
        duration: song.durationMs,
        ...playbackTimes(song),
      },
    };
  },
});
