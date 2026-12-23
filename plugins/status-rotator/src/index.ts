import { definePlugin } from "@xrpc/sdk";

interface Settings {
  lines: string[];
  secondLines: string[];
  images: string[];
  match: boolean;
  order: "order" | "shuffle";
  seconds: number;
  name: string;
}

/** Goes through a list, in order or shuffled, and never shows one entry twice in a row. */
export class Deck {
  /** Positions still to come. */
  private queue: number[] = [];
  current = -1;

  constructor(
    readonly size: number,
    private readonly shuffled: boolean,
    private readonly random: () => number = Math.random,
  ) {
    this.next();
  }

  next() {
    if (this.size === 0) return;
    if (!this.queue.length) this.queue = this.refill();
    this.current = this.queue.shift() ?? 0;
  }

  private refill(): number[] {
    const positions = Array.from({ length: this.size }, (_, i) => i);
    if (!this.shuffled) return positions;
    for (let i = positions.length - 1; i > 0; i--) {
      const j = Math.floor(this.random() * (i + 1));
      [positions[i], positions[j]] = [positions[j] as number, positions[i] as number];
    }
    if (positions.length > 1 && positions[0] === this.current)
      positions.push(positions.shift() ?? 0);
    return positions;
  }
}

const filled = (list: string[]) => list.map((entry) => entry.trim());

let decks: { key: string; first: Deck; second: Deck; image: Deck; changedAt: number } | null = null;

export default definePlugin<Settings>({
  update({ settings }) {
    const now = Date.now();
    const lines = filled(settings.lines).filter(Boolean);
    if (!lines.length) return null;
    // An empty entry is a way to leave the second line out for one of the first.
    const seconds = filled(settings.secondLines);
    const images = filled(settings.images);
    const shuffled = settings.order === "shuffle";
    const key = JSON.stringify([lines, seconds, images, shuffled]);
    const interval = Math.max(15, settings.seconds) * 1000;

    if (decks?.key !== key) {
      const deck = (list: string[]) => new Deck(list.length, shuffled);
      decks = {
        key,
        first: deck(lines),
        second: deck(seconds),
        image: deck(images),
        changedAt: now,
      };
    } else if (now - decks.changedAt >= interval) {
      for (const deck of [decks.first, decks.second, decks.image]) deck.next();
      // A late update must not push all later ones back.
      const late = (now - decks.changedAt) % interval;
      decks.changedAt = now - (late < 1000 ? late : 0);
    }

    const { first, second, image, changedAt } = decks;
    const at = (list: string[], deck: Deck) =>
      settings.match ? list[first.current % Math.max(1, list.length)] : list[deck.current];
    return {
      variables: {
        line: lines[first.current],
        line2: at(seconds, second),
        image: at(images, image),
        number: first.current + 1,
        count: lines.length,
        name: settings.name.trim(),
        changedAt,
      },
      nextUpdate: changedAt + interval - now,
    };
  },
  deactivate() {
    decks = null;
  },
});
