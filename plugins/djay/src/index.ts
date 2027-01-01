import { definePlugin, type Play, type PresenceTemplate, TemporaryError } from "@xrpc/sdk";
import { cleanTitle, findTrack, type KeyNotation, splitTitle, writeKey } from "@xrpc/sdk/music";
import {
  type Choice,
  findCurrent,
  findSet,
  isOver,
  notePause,
  type Pause,
  withoutPauses,
} from "./set";

interface Settings {
  deck: Choice["deck"];
  patience: number;
  showPaused: boolean;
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
let pauses: Pause[] = [];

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

/** Survives a restart, so that a track goes on where it was. */
const PAUSES = "pauses";

export default definePlugin<Settings>({
  async activate(ctx) {
    pauses = (await ctx.storage.get<(Pause & Record<string, number | null>)[]>(PAUSES)) ?? [];
  },
  async update(ctx) {
    const { settings } = ctx;
    const { state, playing, plays: history } = await ctx.history.read("djay");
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

    const noted = playing === null ? [] : notePause(pauses, playing, now);
    if (noted !== pauses && (noted.length || pauses.length)) {
      pauses = noted;
      await ctx.storage.set(
        PAUSES,
        pauses.map(({ from, to }) => ({ from, to })),
      );
    }
    const paused = playing === false;
    if (paused && !settings.showPaused) return null;
    const plays = history.map((play) => withoutPauses(play, pauses, now));

    const words = settings.hide.map((word) => word.trim().toLowerCase()).filter(Boolean);
    const isHidden = ({ title, artist }: Play) => {
      const text = `${artist} ${title}`.toLowerCase();
      return words.some((word) => text.includes(word));
    };
    const choice = { deck: settings.deck, patience: settings.patience * 1000, isHidden };
    const play = findCurrent(plays, playing, choice, now);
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
    // Pauses count when it comes to how long the set has been going.
    const set = findSet(history, history[plays.indexOf(play)] ?? play);
    // The position of a loop, or of a track from yesterday, is anybody's guess.
    const timed = !paused && !isOver(play, now);
    const last = set.last && !isHidden(set.last) ? describe(set.last, settings) : null;
    return {
      variables: {
        title,
        artist,
        bpm: play.bpm,
        key: play.key && writeKey(play.key, settings.keys),
        deck: play.deck,
        duration: play.durationMs,
        paused,
        startedAt: timed ? play.startedAt : null,
        endsAt: timed && play.durationMs ? play.startedAt + play.durationMs : null,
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
