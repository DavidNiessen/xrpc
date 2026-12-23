import { definePlugin, type MediaSession, playbackTimes } from "@xrpc/sdk";
import { findTrack } from "@xrpc/sdk/music";

interface Settings {
  ignoreBrowsers: boolean;
  allow: string[];
  block: string[];
  activity: "auto" | "listening" | "watching";
  showPlayer: boolean;
  showPaused: boolean;
  lookup: boolean;
}

/** 308046B0AF4A39CB is how Windows names Firefox. */
const browsers =
  /chrom(e|ium)|ms-?edge|microsoft\.?edge|firefox|308046b0af4a39cb|librewolf|waterfox|floorp|zen[ ._-]?browser|\bopera\b|operasoftware|\bbrave|vivaldi|thebrowsercompany|\barc\b|safari|epiphany|falkon|plasma-browser-integration/i;
const videoPlayers =
  /vlc|mpv|mpc-?(hc|be)|potplayer|kmplayer|smplayer|celluloid|totem|showtime|haruna|zunevideo|movies|stremio|netflix|disney|primevideo|plex|jellyfin|kodi/i;

type Player = Pick<MediaSession, "app" | "appName">;

const nameOf = ({ app, appName }: Player) => `${app}\n${appName}`;

export const isBrowser = (player: Player) => browsers.test(nameOf(player));

/** Position of the first entry that fits, or -1. */
function matchIndex(player: Player, entries: string[]): number {
  const name = nameOf(player).toLowerCase();
  return entries.findIndex((entry) => {
    const text = entry.trim().toLowerCase();
    return text !== "" && name.includes(text);
  });
}

/** Playing beats paused, then the order of the allow list, then the session of the media keys. */
export function chooseSession(
  sessions: MediaSession[],
  settings: Pick<Settings, "ignoreBrowsers" | "allow" | "block" | "showPaused">,
): MediaSession | null {
  const allow = settings.allow.filter((entry) => entry.trim());
  const [best] = sessions
    .map((session) => ({ session, place: matchIndex(session, allow) }))
    .filter(
      ({ session, place }) =>
        session.title.trim() !== "" &&
        (session.state === "playing" || (session.state === "paused" && settings.showPaused)) &&
        (allow.length === 0 || place >= 0) &&
        matchIndex(session, settings.block) < 0 &&
        !(settings.ignoreBrowsers && isBrowser(session)),
    )
    .sort(
      (a, b) =>
        Number(b.session.state === "playing") - Number(a.session.state === "playing") ||
        a.place - b.place ||
        Number(b.session.current) - Number(a.session.current) ||
        Number(Boolean(b.session.artist)) - Number(Boolean(a.session.artist)),
    );
  return best?.session ?? null;
}

/** YouTube names channels like "Childish Gambino - Topic" and "ChildishGambinoVEVO". */
export const cleanArtist = (artist: string) =>
  artist
    .trim()
    .replace(/\s+-\s+topic$/i, "")
    .replace(/(?<=\S)vevo$/i, "")
    .trim();

/** YouTube titles often are "Artist - Song (Official Video)". */
export function cleanTitle(title: string, artist: string): string {
  const text = title
    .replace(/\s*[([](official|lyrics?|audio|visuali[sz]er)\b[^)\]]*[)\]]/gi, "")
    .trim();
  const prefix = `${artist} - `.toLowerCase();
  const short =
    artist && text.toLowerCase().startsWith(prefix) ? text.slice(prefix.length).trim() : text;
  return short || title.trim();
}

export default definePlugin<Settings>({
  async update(ctx) {
    const { settings } = ctx;
    const session = chooseSession(await ctx.media.sessions(), settings);
    if (!session) return null;

    const browser = isBrowser(session);
    const artist = cleanArtist(session.artist || session.albumArtist);
    const title = browser ? cleanTitle(session.title, artist) : session.title.trim();
    const listening =
      settings.activity === "auto"
        ? artist !== "" && !videoPlayers.test(nameOf(session))
        : settings.activity === "listening";
    const track =
      settings.lookup && artist && !session.artworkUrl
        ? await findTrack(ctx, { title, artist, album: session.album })
        : null;
    return {
      variables: {
        title,
        artist,
        album: session.album,
        player: settings.showPlayer ? session.appName || session.app : null,
        artwork: session.artworkUrl ?? track?.artwork,
        url: session.url ?? track?.url,
        paused: session.state === "paused",
        position: session.positionMs,
        duration: session.durationMs,
        ...playbackTimes(session),
      },
      presence: {
        type: listening ? "listening" : "watching",
        ...(settings.showPlayer ? {} : { name: listening ? "Music" : "a video" }),
      },
    };
  },
});
