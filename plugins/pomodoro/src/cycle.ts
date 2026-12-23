export type PhaseKind = "focus" | "short" | "long";

export interface Lengths {
  focusMinutes: number;
  shortMinutes: number;
  longMinutes: number;
  rounds: number;
}

export interface Phase {
  kind: PhaseKind;
  next: PhaseKind;
  /** From 1. A break belongs to the focus time before it. */
  round: number;
  startedAt: number;
  endsAt: number;
  /** Finished focus times since the start. */
  completed: number;
}

const MINUTE = 60_000;

const lengthOf = (kind: PhaseKind, lengths: Lengths) =>
  Math.max(
    1,
    { focus: lengths.focusMinutes, short: lengths.shortMinutes, long: lengths.longMinutes }[kind],
  ) * MINUTE;

/** The phase follows from the start alone, so nothing drifts while the computer sleeps. */
export function phaseAt(now: number, start: number, lengths: Lengths): Phase {
  const rounds = Math.max(1, Math.round(lengths.rounds));
  const phases = Array.from({ length: rounds }, (_, i): PhaseKind[] => [
    "focus",
    i === rounds - 1 ? "long" : "short",
  ]).flat();
  const total = phases.reduce((sum, kind) => sum + lengthOf(kind, lengths), 0);
  const cycles = Math.floor(Math.max(0, now - start) / total);
  let startedAt = start + cycles * total;
  let index = 0;
  for (;;) {
    const kind = phases[index] ?? "focus";
    const endsAt = startedAt + lengthOf(kind, lengths);
    if (now < endsAt || index >= phases.length - 1) {
      return {
        kind,
        next: phases[(index + 1) % phases.length] ?? "focus",
        round: Math.floor(index / 2) + 1,
        startedAt,
        endsAt,
        completed: cycles * rounds + Math.ceil(index / 2),
      };
    }
    startedAt = endsAt;
    index++;
  }
}

function readTime(text: string): [hours: number, minutes: number] | null {
  const match = /^(\d{1,2}):(\d{2})$/.exec(text.trim());
  const hours = Number(match?.[1]);
  const minutes = Number(match?.[2]);
  return match && hours < 24 && minutes < 60 ? [hours, minutes] : null;
}

/** Start and end of the work time that `now` falls into, or `null` outside of it. */
export function workTime(
  now: number,
  from: string,
  until: string,
  days: string[],
): { start: number; end: number } | null {
  const first = readTime(from);
  const last = readTime(until);
  if (!first || !last) throw new Error('Write the times as hours and minutes, such as "09:00".');
  const today = new Date(now);
  const at = (day: number, [hours, minutes]: [number, number]) =>
    new Date(today.getFullYear(), today.getMonth(), today.getDate() + day, hours, minutes);
  // Work that began yesterday can last until after midnight.
  for (const day of [0, -1]) {
    const start = at(day, first);
    let end = at(day, last).getTime();
    if (end <= start.getTime()) end = at(day + 1, last).getTime();
    const wanted = days.includes(String(start.getDay()));
    if (wanted && now >= start.getTime() && now < end) return { start: start.getTime(), end };
  }
  return null;
}
