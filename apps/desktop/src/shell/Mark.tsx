/** Two waves around a dot: the sign of xrpc. The waves widen when something is on air. */
export function Mark({ live = true }: { live?: boolean }) {
  return (
    <svg className="mark" viewBox="0 0 64 64" aria-hidden="true" data-live={live ? "" : undefined}>
      <path d="M10 10c14 12 14 32 0 44" />
      <path d="M54 10c-14 12-14 32 0 44" />
      <circle cx="32" cy="32" r="5.5" />
    </svg>
  );
}
