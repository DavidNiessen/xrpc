import { definePlugin, type PluginContext } from "@xrpc/sdk";
import { type Lengths, type PhaseKind, phaseAt, workTime } from "./cycle";

interface Settings extends Lengths {
  start: "now" | "clock";
  resume: boolean;
  startTime: string;
  endTime: string;
  days: string[];
  task: string;
  focusText: string;
  shortText: string;
  longText: string;
  hideBreaks: boolean;
}

type Timer = {
  startedAt: number;
  /** Written once a minute, to notice that the app was closed. */
  seenAt: number;
  lengths: string;
};

/** Without an update for this long, the user has been away and starts over. */
const LONGEST_GAP = 15 * 60_000;

const picture = (code: string) =>
  `https://cdn.jsdelivr.net/npm/@lobehub/fluent-emoji-3d@1.1.0/assets/${code}.webp`;

const looks: Record<PhaseKind, { name: string; emoji: string; image: string }> = {
  focus: { name: "Focus", emoji: "🍅", image: picture("1f345") },
  short: { name: "Short break", emoji: "☕", image: picture("2615") },
  long: { name: "Long break", emoji: "🌴", image: picture("1f334") },
};

async function runningSince(ctx: PluginContext<Settings>, now: number): Promise<number> {
  const { focusMinutes, shortMinutes, longMinutes, rounds } = ctx.settings;
  const lengths = [focusMinutes, shortMinutes, longMinutes, rounds].join("/");
  const timer = await ctx.storage.get<Timer>("timer");
  const valid =
    timer !== null &&
    timer.lengths === lengths &&
    now >= timer.startedAt &&
    now - timer.seenAt < LONGEST_GAP;
  const startedAt = valid ? timer.startedAt : now;
  if (!valid || now - timer.seenAt >= 60_000) {
    await ctx.storage.set("timer", { startedAt, seenAt: now, lengths });
  }
  return startedAt;
}

export default definePlugin<Settings>({
  async activate(ctx) {
    if (!ctx.settings.resume) await ctx.storage.delete("timer");
  },
  async update(ctx) {
    const { settings } = ctx;
    const now = Date.now();
    let start: number;
    let end = Number.POSITIVE_INFINITY;
    if (settings.start === "clock") {
      const work = workTime(now, settings.startTime, settings.endTime, settings.days);
      if (!work) return null;
      ({ start, end } = work);
    } else {
      start = await runningSince(ctx, now);
    }

    const phase = phaseAt(now, start, settings);
    const focus = phase.kind === "focus";
    if (!focus && settings.hideBreaks) return null;
    const look = looks[phase.kind];
    const text = { focus: settings.focusText, short: settings.shortText, long: settings.longText };
    const endsAt = Math.min(phase.endsAt, end);
    return {
      variables: {
        message: text[phase.kind].trim() || look.name,
        phase: look.name,
        focus,
        task: focus ? settings.task.trim() : null,
        round: phase.round,
        rounds: Math.round(settings.rounds),
        completed: phase.completed,
        next: end <= phase.endsAt ? "Done for today" : looks[phase.next].name,
        minutes: Math.round((phase.endsAt - phase.startedAt) / 60_000),
        remaining: `${Math.ceil((endsAt - now) / 60_000)} min`,
        emoji: look.emoji,
        image: look.image,
        startedAt: phase.startedAt,
        endsAt,
      },
      nextUpdate: Math.min(15_000, endsAt - now),
    };
  },
});
