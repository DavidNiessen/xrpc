/**
 * Finds decks and mixer in the window of rekordbox. Nothing here relies on places, sizes or words,
 * because those change with the window, the layout and the language. It goes by the order of the
 * elements, by their form and by how they lie to each other.
 */
import type { ScreenElement } from "@xrpc/sdk";

export interface Deck {
  /** 1 to 4 as in rekordbox. */
  number: number;
  title: string;
  artist: string;
  /** Tempo of the track itself. */
  originalBpm: number | null;
  /** With the tempo slider taken into account. */
  bpm: number | null;
  /** How far the tempo slider is off, in percent. */
  tempo: number | null;
  /** As rekordbox writes it. */
  key: string;
  /** Milliseconds from the start. */
  elapsed: number;
  remaining: number;
  /** 0 to 1, what the faders let through. */
  gain: number;
}

export interface Console {
  /** Loaded decks only. */
  decks: Deck[];
  /** All decks, loaded or not. Without any, this is not a layout that can be read. */
  count: number;
  /** Everything that was used, to ask for again. */
  ids: number[];
  /** Layout and mode. Everything has to be looked up again when they change. */
  layout: string;
}

const clock = /^\s*[-–−]?\s*(?:(\d+):)?(\d{1,3}):(\d{2})\s*$/;
const tenth = /^\s*[.,](\d)\s*$/;
const decimal = /^\s*(\d{2,3}[.,]\d{1,2})\s*$/;
const percent = /^\s*([+-−]?\s*\d{1,3}[.,]\d{1,2})\s*$/;
const keyName = /^\s*(\d{1,2}\s?[ABmd]|[A-G][#b♯♭]?\s?(m|min|maj)?)\s*$/i;

const toNumber = (text: string) =>
  Number(text.replace(",", ".").replace("−", "-").replace(" ", ""));

const right = (element: ScreenElement) => element.x + element.width;
const bottom = (element: ScreenElement) => element.y + element.height;
const middle = (element: ScreenElement) => element.x + element.width / 2;
const besides = (a: ScreenElement, b: ScreenElement) => a.y < bottom(b) && b.y < bottom(a);

function milliseconds(time: ScreenElement | undefined, rest: ScreenElement | undefined): number {
  const [, hours = "0", minutes = "0", seconds = "0"] = clock.exec(time?.name ?? "") ?? [];
  const [, digit = "0"] = tenth.exec(rest?.name ?? "") ?? [];
  return (
    ((Number(hours) * 60 + Number(minutes)) * 60 + Number(seconds)) * 1000 + Number(digit) * 100
  );
}

interface Header {
  image: ScreenElement;
  title: ScreenElement;
  artist: ScreenElement | undefined;
  /** Tempo and key among others. */
  details: ScreenElement[];
  remaining: ScreenElement;
  remainingTenth: ScreenElement | undefined;
  elapsed: ScreenElement;
  elapsedTenth: ScreenElement | undefined;
  currentKey: ScreenElement | undefined;
}

/**
 * A deck shows its cover with title, artist, tempo and key next to it, then the remaining and the
 * elapsed time. Which of the texts come before the cover depends on the mode.
 */
function findHeader(elements: ScreenElement[], at: number): Header | null {
  const image = elements[at];
  if (image?.role !== "image" || image.width < 16) return null;
  if (Math.abs(image.width - image.height) > 2) return null;

  const texts: ScreenElement[] = [];
  for (let index = at - 1; index >= 0; index -= 1) {
    const text = elements[index];
    if (text?.role !== "text") break;
    // The one before may belong to something else entirely.
    if (texts.length && !(besides(text, image) && text.x > image.x)) break;
    texts.unshift(text);
  }

  const times: ScreenElement[] = [];
  const tenths: ScreenElement[] = [];
  let index = at + 1;
  let inTexts = true;
  for (; index < elements.length && index <= at + 20 && times.length < 2; index += 1) {
    const element = elements[index];
    if (!element || element.role === "image") break;
    if (element.role !== "text") {
      inTexts = false;
    } else if (clock.test(element.name)) {
      times.push(element);
    } else if (times.length && tenth.test(element.name)) {
      tenths.push(element);
    } else if (inTexts) {
      texts.push(element);
    }
  }
  const [title, artist, ...details] = texts;
  const [first, second] = times;
  if (!title || !first || !second) return null;

  let currentKey: ScreenElement | undefined;
  for (; index < elements.length; index += 1) {
    const element = elements[index];
    if (element?.role === "text" && tenth.test(element.name) && tenths.length < 2) {
      tenths.push(element);
      continue;
    }
    if (element?.role === "button") currentKey = element;
    break;
  }
  const swapped = !/^\s*[-–−]/.test(first.name) && /^\s*[-–−]/.test(second.name);
  const [remaining, elapsed] = swapped ? [second, first] : [first, second];
  const [remainingTenth, elapsedTenth] = swapped ? [tenths[1], tenths[0]] : tenths;
  return {
    image,
    title,
    artist,
    details,
    remaining,
    remainingTenth,
    elapsed,
    elapsedTenth,
    currentKey,
  };
}

/** The part of the window that belongs to a deck: up to the next one to the right and below. */
function areaOf({ image }: Header, headers: Header[]) {
  const others = headers.map((header) => header.image).filter((other) => other !== image);
  const limit = (values: number[]) => Math.min(Number.POSITIVE_INFINITY, ...values);
  const end = limit(others.filter((o) => besides(o, image) && o.x > image.x).map((o) => o.x));
  const floor = limit(others.filter((o) => o.y >= bottom(image)).map((o) => o.y));
  return (element: ScreenElement) =>
    element.x >= image.x && element.x < end && element.y >= image.y && element.y < floor;
}

/** The small number to the left of the cover. */
function labelOf({ image }: Header, elements: ScreenElement[]): ScreenElement | undefined {
  return elements
    .filter(
      (element) =>
        element.role === "text" &&
        /^\s*[1-4]\s*$/.test(element.name) &&
        besides(element, image) &&
        right(element) <= image.x + 2 &&
        image.x - right(element) < image.width * 2,
    )
    .sort((a, b) => b.x - a.x)[0];
}

interface Mixer {
  /** From left to right. */
  faders: ScreenElement[];
  crossfader: ScreenElement | undefined;
  /** The buttons that put a deck on one side of the crossfader. */
  assigned: ScreenElement[];
}

function findMixer(elements: ScreenElement[]): Mixer {
  const sliders = elements.filter(({ role }) => role === "slider");
  const crossfader = sliders.find(
    ({ min, max, width, height }) =>
      min !== null && max !== null && min === -max && width > height * 1.5,
  );
  // Knobs have the same range, but they are as wide as they are high.
  const upright = sliders.filter(
    ({ min, max, width, height }) => min === 0 && max === 100 && height > width * 1.5,
  );
  const rows = new Map<number, ScreenElement[]>();
  for (const slider of upright) rows.set(slider.y, [...(rows.get(slider.y) ?? []), slider]);
  const center = crossfader ? middle(crossfader) : 0;
  const distance = (row: ScreenElement[]) =>
    Math.abs(row.reduce((sum, slider) => sum + middle(slider), 0) / row.length - center);
  const [faders = []] = [...rows.values()]
    .filter((row) => row.length === 2 || row.length === 4)
    .sort((a, b) => distance(a) - distance(b));
  const assigned = crossfader
    ? elements.filter(
        ({ role, name, checked, y }) =>
          role === "button" &&
          checked !== null &&
          /^\s*[1-4]\s*$/.test(name) &&
          Math.abs(y - crossfader.y) < crossfader.height * 2,
      )
    : [];
  return { faders: faders.toSorted((a, b) => a.x - b.x), crossfader, assigned };
}

/** 0 to 1. */
function level({ value, min, max }: ScreenElement): number {
  if (typeof value !== "number" || min === null || max === null || max <= min) return 1;
  return Math.min(1, Math.max(0, (value - min) / (max - min)));
}

/** Order of the channels in a mixer with four of them, as on the hardware. */
const CHANNELS = [3, 1, 2, 4];

function gainOf(deck: number, place: number, decks: number, mixer: Mixer): number {
  const { faders, crossfader, assigned } = mixer;
  // Two channels belong to the two decks in sight, whatever their numbers are.
  const fader = faders.length === 4 ? faders[CHANNELS.indexOf(deck)] : faders[place];
  // Without a mixer in the window, everything that plays counts.
  const through = fader && (faders.length === 4 || decks === 2) ? level(fader) : 1;
  if (!crossfader) return through;
  const sides = assigned.filter(({ name, checked }) => checked && Number(name) === deck);
  const position = level(crossfader);
  const open = sides.map((button) => {
    const isLeft = middle(button) < middle(crossfader);
    return Math.min(1, 2 * (isLeft ? 1 - position : position));
  });
  return through * Math.max(...(open.length ? open : [1]));
}

export function findConsole(elements: ScreenElement[]): Console {
  const headers = elements.flatMap((_, index) => findHeader(elements, index) ?? []);
  const mixer = findMixer(elements);
  const choices = elements.filter(({ role }) => role === "choice");
  const used: (ScreenElement | undefined)[] = [
    ...choices,
    ...mixer.faders,
    mixer.crossfader,
    ...mixer.assigned,
  ];

  const decks = headers.map((header, index): Deck => {
    const isInside = areaOf(header, headers);
    const label = labelOf(header, elements);
    const inside = elements.filter(isInside);
    // Empty without a track, but still worth watching.
    const live = inside.find(({ role, name }) => role === "input" && /^[\s\d.,]*$/.test(name));
    const sign = inside.findIndex(({ role, name }) => role === "text" && name.trim() === "%");
    // The number stands before the sign, with one that is only there for its description between.
    const tempo = inside
      .slice(Math.max(0, sign - 2), Math.max(0, sign))
      .find(({ role, name }) => role === "text" && percent.test(name));
    const { image: _, details, ...parts } = header;
    used.push(...Object.values(parts), ...details, label, live, tempo);

    const bpm = details.find(({ name }) => decimal.test(name));
    const originalBpm = bpm ? toNumber(bpm.name) : null;
    const key = details.find(({ name }) => keyName.test(name));
    const { currentKey } = header;
    const number = Number(label?.name) || index + 1;
    const left = headers.filter(({ image }) => image.x < header.image.x);
    return {
      number,
      title: header.title.name.trim(),
      artist: header.artist?.name.trim() ?? "",
      originalBpm,
      bpm: live && decimal.test(live.name) ? toNumber(live.name) : originalBpm,
      tempo: tempo ? toNumber(tempo.name) : null,
      key: ((keyName.test(currentKey?.name ?? "") ? currentKey : key)?.name ?? "").trim(),
      elapsed: milliseconds(header.elapsed, header.elapsedTenth),
      remaining: milliseconds(header.remaining, header.remainingTenth),
      gain: gainOf(number, left.length ? 1 : 0, headers.length, mixer),
    };
  });
  return {
    decks: decks.filter(({ elapsed, remaining }) => elapsed + remaining > 0),
    count: decks.length,
    ids: [...new Set(used.flatMap((element) => element?.id ?? []))],
    layout: choices.map(({ value }) => value ?? "").join("|"),
  };
}
