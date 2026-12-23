import { definePlugin, type HttpResponse, type PluginContext } from "@xrpc/sdk";
import { type Activity, type GitHubEvent, toActivity } from "./events";

interface Settings {
  username: string;
  token: string;
  hours: number;
  kinds: string[];
  hiddenRepos: string[];
}

type Cache = {
  user: string;
  withToken: boolean;
  etag: string;
  /** GitHub is not asked again before this time. */
  nextAt: number;
  activities: Activity[];
};

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;

/** Accepts "ada", "@ada" and "https://github.com/ada". */
export const readUser = (text: string) =>
  text
    .trim()
    .replace(/^(https?:\/\/)?(www\.)?github\.com\//i, "")
    .replace(/^@/, "")
    .replace(/[/?#].*$/, "");

export function timeAgo(ms: number): string {
  const minutes = Math.floor(ms / MINUTE);
  if (minutes < 1) return "just now";
  const [amount, unit] =
    minutes < 60
      ? [minutes, "minute"]
      : minutes < 24 * 60
        ? [Math.floor(minutes / 60), "hour"]
        : [Math.floor(minutes / 60 / 24), "day"];
  return `${amount} ${unit}${amount === 1 ? "" : "s"} ago`;
}

export function isHiddenRepo(repo: string, patterns: string[]): boolean {
  const full = repo.toLowerCase();
  const [owner = "", name = ""] = full.split("/");
  return patterns.some((pattern) => {
    const text = readRepo(pattern);
    if (!text.includes("/")) return text === name;
    return text === full || text === `${owner}/*`;
  });
}

const readRepo = (text: string) =>
  text
    .trim()
    .toLowerCase()
    .replace(/^(https?:\/\/)?(www\.)?github\.com\//, "")
    .replace(/\/+$|\.git$/g, "");

/** When GitHub takes requests again, if that is what it complains about. */
function limitedUntil(response: HttpResponse, now: number): number | null {
  if (response.status !== 403 && response.status !== 429) return null;
  const wait = Number(response.headers["retry-after"]);
  if (wait > 0) return now + wait * SECOND;
  if (response.headers["x-ratelimit-remaining"] !== "0") return null;
  return Math.max(Number(response.headers["x-ratelimit-reset"]) * SECOND, now) || now + HOUR;
}

async function refresh(
  ctx: PluginContext<Settings>,
  user: string,
  cache: Cache | null,
): Promise<Cache> {
  const now = Date.now();
  const token = ctx.settings.token.trim();
  const later = (ms: number): Cache => ({
    ...(cache ?? { user, withToken: Boolean(token), etag: "", activities: [] }),
    nextAt: now + ms,
  });

  let response: HttpResponse;
  try {
    response = await ctx.http.fetch(`https://api.github.com/users/${user}/events/public`, {
      query: { per_page: 50 },
      headers: {
        accept: "application/vnd.github+json",
        ...(token && { authorization: `Bearer ${token}` }),
        ...(cache?.etag && { "if-none-match": cache.etag }),
      },
    });
  } catch (error) {
    if (String(error).includes("permission")) throw error;
    ctx.log.warn("GitHub cannot be reached.", error);
    return later(MINUTE);
  }

  // Without a token GitHub allows 60 requests per hour, shared by everyone on the same connection.
  const pause = Math.max(
    token ? MINUTE : 3 * MINUTE,
    (Number(response.headers["x-poll-interval"]) || 0) * SECOND,
  );
  if (response.status === 304) return later(pause);
  if (response.status === 401) {
    throw new Error("GitHub does not accept the token. Create a new one or leave the field empty.");
  }
  if (response.status === 404) throw new Error(`GitHub has no user named "${user}".`);
  const limit = limitedUntil(response, now);
  if (limit) {
    ctx.log.warn("GitHub's request limit is used up. A token in the settings raises it.");
    return later(limit - now + SECOND);
  }
  if (response.status >= 500) {
    ctx.log.warn(`GitHub has a problem (status ${response.status}).`);
    return later(pause);
  }
  if (!response.ok) throw new Error(`GitHub answered with status ${response.status}.`);

  const activities = response
    .json<GitHubEvent[]>()
    .map(toActivity)
    .filter((activity) => activity !== null)
    .sort((a, b) => b.at - a.at);
  return {
    user,
    withToken: Boolean(token),
    etag: response.headers.etag ?? "",
    nextAt: now + pause,
    activities,
  };
}

export default definePlugin<Settings>({
  async update(ctx) {
    const { settings } = ctx;
    const user = readUser(settings.username);
    if (!/^[a-z\d][a-z\d_-]*$/i.test(user)) {
      throw new Error(`"${settings.username}" is not a GitHub user name.`);
    }
    const stored = await ctx.storage.get<Cache>("cache");
    // A new token has its own limit, so there is no reason to wait for the old one.
    const valid =
      stored?.user.toLowerCase() === user.toLowerCase() &&
      stored.withToken === Boolean(settings.token.trim());
    let cache = valid ? stored : null;
    if (!cache || Date.now() >= cache.nextAt) {
      cache = await refresh(ctx, user, cache);
      await ctx.storage.set("cache", cache);
    }

    const now = Date.now();
    const shown = cache.activities.filter(
      (activity) =>
        now - activity.at < settings.hours * HOUR &&
        settings.kinds.includes(activity.kind) &&
        !isHiddenRepo(activity.repo, settings.hiddenRepos),
    );
    const [latest] = shown;
    if (!latest) return null;
    const [owner, repoName] = latest.repo.split("/");
    return {
      variables: {
        event: latest.event,
        title: latest.title,
        repo: latest.repo,
        repoName,
        owner,
        repoUrl: `https://github.com/${latest.repo}`,
        url: latest.url,
        number: latest.number,
        branch: latest.branch,
        emoji: latest.emoji,
        ago: timeAgo(now - latest.at),
        count: shown.length,
        user,
        userUrl: `https://github.com/${user}`,
        avatar: latest.avatar,
        ownerAvatar: latest.ownerAvatar,
        startedAt: latest.at,
      },
    };
  },
});
