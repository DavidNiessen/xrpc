/** What a browser reads after a backslash: a code in hex, or the character itself. */
const decodeEscapes = (css: string) =>
  css.replace(
    /\\(?:([0-9a-f]{1,6})(?:\r\n|[ \t\r\n\f])?|([^\r\n\f]))/gi,
    (_, code?: string, character?: string) => {
      if (character !== undefined) return character;
      const point = Number.parseInt(code ?? "", 16);
      return point > 0 && point <= 0x10ffff ? String.fromCodePoint(point) : "\ufffd";
    },
  );

/**
 * Finds what would load something from outside. A style sheet that can do that
 * can also tell a server what is on the page, one attribute selector at a time.
 * Pictures and fonts can be put into the style sheet with `data:`.
 *
 * Comments are read like everything else: taking them out first would allow
 * hiding an address between two strings that look like the ends of a comment.
 */
export function findRequest(css: string): string | null {
  const text = decodeEscapes(css);
  const found =
    /@import|(?:image-set|\bimage|\bsrc)\s*\(|\burl\s*\((?!\s*["']?\s*(?:data:|#))/i.exec(text);
  if (!found) return null;
  return text
    .slice(found.index, found.index + 60)
    .split(/[;{}\n]/)[0]
    ?.trim() as string;
}
