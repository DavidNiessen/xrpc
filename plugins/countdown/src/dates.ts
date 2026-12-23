export type Repeat = "never" | "yearly" | "weekly";

export interface EventDate {
  year: number;
  /** From 0, as in `Date`. */
  month: number;
  day: number;
  hours: number;
  minutes: number;
}

const months =
  "January February March April May June July August September October November December".split(
    " ",
  );
const weekdays = "Sunday Monday Tuesday Wednesday Thursday Friday Saturday".split(" ");

/** Reads "2026-12-24" and "2026-12-24T18:00" as local time. */
export function readDate(text: string): EventDate | null {
  const value = text.trim();
  if (/(z|[+-]\d{2}:?\d{2})$/i.test(value) && value.includes("T")) {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return null;
    return {
      year: date.getFullYear(),
      month: date.getMonth(),
      day: date.getDate(),
      hours: date.getHours(),
      minutes: date.getMinutes(),
    };
  }
  const match = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}))?/.exec(value);
  if (!match) return null;
  const [year = 0, month = 0, day = 0, hours = 0, minutes = 0] = match
    .slice(1)
    .map((part) => Number(part ?? 0));
  const date = new Date(year, month - 1, day);
  if (date.getMonth() !== month - 1 || hours > 23 || minutes > 59) return null;
  return { year, month: month - 1, day, hours, minutes };
}

const localTime = ({ year, month, day, hours, minutes }: EventDate) =>
  new Date(year, month, day, hours, minutes).getTime();

/** The event lasts until midnight. */
export function endOfDay(time: number): number {
  const date = new Date(time);
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + 1).getTime();
}

/** The next time the event happens, or the one of today, or the last one. */
export function occurrence(date: EventDate, repeat: Repeat, now: number): number {
  const first = localTime(date);
  if (repeat === "never" || endOfDay(first) > now) return first;
  const today = new Date(now);
  if (repeat === "yearly") {
    const thisYear = localTime({ ...date, year: today.getFullYear() });
    return endOfDay(thisYear) > now
      ? thisYear
      : localTime({ ...date, year: today.getFullYear() + 1 });
  }
  const days = (new Date(first).getDay() - today.getDay() + 7) % 7;
  return new Date(
    today.getFullYear(),
    today.getMonth(),
    today.getDate() + days,
    date.hours,
    date.minutes,
  ).getTime();
}

/** Midnights between two moments. Rounded because a day can have 23 or 25 hours. */
export function nightsBetween(from: number, to: number): number {
  return Math.round((endOfDay(to) - endOfDay(from)) / 86_400_000);
}

export function splitMinutes(total: number) {
  return {
    days: Math.floor(total / 1440),
    hours: Math.floor((total % 1440) / 60),
    minutes: total % 60,
  };
}

const count = (amount: number, unit: string) => `${amount} ${unit}${amount === 1 ? "" : "s"}`;

/** "12 days", "3 days 4 h", "4 h 20 min" or "5 min" */
export function describeSpan(total: number): string {
  const { days, hours, minutes } = splitMinutes(total);
  if (days >= 7 || (days && !hours)) return count(days, "day");
  if (days) return `${count(days, "day")} ${hours} h`;
  if (hours) return minutes ? `${hours} h ${minutes} min` : `${hours} h`;
  return `${minutes} min`;
}

export function describeDate(time: number) {
  const date = new Date(time);
  return {
    date: `${date.getDate()} ${months[date.getMonth()]} ${date.getFullYear()}`,
    weekday: weekdays[date.getDay()],
  };
}
