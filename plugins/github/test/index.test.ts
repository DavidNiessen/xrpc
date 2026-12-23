import { createTestHost, type TestHostOptions } from "@xrpc/sdk/testing";
import { beforeEach, expect, it, vi } from "vitest";
import manifest from "../plugin.json";
import { type GitHubEvent, toActivity } from "../src/events";
import plugin, { isHiddenRepo, readUser, timeAgo } from "../src/index";

const now = Date.parse("2026-01-10T12:00:00Z");
const minutesAgo = (count: number) => new Date(now - count * 60_000).toISOString();

const event = (type: string, payload: GitHubEvent["payload"], change = {}): GitHubEvent => ({
  type,
  created_at: minutesAgo(20),
  actor: { login: "ada", avatar_url: "https://avatars.githubusercontent.com/u/1?v=4" },
  repo: { name: "ada/shop" },
  payload,
  ...change,
});
const push = event("PushEvent", { ref: "refs/heads/main", head: "abc" });

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(now);
});

const host = (options: TestHostOptions = {}) =>
  createTestHost(plugin, manifest, {
    http: () => ({ json: [push], headers: { etag: '"1"', "x-poll-interval": "60" } }),
    ...options,
    settings: { username: "ada", ...options.settings },
  });

it("shows the latest activity with a button", async () => {
  expect(await host().render()).toEqual({
    type: "playing",
    name: "GitHub",
    statusDisplay: "details",
    details: "Pushed to main",
    detailsUrl: "https://github.com/ada/shop/commit/abc",
    state: "ada/shop",
    stateUrl: "https://github.com/ada/shop",
    largeImage: "https://avatars.githubusercontent.com/u/1?s=256&v=4",
    largeUrl: "https://github.com/ada",
    start: now - 20 * 60_000,
    buttons: [{ label: "View repository", url: "https://github.com/ada/shop" }],
  });
});

it("asks again only after a while, and with the last ETag", async () => {
  const app = host({
    http: ({ headers }) =>
      headers?.["if-none-match"]
        ? { status: 304 }
        : { json: [push], headers: { etag: '"1"', "x-poll-interval": "60" } },
  });
  await app.update();
  vi.setSystemTime(now + 179_000);
  await app.update();
  expect(app.requests).toHaveLength(1);
  vi.setSystemTime(now + 180_000);
  expect((await app.render())?.details).toBe("Pushed to main");
  expect(app.requests).toHaveLength(2);
  expect(app.requests[1]?.headers?.["if-none-match"]).toBe('"1"');
});

it("sends the token and asks more often with one", async () => {
  const app = host({ settings: { token: " secret " } });
  await app.update();
  vi.setSystemTime(now + 60_000);
  await app.update();
  expect(app.requests).toHaveLength(2);
  expect(app.requests[0]?.headers?.authorization).toBe("Bearer secret");
  app.state.settings = { username: "ada" };
  await app.update();
  expect(app.requests[2]?.headers).toEqual({ accept: "application/vnd.github+json" });
});

it("starts over for another user", async () => {
  const app = host();
  await app.update();
  app.state.settings = { username: "grace" };
  await app.update();
  expect(app.requests.map((request) => request.url)).toEqual([
    "https://api.github.com/users/ada/events/public",
    "https://api.github.com/users/grace/events/public",
  ]);
  expect(app.requests[1]?.headers?.["if-none-match"]).toBeUndefined();
});

it("leaves out what is old, hidden or not wanted", async () => {
  expect(
    await host({ http: () => ({ json: [{ ...push, created_at: minutesAgo(1500) }] }) }).render(),
  ).toBeNull();
  expect(await host({ settings: { hiddenRepos: ["ada/shop"] } }).render()).toBeNull();
  expect(await host({ settings: { kinds: ["release"] } }).render()).toBeNull();
  expect(await host({ http: () => ({ json: [] }) }).render()).toBeNull();
});

it("explains what the user can fix", async () => {
  await expect(host({ http: () => ({ status: 404 }) }).update()).rejects.toThrow("no user named");
  await expect(host({ http: () => ({ status: 401 }) }).update()).rejects.toThrow("the token");
  await expect(host({ settings: { username: "a b" } }).update()).rejects.toThrow("not a GitHub");
});

it("waits when the limit is used up", async () => {
  const app = host({
    http: () => ({
      status: 403,
      headers: {
        "x-ratelimit-remaining": "0",
        "x-ratelimit-reset": String(now / 1000 + 600),
      },
    }),
  });
  expect(await app.update()).toBeNull();
  vi.setSystemTime(now + 599_000);
  await app.update();
  expect(app.requests).toHaveLength(1);
  expect(app.logs[0]).toContain("limit");
  vi.setSystemTime(now + 602_000);
  await app.update();
  expect(app.requests).toHaveLength(2);
});

it("keeps the last activity while GitHub is out of reach", async () => {
  let online = true;
  const app = host({
    http: () => {
      if (!online) throw new Error("request failed: dns error");
      return { json: [push] };
    },
  });
  await app.update();
  online = false;
  vi.setSystemTime(now + 180_000);
  expect((await app.render())?.details).toBe("Pushed to main");
});

it("puts every kind of event into words", () => {
  const words = (type: string, payload: GitHubEvent["payload"]) =>
    toActivity(event(type, payload))?.event;
  expect(words("PullRequestEvent", { action: "opened", number: 3 })).toBe("Opened pull request #3");
  expect(words("PullRequestEvent", { action: "merged", number: 3 })).toBe("Merged pull request #3");
  expect(
    words("PullRequestEvent", { action: "closed", number: 3, pull_request: { merged: true } }),
  ).toBe("Merged pull request #3");
  expect(words("PullRequestEvent", { action: "labeled", number: 3 })).toBeUndefined();
  expect(
    words("PullRequestReviewEvent", {
      action: "created",
      pull_request: { number: 3 },
      review: { state: "approved" },
    }),
  ).toBe("Approved pull request #3");
  expect(words("IssuesEvent", { action: "closed", issue: { number: 4 } })).toBe("Closed issue #4");
  expect(
    words("IssueCommentEvent", { action: "created", issue: { number: 4, pull_request: {} } }),
  ).toBe("Commented on pull request #4");
  expect(words("ReleaseEvent", { action: "published", release: { tag_name: "v1.2.0" } })).toBe(
    "Released v1.2.0",
  );
  expect(words("CreateEvent", { ref_type: "repository", ref: null })).toBe(
    "Created a new repository",
  );
  expect(words("CreateEvent", { ref_type: "tag", ref: "v1" })).toBe("Created tag v1");
  expect(words("ForkEvent", { action: "forked" })).toBe("Forked a repository");
  expect(words("WatchEvent", { action: "started" })).toBe("Starred a repository");
  expect(words("GollumEvent", { pages: [{ title: "Home" }] })).toBe("Edited the wiki");
  expect(words("DeleteEvent", { ref: "old", ref_type: "branch" })).toBeUndefined();
});

it("reads user names and repositories the way people type them", () => {
  expect(readUser(" @ada ")).toBe("ada");
  expect(readUser("https://github.com/ada?tab=repositories")).toBe("ada");
  expect(isHiddenRepo("Ada/Shop", ["https://github.com/ada/shop/"])).toBe(true);
  expect(isHiddenRepo("ada/shop", ["ada/*"])).toBe(true);
  expect(isHiddenRepo("ada/shop", ["shop"])).toBe(true);
  expect(isHiddenRepo("ada/shop", ["ada/shopping", ""])).toBe(false);
});

it("says how long ago something was", () => {
  expect(timeAgo(5_000)).toBe("just now");
  expect(timeAgo(60_000)).toBe("1 minute ago");
  expect(timeAgo(5 * 3_600_000)).toBe("5 hours ago");
  expect(timeAgo(50 * 3_600_000)).toBe("2 days ago");
});
