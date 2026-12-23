import advances from "~/fonts/anybody-widths.json";

/** Limits of the width axis in percent. */
export const NARROW = 50;
export const WIDE = 150;

type Widths = readonly [narrow: number, wide: number];

/** Advance of a letter at both ends of the axis, in em. Everything between is linear. */
export function letterWidths(letter: string): Widths {
  return ((advances as unknown as Record<string, Widths>)[letter] ?? advances.n) as Widths;
}

/** Length of a line in em at a given width. */
export function lineLength(text: string, width: number): number {
  const t = (width - NARROW) / (WIDE - NARROW);
  return [...text].reduce((sum, letter) => {
    const [narrow, wide] = letterWidths(letter);
    return sum + narrow + (wide - narrow) * t;
  }, 0);
}

/** The width at which a line gets a given length in em. */
export function widthFor(text: string, length: number): number {
  const narrow = lineLength(text, NARROW);
  const t = (length - narrow) / (lineLength(text, WIDE) - narrow);
  return NARROW + (WIDE - NARROW) * Math.min(1, Math.max(0, t));
}
