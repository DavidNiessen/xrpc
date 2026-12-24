/** Follows the decks over time: which of them play, and which one the audience hears. */
import type { Deck } from "./decks";

export interface Track extends Deck {
  playing: boolean;
  /** Where the track would have started without a pause, while it plays. */
  startedAt: number | null;
  /** When it last began to play. */
  playingSince: number;
  /** Has been the main one since it was loaded. */
  wasMain: boolean;
}

export interface Choice {
  deck: "auto" | "latest" | "1" | "2" | "3" | "4";
  /** Milliseconds that another deck has to be ahead. */
  patience: number;
  isHidden(track: Track): boolean;
}

export interface Moment {
  main: Track | null;
  /** The loudest of the others that can be heard. */
  other: Track | null;
  /** Loaded, but not heard yet. */
  next: Track | null;
}

/** Below this, a deck is only in the headphones. */
const AUDIBLE = 0.05;
/** How much louder another deck has to be. Without it, equal faders would flicker. */
const MARGIN = 0.2;
/** Smaller differences come from the time between looking and asking. */
const DRIFT = 2000;

const isSame = (a: Deck, b: Deck) => a.title === b.title && a.artist === b.artist;

export class Mix {
  private tracks = new Map<number, Track>();
  private main: number | null = null;
  private rival: { deck: number; since: number } | null = null;

  /** Whether a deck moves that stood still before, or the other way round. */
  isTurning(decks: Deck[]): boolean {
    return decks.some((deck) => {
      const before = this.tracks.get(deck.number);
      return !before || (before.elapsed !== deck.elapsed) !== before.playing;
    });
  }

  /** Takes in how the decks look now. */
  observe(decks: Deck[], now: number): Track[] {
    const tracks = decks.map((deck): Track => {
      const before = this.tracks.get(deck.number);
      const known = before && isSame(before, deck) ? before : null;
      // In a loop the time jumps back, so any change means that it plays.
      const playing = known !== null && known.elapsed !== deck.elapsed;
      const rate = 1 + (deck.tempo ?? 0) / 100;
      const start = Math.round(now - deck.elapsed / (rate > 0 ? rate : 1));
      const steady = known?.startedAt && Math.abs(known.startedAt - start) < DRIFT;
      return {
        ...deck,
        playing,
        startedAt: playing ? (steady ? known.startedAt : start) : null,
        playingSince: known?.playing && playing ? known.playingSince : now,
        wasMain: known?.wasMain ?? false,
      };
    });
    this.tracks = new Map(tracks.map((track) => [track.number, track]));
    return tracks;
  }

  private prefer(tracks: Track[], { deck }: Choice): Track | null {
    if (deck !== "auto" && deck !== "latest") {
      return tracks.find((track) => track.number === Number(deck)) ?? null;
    }
    const [best = null] = tracks.toSorted(
      deck === "latest"
        ? (a, b) => b.playingSince - a.playingSince
        : (a, b) => b.gain - a.gain || a.playingSince - b.playingSince,
    );
    const current = tracks.find((track) => track.number === this.main);
    if (deck === "auto" && current && best && best.gain < current.gain + MARGIN) return current;
    return best;
  }

  choose(choice: Choice, now: number): Moment {
    const all = [...this.tracks.values()].filter((track) => track.title && !choice.isHidden(track));
    // A fixed deck is wanted whatever the faders say, and so is the latest.
    const heard = all.filter(
      ({ playing, gain }) => playing && (choice.deck !== "auto" || gain > AUDIBLE),
    );
    let main = this.prefer(heard, choice);
    const current = heard.find((track) => track.number === this.main);
    if (main && current && main !== current && choice.deck !== String(main.number)) {
      if (this.rival?.deck !== main.number) this.rival = { deck: main.number, since: now };
      if (now - this.rival.since < choice.patience) main = current;
    } else {
      this.rival = null;
    }
    // Nothing plays: stay with the one that was on.
    const stopped = main
      ? null
      : (all.find((track) => track.number === this.main && track.wasMain) ?? null);
    if (main) {
      this.main = main.number;
      main.wasMain = true;
    }
    const others = all.filter((track) => track !== (main ?? stopped));
    const [other = null] = others
      .filter(({ playing, gain }) => main && playing && gain > AUDIBLE)
      .toSorted((a, b) => b.gain - a.gain);
    const [next = null] = others
      .filter((track) => track !== other && !track.wasMain)
      .toSorted((a, b) => Number(b.playing) - Number(a.playing) || b.playingSince - a.playingSince);
    return { main: main ?? stopped, other, next: next ?? (other?.wasMain ? null : other) };
  }

  reset(): void {
    this.tracks.clear();
    this.main = null;
    this.rival = null;
  }
}
