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
  pausedAt?: number;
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

async function currentTimer(ctx: PluginContext<Settings>, now: number): Promise<Timer> {
  const { focusMinutes, shortMinutes, longMinutes, rounds } = ctx.settings;
  const lengths = [focusMinutes, shortMinutes, longMinutes, rounds].join("/");
  const timer = await ctx.storage.get<Timer>("timer");
  if (
    timer !== null &&
    timer.lengths === lengths &&
    now >= timer.startedAt &&
    (timer.pausedAt !== undefined || now - timer.seenAt < LONGEST_GAP)
  ) {
    if (now - timer.seenAt >= 60_000) await ctx.storage.set("timer", { ...timer, seenAt: now });
    return timer;
  }
  const fresh = { startedAt: now, seenAt: now, lengths };
  await ctx.storage.set("timer", fresh);
  return fresh;
}

export default definePlugin<Settings>({
  async activate(ctx) {
    if (!ctx.settings.resume) await ctx.storage.delete("timer");
  },
  async action(ctx, key) {
    if (ctx.settings.start === "clock") {
      ctx.log.info("The timer follows the clock, so it cannot be paused or skipped.");
      return;
    }
    const now = Date.now();
    const { pausedAt, ...timer } = await currentTimer(ctx, now);
    // While paused, time stands still for the timer.
    const running = {
      ...timer,
      startedAt: timer.startedAt + (now - (pausedAt ?? now)),
      seenAt: now,
    };
    if (key === "pause" && pausedAt === undefined) {
      await ctx.storage.set("timer", { ...running, pausedAt: now });
    } else if (key === "pause") {
      await ctx.storage.set("timer", running);
    } else if (key === "skip") {
      const left = phaseAt(now, running.startedAt, ctx.settings).endsAt - now;
      await ctx.storage.set("timer", { ...running, startedAt: running.startedAt - left });
    } else if (key === "restart") {
      await ctx.storage.set("timer", { ...running, startedAt: now });
    }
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
      const timer = await currentTimer(ctx, now);
      if (timer.pausedAt !== undefined) return null;
      start = timer.startedAt;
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
