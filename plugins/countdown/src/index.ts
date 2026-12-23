import { definePlugin } from "@xrpc/sdk";
import {
  describeDate,
  describeSpan,
  endOfDay,
  nightsBetween,
  occurrence,
  type Repeat,
  readDate,
  splitMinutes,
} from "./dates";
import { pictureOf, symbols } from "./symbols";

interface Settings {
  event: string;
  date: string;
  repeat: Repeat;
  afterwards: "hide" | "count";
  symbol: string;
  emoji: string;
  imageUrl: string;
  todayText: string;
  timer: "lastDay" | "always" | "never";
}

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

export default definePlugin<Settings>({
  update({ settings }) {
    const date = readDate(settings.date);
    if (!date) throw new Error("The date is not valid. Choose it again in the settings.");
    const now = Date.now();
    const target = occurrence(date, settings.repeat, now);
    const upcoming = now < target;
    const today = !upcoming && now < endOfDay(target);
    const past = !upcoming && !today;
    if (past && settings.afterwards === "hide") return null;

    const distance = Math.abs(target - now);
    // Rounded up before the event, so "1 min" is the last thing to see and not "0 min".
    const total = upcoming ? Math.ceil(distance / MINUTE) : Math.floor(distance / MINUTE);
    const span = describeSpan(total);
    const symbol = symbols[settings.symbol];
    const withTimer =
      settings.timer === "always" || (settings.timer === "lastDay" && distance < DAY);
    const years = new Date(target).getFullYear() - date.year;
    const step = distance % MINUTE;
    return {
      variables: {
        event: settings.event.trim(),
        emoji: symbol?.emoji ?? settings.emoji.trim(),
        image: symbol ? pictureOf(symbol) : settings.imageUrl.trim(),
        text: upcoming ? `${span} to go` : today ? settings.todayText.trim() : `${span} ago`,
        span,
        ...splitMinutes(total),
        nights: nightsBetween(...(upcoming ? ([now, target] as const) : ([target, now] as const))),
        upcoming,
        today,
        past,
        years: years > 0 && settings.repeat === "yearly" ? years : null,
        ...describeDate(target),
        startedAt: withTimer && past ? target : null,
        endsAt: withTimer && upcoming ? target : null,
      },
      nextUpdate: (upcoming ? step : MINUTE - step) || MINUTE,
    };
  },
});
