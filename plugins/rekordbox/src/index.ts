import {
  definePlugin,
  type PluginContext,
  type PluginUpdate,
  type PresenceTemplate,
  type ScreenElement,
  TemporaryError,
} from "@xrpc/sdk";
import { findTrack } from "@xrpc/sdk/music";
import { type Console, findConsole } from "./decks";
import { type Choice, Mix, type Track } from "./mix";
import { cleanTitle, type KeyNotation, splitTitle, writeKey } from "./text";

interface Settings {
  deck: Choice["deck"];
  patience: number;
  showPaused: boolean;
  headline: "playing" | "listening" | "track";
  hide: string[];
  cleanTitles: boolean;
  keys: KeyNotation;
  lookup: boolean;
}

/** Between two looks that tell whether a deck runs. The clock on a deck has tenths of a second. */
const GLANCE = 400;
/** A part of the window may have been opened without any trace in what is watched. */
const LOOK_AROUND = 2 * 60 * 1000;
/** For the moments in which rekordbox has no window or builds up another layout. */
const GRACE = 15_000;
/** While it starts, there are no decks yet. */
const STARTING = 30_000;
/** After this long without music, the next track opens a new set. */
const SET_BREAK = 30 * 60 * 1000;
const IDLE = { nextUpdate: 10_000 };

const mix = new Mix();
let elements: ScreenElement[] = [];
let desk: Console | null = null;
let lookedAt = 0;
let lostAt: number | null = null;
let shown: { result: PluginUpdate; at: number } | null = null;
let set = { startedAt: 0, heardAt: 0, tracks: 0, last: "" };

function reset() {
  mix.reset();
  elements = [];
  desk = null;
  lookedAt = 0;
  shown = null;
}

const denied = () =>
  new TemporaryError(
    "macOS does not let xrpc read the window of rekordbox. Allow it in the system settings under Privacy & Security, Accessibility.",
  );

/** Asks again for what is watched. `null` once rekordbox is closed. */
async function glance(ctx: PluginContext<Settings>): Promise<Console | null> {
  if (!desk) return null;
  const { ids, layout } = desk;
  const answer = await ctx.accessibility.refresh("rekordbox", ids);
  if (answer.state === "denied") throw denied();
  if (answer.state === "closed") return null;
  const fresh = new Map(answer.elements.map((element) => [element.id, element]));
  if (!ids.every((id) => fresh.has(id))) return null;
  elements = elements.map((element) => fresh.get(element.id) ?? element);
  const next = findConsole(elements);
  // An empty deck has other elements than a loaded one.
  if (next.decks.length !== desk.decks.length) lookedAt = 0;
  return next.layout === layout ? next : null;
}

/** Goes through the whole window. The answer may be some seconds old, hence the glance. */
async function lookAround(ctx: PluginContext<Settings>): Promise<Console | null> {
  const screen = await ctx.accessibility.read("rekordbox");
  if (screen.state === "denied") throw denied();
  elements = screen.elements;
  desk = screen.state === "ready" ? findConsole(elements) : null;
  if (screen.state === "closed" || !desk?.count) {
    // Menus and questions are windows too, and may be all there is for a moment.
    if (screen.elements.length > 40) lostAt ??= Date.now();
    else lostAt = null;
    desk = null;
    return null;
  }
  lostAt = null;
  lookedAt = Date.now();
  return glance(ctx);
}

async function look(ctx: PluginContext<Settings>): Promise<Console | null> {
  const found = desk && Date.now() - lookedAt < LOOK_AROUND ? await glance(ctx) : null;
  return found ?? (await lookAround(ctx));
}

function describe(track: Track, settings: Settings) {
  const { title, artist } = splitTitle(track.title, track.artist);
  return { title: settings.cleanTitles ? cleanTitle(title) : title, artist };
}

/**
 * Discord only draws the progress bar and a third line on cards that say "Listening to". The
 * manifest is made for "Playing", which has neither.
 */
function asListening(headline: Settings["headline"]): Partial<PresenceTemplate> {
  return {
    type: "listening",
    statusDisplay: headline === "track" ? "details" : "name",
    state: "{artist}",
    timestamps: { mode: "custom", start: "{startedAt}", end: "{endsAt}" },
  };
}

/** Counts what has been on air since the last long break. */
function countTrack({ title, artist }: Track, now: number) {
  if (now - set.heardAt > SET_BREAK) set = { startedAt: now, heardAt: now, tracks: 0, last: "" };
  const name = `${artist}\n${title}`;
  if (name !== set.last) set = { ...set, tracks: set.tracks + 1, last: name };
  set.heardAt = now;
}

export default definePlugin<Settings>({
  async update(ctx) {
    const { settings } = ctx;
    let console = await look(ctx);
    if (console && mix.isTurning(console.decks)) {
      mix.observe(console.decks, Date.now());
      await ctx.sleep(GLANCE);
      console = await glance(ctx);
    }
    const now = Date.now();
    if (!console) {
      if (shown && now - shown.at < GRACE) return shown.result;
      reset();
      if (lostAt && now - lostAt > STARTING) {
        throw new TemporaryError(
          "The window of rekordbox shows no decks that this plugin recognises. Choose a layout with decks. If there are some, this version of rekordbox is not supported yet.",
        );
      }
      return IDLE;
    }

    mix.observe(console.decks, now);
    const words = settings.hide.map((word) => word.trim().toLowerCase()).filter(Boolean);
    const { main, other, next } = mix.choose(
      {
        deck: settings.deck,
        patience: settings.patience * 1000,
        isHidden: ({ title, artist }) => {
          const text = `${artist} ${title}`.toLowerCase();
          return words.some((word) => text.includes(word));
        },
      },
      now,
    );
    if (!main || (!main.playing && !settings.showPaused)) {
      shown = null;
      return null;
    }
    if (main.playing) countTrack(main, now);

    const { title, artist } = describe(main, settings);
    const duration = main.elapsed + main.remaining;
    const track = settings.lookup
      ? await findTrack(ctx, {
          title: cleanTitle(title),
          artist,
          album: "",
          durationMs: duration,
        })
      : null;
    const rate = 1 + (main.tempo ?? 0) / 100;
    const result: PluginUpdate = {
      variables: {
        title,
        artist,
        bpm: main.bpm,
        originalBpm: main.originalBpm,
        tempo: main.tempo,
        key: writeKey(main.key, settings.keys),
        deck: main.number,
        paused: !main.playing,
        position: main.elapsed,
        duration,
        startedAt: main.startedAt,
        endsAt: main.startedAt ? Math.round(main.startedAt + duration / rate) : null,
        artwork: track?.artwork,
        url: track?.url,
        artistUrl: track?.artistUrl,
        mixing: other !== null,
        ...(other && {
          otherTitle: describe(other, settings).title,
          otherArtist: describe(other, settings).artist,
          otherDeck: other.number,
        }),
        ...(next && {
          nextTitle: describe(next, settings).title,
          nextArtist: describe(next, settings).artist,
          nextDeck: next.number,
        }),
        trackNumber: set.tracks,
        setStartedAt: set.startedAt,
      },
      ...(settings.headline !== "playing" && { presence: asListening(settings.headline) }),
    };
    shown = { result, at: now };
    return result;
  },
});
