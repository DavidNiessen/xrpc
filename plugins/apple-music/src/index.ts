import { definePlugin, playbackTimes } from "@xrpc/sdk";
import { findTrack } from "@xrpc/sdk/music";

interface Settings {
  showPaused: boolean;
  lookup: boolean;
  country: string;
}

const isAppleMusic = (app: string) => /apple\.?music|^itunes(\.exe)?$|apple.*itunes/i.test(app);

/** The Windows app reports "Artist — Album" as the artist and leaves the album empty. */
export function splitArtist(artist: string, album: string): { artist: string; album: string } {
  const at = artist.lastIndexOf(" — ");
  if (album || at < 0) return { artist, album };
  return { artist: artist.slice(0, at), album: artist.slice(at + 3) };
}

export default definePlugin<Settings>({
  async update(ctx) {
    const sessions = await ctx.media.sessions();
    const song = sessions.find((session) => isAppleMusic(session.app) && session.title);
    if (!song || song.state === "stopped") return null;
    if (song.state === "paused" && !ctx.settings.showPaused) return null;

    const { artist, album } = splitArtist(song.artist, song.album);
    const track = ctx.settings.lookup
      ? await findTrack(ctx, { title: song.title, artist, album }, ctx.settings.country || "us")
      : null;
    return {
      variables: {
        title: song.title,
        artist,
        album,
        artwork: song.artworkUrl ?? track?.artwork,
        url: song.url ?? track?.url,
        artistUrl: track?.artistUrl,
        paused: song.state === "paused",
        duration: song.durationMs,
        ...playbackTimes(song),
      },
    };
  },
});
