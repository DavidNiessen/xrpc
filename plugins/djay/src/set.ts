/** Makes sense of the play history: what is on right now, and the set that it belongs to. */
import type { Play, PlayHistory } from "@xrpc/sdk";

/** Between two moments in Unix milliseconds. The last one may still go on. */
export interface Pause {
  from: number;
  to: number | null;
}

/** Keeps track of pauses, which are not in the history. Returns the same list if nothing changed. */
export function notePause(pauses: Pause[], playing: boolean, now: number): Pause[] {
  const last = pauses.at(-1);
  const isPaused = last?.to === null;
  if (playing !== isPaused) return pauses;
  if (!playing) return [...pauses, { from: now, to: null }].slice(-MAX_PAUSES);
  return [...pauses.slice(0, -1), { from: last?.from ?? now, to: now }];
}

/** Moves the start of a track by the pauses since, so that its position is right. */
export function withoutPauses(play: Play, pauses: readonly Pause[], now: number): Play {
  const paused = pauses.reduce(
    (sum, { from, to }) => sum + Math.max(0, (to ?? now) - Math.max(from, play.startedAt)),
    0,
  );
  return { ...play, startedAt: play.startedAt + paused };
}

export interface Choice {
  deck: "latest" | "1" | "2" | "3" | "4";
  /** Milliseconds for which a new track leaves the place to the one before. */
  patience: number;
  isHidden(play: Play): boolean;
}

/** For tracks whose length djay does not know. */
const USUAL_LENGTH = 6 * 60 * 1000;
/** A slower tempo or a loop makes a track last longer than it is. */
const STRETCH = 1.1;
/** After this long without music, the next track opens a new set. */
const SET_BREAK = 30 * 60 * 1000;

const MAX_PAUSES = 100;

const lengthOf = (play: Play) => play.durationMs ?? USUAL_LENGTH;

export const isOver = (play: Play, now: number) => now >= play.startedAt + lengthOf(play) * STRETCH;

/**
 * The history has no end times and no faders. So a track is on until its time is up, or until
 * another one has started on its deck or been the main one. Where the system tells that djay
 * plays, the latest track stays: it may be in a loop. `plays` has the latest first.
 */
export function findCurrent(
  plays: readonly Play[],
  playing: PlayHistory["playing"],
  choice: Choice,
  now: number,
): Play | null {
  const replaced = new Set<number>();
  let waiting: Play | null = null;
  for (const play of plays) {
    const isOn =
      (!isOver(play, now) || (playing !== null && play === plays[0])) &&
      (play.deck === null || !replaced.has(play.deck));
    if (play.deck !== null) replaced.add(play.deck);
    if (choice.isHidden(play)) continue;
    if (choice.deck !== "latest" && play.deck !== Number(choice.deck)) continue;
    if (now - play.startedAt >= choice.patience) return isOn ? play : waiting;
    if (isOn) waiting = play;
  }
  return waiting;
}

export interface DjSet {
  startedAt: number;
  /** How many tracks there have been, this one included. */
  tracks: number;
  /** The track before this one. */
  last: Play | null;
}

export function findSet(plays: readonly Play[], current: Play): DjSet {
  const index = plays.indexOf(current);
  let first = current;
  let tracks = 1;
  for (const play of plays.slice(index + 1)) {
    if (first.startedAt - play.startedAt - lengthOf(play) > SET_BREAK) break;
    // Starting a track over does not make it another one.
    if (play.title !== first.title || play.artist !== first.artist) tracks += 1;
    first = play;
  }
  const last = plays
    .slice(index + 1)
    .find(({ title, artist }) => title !== current.title || artist !== current.artist);
  return {
    startedAt: first.startedAt,
    tracks,
    last: last && last.startedAt >= first.startedAt ? last : null,
  };
}
