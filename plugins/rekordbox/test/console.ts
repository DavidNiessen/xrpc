/**
 * Stands in for rekordbox. The windows are recordings of version 7.3.0 with other names in them:
 * role, name, value, lowest, highest, pressed, x, y, width and height of each element.
 */
import type { ScreenElement } from "@xrpc/sdk";
import windows from "./windows.json";

type Row = [
  ScreenElement["role"],
  string,
  number | string | null,
  number | null,
  number | null,
  boolean | null,
  number,
  number,
  number,
  number,
];

export type Layout = keyof typeof windows;

export function windowOf(layout: Layout): ScreenElement[] {
  return (windows[layout] as Row[]).map(
    ([role, name, value, min, max, checked, x, y, width, height], index) => ({
      id: index + 1,
      role,
      name,
      value,
      min,
      max,
      checked,
      x,
      y,
      width,
      height,
    }),
  );
}

const two = (value: number) => String(value).padStart(2, "0");
const clock = (ms: number) => `${two(Math.floor(ms / 60_000))}:${two(Math.floor(ms / 1000) % 60)}`;
const tenth = (ms: number) => `.${Math.floor(ms / 100) % 10}`;

interface Player {
  position: number;
  length: number;
  playing: boolean;
}

/** Two decks that can be played like the real ones. */
export class Desk {
  elements = windowOf("twoDecks");
  players: [Player, Player] = [
    { position: 10_000, length: 200_000, playing: false },
    { position: 0, length: 240_000, playing: false },
  ];
  private readonly times: number[];

  constructor() {
    const { elements } = this;
    this.times = elements.flatMap(({ role, name }, index) =>
      role === "text" && /^-\d\d:\d\d$/.test(name) ? index : [],
    );
  }

  private part(find: (element: ScreenElement) => boolean, index = 0): ScreenElement {
    const element = this.elements.filter(find)[index];
    if (!element) throw new Error("The window has no such part");
    return element;
  }

  private write(index: number, text: string) {
    const element = this.elements[index];
    if (element) this.elements[index] = { ...element, name: text };
  }

  load(deck: 1 | 2, title: string, artist: string, length = 240_000) {
    // The cover stands between title and artist, in front of the times.
    const time = this.times[deck - 1] ?? 0;
    const image = this.elements.findLastIndex(
      ({ role }, index) => role === "image" && index < time,
    );
    this.write(image - 1, title);
    this.write(image + 1, artist);
    this.players[deck - 1] = { position: 0, length, playing: false };
  }

  fader(deck: 1 | 2, value: number) {
    this.part(
      ({ role, max, height }) => role === "slider" && max === 100 && height > 40,
      deck - 1,
    ).value = value;
  }

  crossfader(value: number) {
    this.part(({ role, min, width }) => role === "slider" && min === -10 && width > 50).value =
      value;
  }

  advance(ms: number) {
    for (const player of this.players) if (player.playing) player.position += ms;
    this.players.forEach(({ position, length }, index) => {
      const time = this.times[index] ?? 0;
      this.write(time, `-${clock(length - position)}`);
      this.write(time + 1, tenth(length - position));
      this.write(time + 2, clock(position));
      this.write(time + 3, tenth(position));
    });
  }
}
