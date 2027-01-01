import { definePlugin, type Play, type PresenceTemplate, TemporaryError } from "@xrpc/sdk";
import { cleanTitle, findTrack, type KeyNotation, splitTitle, writeKey } from "@xrpc/sdk/music";
import { type Choice, findCurrent, findSet } from "./set";

interface Settings {
  deck: Choice["deck"];
  patience: number;
  headline: "listening" | "track" | "playing";
  hide: string[];
  cleanTitles: boolean;
  keys: KeyNotation;
  lookup: boolean;
}

/** On its very first start, djay takes a moment to create its library. */
const STARTING = 30_000;
const IDLE = { nextUpdate: 10_000 };

let missingSince: number | null = null;

/** What the line next to the name changes about the presence in the manifest. */
const headlines: Record<Settings["headline"], Partial<PresenceTemplate>> = {
  listening: {},
  track: { statusDisplay: "details" },
  // Discord draws no progress bar and no third line on cards that say "Playing".
  playing: {
    type: "playing",
    state: "[[{artist} · ]][[{bpm|round} BPM · ]][[{key} · ]][[Deck {deck}]]",
    timestamps: { mode: "custom", start: "{startedAt}" },
  },
};

function describe(play: Play, settings: Settings) {
  const { title, artist } = splitTitle(play.title, play.artist);
  return { title: settings.cleanTitles ? cleanTitle(title) : title, artist };
}

export default definePlugin<Settings>({
  async update(ctx) {
    const { settings } = ctx;
    const { state, plays } = await ctx.history.read("djay");
    const now = Date.now();
    if (state === "missing") {
      missingSince ??= now;
      if (now - missingSince < STARTING) return IDLE;
      throw new TemporaryError(
        "djay Pro is open, but its library is not in your Music folder, where this plugin looks for it.",
      );
    }
    missingSince = null;
    if (state === "closed") return IDLE;

    const words = settings.hide.map((word) => word.trim().toLowerCase()).filter(Boolean);
    const isHidden = ({ title, artist }: Play) => {
      const text = `${artist} ${title}`.toLowerCase();
      return words.some((word) => text.includes(word));
    };
    const choice = { deck: settings.deck, patience: settings.patience * 1000, isHidden };
    const play = findCurrent(plays, choice, now);
    if (!play) return null;

    const { title, artist } = describe(play, settings);
    const track = settings.lookup
      ? await findTrack(ctx, {
          title: cleanTitle(title),
          artist,
          album: "",
          durationMs: play.durationMs,
        })
      : null;
    const set = findSet(plays, play);
    const last = set.last && !isHidden(set.last) ? describe(set.last, settings) : null;
    return {
      variables: {
        title,
        artist,
        bpm: play.bpm,
        key: play.key && writeKey(play.key, settings.keys),
        deck: play.deck,
        duration: play.durationMs,
        startedAt: play.startedAt,
        endsAt: play.durationMs && play.startedAt + play.durationMs,
        artwork: track?.artwork,
        url: track?.url,
        artistUrl: track?.artistUrl,
        lastTitle: last?.title,
        lastArtist: last?.artist,
        trackNumber: set.tracks,
        setStartedAt: set.startedAt,
      },
      presence: headlines[settings.headline],
    };
  },
});
