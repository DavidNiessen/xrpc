import { createTestHost, type TestHostOptions, type TestResponse } from "@xrpc/sdk/testing";
import { expect, it } from "vitest";
import manifest from "../plugin.json";
import plugin, { formatClock } from "../src/index";

const game = {
  id: "iet0Heir",
  rated: true,
  variant: "standard",
  speed: "blitz",
  perf: "blitz",
  createdAt: 1_796_156_195_394,
  lastMoveAt: 1_796_156_580_174,
  status: "started",
  players: {
    white: { user: { name: "Lance5500", title: "LM", id: "lance5500" }, rating: 2550 },
    black: { user: { name: "Rooster983", id: "rooster983" }, rating: 1600 },
  },
  opening: { eco: "C00", name: "French Defense: Mediterranean Defense", ply: 4 },
  moves: "e4 e6 d4 Nf6 e5",
  clock: { initial: 300, increment: 3, totalTime: 420 },
};

const host = (answer: TestResponse | (() => TestResponse), options: TestHostOptions = {}) =>
  createTestHost(plugin, manifest, {
    http: () => (typeof answer === "function" ? answer() : answer),
    ...options,
    settings: { username: "Rooster983", ...options.settings },
  });
const running = (changes: object = {}): TestResponse => ({ json: { ...game, ...changes } });

it("shows the game from the side of the user", async () => {
  const lichess = host(running());
  expect(await lichess.render()).toEqual({
    type: "playing",
    name: "Lichess",
    statusDisplay: "name",
    details: "Blitz 5+3 vs LM Lance5500 (2550)",
    detailsUrl: "https://lichess.org/iet0Heir/black",
    state: "Black · French Defense",
    largeImage: "https://lichess1.org/game/export/gif/thumbnail/iet0Heir.gif?ply=5",
    largeText: "Rated · Move 3",
    largeUrl: "https://lichess.org/iet0Heir/black",
    start: game.createdAt,
    buttons: [{ label: "Watch", url: "https://lichess.org/iet0Heir/black" }],
  });
  expect(lichess.requests[0]).toMatchObject({
    url: "https://lichess.org/api/user/Rooster983/current-game",
    headers: { accept: "application/json" },
  });
});

it("ignores finished and correspondence games", async () => {
  expect(await host(running({ status: "mate" })).render()).toBeNull();
  const slow = running({ speed: "correspondence", clock: undefined, daysPerTurn: 3 });
  expect(await host(slow).render()).toBeNull();
  const presence = await host(slow, { settings: { correspondence: true } }).render();
  expect(presence?.details).toBe("Correspondence 3 days vs LM Lance5500 (2550)");
});

it("handles variants, the computer and a game before the first move", async () => {
  const presence = await host(
    running({
      variant: "kingOfTheHill",
      rated: false,
      players: { white: { aiLevel: 3 }, black: game.players.black },
      opening: undefined,
      moves: "",
    }),
  ).render();
  expect(presence?.details).toBe("King of the Hill 5+3 vs Stockfish level 3");
  expect(presence?.state).toBe("Black");
  expect(presence?.largeText).toBe("Casual");
});

it("hides what the user does not want to share", async () => {
  const presence = await host(running(), {
    settings: { ratings: false, opponentName: false, showOpening: false, watch: false },
  }).render();
  expect(presence?.details).toBe("Blitz 5+3 vs an opponent");
  expect(presence?.state).toBe("Black");
  expect(presence?.largeImage).toBeUndefined();
  expect(presence?.buttons).toEqual([]);
});

it("keeps the game and waits when it asked too often", async () => {
  let answer = running();
  const lichess = host(() => answer);
  await lichess.update();
  answer = { status: 429 };
  expect(await lichess.update()).toMatchObject({
    variables: { opponent: "Lance5500" },
    nextUpdate: 65_000,
  });
  lichess.state.settings = { username: "someone" };
  expect(await lichess.update()).toBeNull();
});

it("explains an unknown user and waits out outages", async () => {
  await expect(host({ status: 404 }).render()).rejects.toThrow('user called "Rooster983"');
  expect(await host({ status: 502 }).render()).toBeNull();
  const offline = host(() => {
    throw new Error("offline");
  });
  expect(await offline.render()).toBeNull();
});

it("writes time controls like Lichess", () => {
  expect(formatClock({ clock: { initial: 30, increment: 0 } })).toBe("½+0");
  expect(formatClock({ clock: { initial: 90, increment: 1 } })).toBe("1.5+1");
  expect(formatClock({ daysPerTurn: 1 })).toBe("1 day");
  expect(formatClock({})).toBeNull();
});
