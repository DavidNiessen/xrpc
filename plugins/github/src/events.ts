/** The parts of https://docs.github.com/en/rest/using-the-rest-api/github-event-types in use. */
export interface GitHubEvent {
  type: string;
  created_at: string;
  actor: { login: string; avatar_url?: string };
  org?: { avatar_url?: string };
  repo: { name: string };
  payload: {
    action?: string;
    ref?: string | null;
    ref_type?: string;
    head?: string;
    number?: number;
    issue?: { number: number; title?: string; html_url?: string; pull_request?: unknown };
    /** Shortened since October 2025, so title and link are often missing. */
    pull_request?: { number?: number; title?: string; html_url?: string; merged?: boolean };
    review?: { state?: string; html_url?: string };
    comment?: { html_url?: string };
    discussion?: { number?: number; title?: string; html_url?: string };
    release?: { tag_name?: string; name?: string | null; html_url?: string };
    forkee?: { full_name?: string };
    pages?: { title?: string; html_url?: string }[];
  };
}

/** What is kept in storage. */
export type Activity = {
  kind: string;
  event: string;
  emoji: string;
  repo: string;
  at: number;
  title: string;
  url: string;
  number: number | null;
  branch: string;
  avatar: string;
  ownerAvatar: string;
};

const pullActions: Record<string, [string, string]> = {
  opened: ["Opened", "🌱"],
  reopened: ["Reopened", "🌱"],
  merged: ["Merged", "🎉"],
  closed: ["Closed", "🚪"],
};

const reviewStates: Record<string, [string, string]> = {
  approved: ["Approved", "✅"],
  changes_requested: ["Requested changes on", "✏️"],
};

const sized = (address: string | undefined) => {
  if (!address) return "";
  const [base, query = ""] = address.split("?");
  const rest = query.split("&").filter((part) => part && !part.startsWith("s="));
  return `${base}?${["s=256", ...rest].join("&")}`;
};

type Description = Pick<Activity, "kind" | "event" | "emoji"> & {
  title?: string | null;
  url?: string;
  number?: number;
  branch?: string;
};

function describe({ type, payload, repo }: GitHubEvent): Description | null {
  const web = `https://github.com/${repo.name}`;
  const { action = "" } = payload;
  switch (type) {
    case "PushEvent": {
      const ref = payload.ref ?? "";
      const branch = ref.replace(/^refs\/(heads|tags)\//, "");
      if (ref.startsWith("refs/tags/")) return null;
      return {
        kind: "push",
        event: branch ? `Pushed to ${branch}` : "Pushed commits",
        emoji: "🚀",
        branch,
        url: payload.head ? `${web}/commit/${payload.head}` : web,
      };
    }
    case "PullRequestEvent": {
      const pull = payload.pull_request;
      const [verb, emoji] =
        pullActions[action === "closed" && pull?.merged ? "merged" : action] ?? [];
      const number = payload.number ?? pull?.number;
      if (!verb || !emoji || !number) return null;
      return {
        kind: "pull",
        event: `${verb} pull request #${number}`,
        emoji,
        number,
        title: pull?.title,
        url: pull?.html_url ?? `${web}/pull/${number}`,
      };
    }
    case "PullRequestReviewEvent":
    case "PullRequestReviewCommentEvent": {
      const pull = payload.pull_request;
      if (!pull?.number || action === "dismissed") return null;
      const state = payload.review?.state?.toLowerCase() ?? "";
      const [verb, emoji] = reviewStates[state] ?? ["Reviewed", "👀"];
      return {
        kind: "review",
        event: `${verb} pull request #${pull.number}`,
        emoji,
        number: pull.number,
        title: pull.title,
        url:
          payload.review?.html_url ??
          payload.comment?.html_url ??
          pull.html_url ??
          `${web}/pull/${pull.number}`,
      };
    }
    case "IssuesEvent": {
      const { issue } = payload;
      if (!issue || !["opened", "closed", "reopened"].includes(action)) return null;
      return {
        kind: "issue",
        event: `${action.charAt(0).toUpperCase()}${action.slice(1)} issue #${issue.number}`,
        emoji: action === "closed" ? "✅" : "🐛",
        number: issue.number,
        title: issue.title,
        url: issue.html_url ?? `${web}/issues/${issue.number}`,
      };
    }
    case "IssueCommentEvent": {
      const { issue } = payload;
      if (!issue) return null;
      return {
        kind: "comment",
        event: `Commented on ${issue.pull_request ? "pull request" : "issue"} #${issue.number}`,
        emoji: "💬",
        number: issue.number,
        title: issue.title,
        url: payload.comment?.html_url ?? issue.html_url ?? `${web}/issues/${issue.number}`,
      };
    }
    case "CommitCommentEvent":
      return {
        kind: "comment",
        event: "Commented on a commit",
        emoji: "💬",
        url: payload.comment?.html_url,
      };
    case "DiscussionEvent":
      return {
        kind: "comment",
        event: "Started a discussion",
        emoji: "💬",
        number: payload.discussion?.number,
        title: payload.discussion?.title,
        url: payload.discussion?.html_url,
      };
    case "ReleaseEvent": {
      const { release } = payload;
      if (!release || action !== "published") return null;
      const tag = release.tag_name ?? "";
      return {
        kind: "release",
        event: tag ? `Released ${tag}` : "Published a release",
        emoji: "📦",
        branch: tag,
        title: release.name === tag ? "" : release.name,
        url: release.html_url ?? `${web}/releases`,
      };
    }
    case "CreateEvent": {
      if (payload.ref_type === "repository") {
        return { kind: "create", event: "Created a new repository", emoji: "✨" };
      }
      const branch = payload.ref ?? "";
      return {
        kind: "create",
        event: `Created ${payload.ref_type ?? "branch"} ${branch}`.trim(),
        emoji: payload.ref_type === "tag" ? "🏷️" : "🌿",
        branch,
        url: branch ? `${web}/tree/${branch}` : web,
      };
    }
    case "PublicEvent":
      return { kind: "create", event: "Made a repository public", emoji: "✨" };
    case "ForkEvent":
      return {
        kind: "fork",
        event: "Forked a repository",
        emoji: "🍴",
        url: payload.forkee?.full_name && `https://github.com/${payload.forkee.full_name}`,
      };
    case "WatchEvent":
      return { kind: "star", event: "Starred a repository", emoji: "⭐" };
    case "GollumEvent":
      return {
        kind: "wiki",
        event: "Edited the wiki",
        emoji: "📖",
        title: payload.pages?.[0]?.title,
        url: payload.pages?.[0]?.html_url,
      };
    default:
      return null;
  }
}

export function toActivity(event: GitHubEvent): Activity | null {
  const found = describe(event);
  const at = Date.parse(event.created_at);
  if (!found || !at) return null;
  const avatar = sized(event.actor.avatar_url);
  return {
    kind: found.kind,
    event: found.event,
    emoji: found.emoji,
    repo: event.repo.name,
    at,
    title: found.title ?? "",
    url: found.url || `https://github.com/${event.repo.name}`,
    number: found.number ?? null,
    branch: found.branch ?? "",
    avatar,
    ownerAvatar: sized(event.org?.avatar_url) || avatar,
  };
}
