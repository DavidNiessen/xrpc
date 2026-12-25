/** An x with a status in its corner, like the one on a Discord avatar. Paused, the dot is a ring. */
export function Mark({ live = true }: { live?: boolean }) {
  return (
    <svg className="mark" viewBox="0 0 64 64" aria-hidden="true" data-live={live ? "" : undefined}>
      <path d="M4 7H24.5L32 17 39.5 7H60L44 28.333 47.648 33.197A14 14 0 0 0 36.086 45.448L32 40 23.75 51H3L20 28.333Z" />
      <circle cx="50" cy="47" r="10" />
    </svg>
  );
}
