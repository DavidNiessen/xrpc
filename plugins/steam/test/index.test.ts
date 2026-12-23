import { createTestHost, type TestHostOptions, type TestResponse } from "@xrpc/sdk/testing";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import manifest from "../plugin.json";
import plugin, { formatPlaytime, isHidden, isSteamApp } from "../src/index";

const NOW = 1_790_000_000_000;
beforeEach(() => vi.useFakeTimers({ now: NOW }));
afterEach(() => vi.useRealTimers());

const steamId = "76561197960287930";
const player = {
  steamid: steamId,
  personaname: "nightowl",
  profileurl: `https://steamcommunity.com/profiles/${steamId}/`,
  avatarfull: "https://avatars.steamstatic.com/a_full.jpg",
};
const playing = { ...player, gameid: "413150", gameextrainfo: "Stardew Valley" };
const store: TestResponse = {
  json: {
    response: {
      store_items: [
        {
          appid: 413150,
          assets: {
            asset_url_format: "steam/apps/413150/${FILENAME}?t=1",
            header: "7f88/header.jpg",
          },
        },
      ],
    },
  },
};

const host = (
  summary: TestResponse = { json: { response: { players: [playing] } } },
  options: TestHostOptions = {},
  artwork = store,
) =>
  createTestHost(plugin, manifest, {
    http: ({ url }) => {
      if (url.includes("GetPlayerSummaries")) return summary;
      if (url.includes("GetItems")) return artwork;
      return {
        json: {
          response: {
            total_count: 1,
            games: [{ appid: 413150, playtime_2weeks: 560, playtime_forever: 7450 }],
          },
        },
      };
    },
    ...options,
    settings: { apiKey: "k", steamId, ...options.settings },
  });
const players = (...list: object[]): TestResponse => ({ json: { response: { players: list } } });

it("shows the game with artwork, playtime and timer", async () => {
  expect(await host().render()).toEqual({
    type: "playing",
    name: "Stardew Valley",
    statusDisplay: "name",
    details: "124 hours played",
    state: "9 hours in the last two weeks",
    largeImage:
      "https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/413150/7f88/header.jpg?t=1",
    largeText: "Stardew Valley",
    largeUrl: "https://store.steampowered.com/app/413150",
    start: NOW,
    buttons: [],
  });
});

it("asks for artwork and playtime only once", async () => {
  const steam = host();
  await steam.render();
  await steam.render();
  expect(steam.requests).toHaveLength(4);
});

it("falls back to the old address of the artwork", async () => {
  const presence = await host(undefined, {}, { status: 500 }).render();
  expect(presence?.largeImage).toBe(
    "https://cdn.cloudflare.steamstatic.com/steam/apps/413150/header.jpg",
  );
});

it("keeps the timer after a restart, but not after a long break", async () => {
  const first = host();
  await first.render();
  vi.advanceTimersByTime(5 * 60_000);
  const second = host(undefined, { storage: first.state.storage });
  expect((await second.render())?.start).toBe(NOW);
  vi.advanceTimersByTime(60 * 60_000);
  expect((await second.render())?.start).toBe(NOW + 65 * 60_000);
});

it("is inactive without a game", async () => {
  expect(await host(players(player)).render()).toBeNull();
});

it("shows shortcuts by name only", async () => {
  const shortcut = players({
    ...player,
    gameid: "13835058055282163712",
    gameextrainfo: "Minecraft",
  });
  const steam = host(shortcut);
  const presence = await steam.render();
  expect(presence?.name).toBe("Minecraft");
  expect(presence?.largeImage).toBeUndefined();
  expect(steam.requests).toHaveLength(1);
  expect(await host(shortcut, { settings: { nonSteam: false } }).render()).toBeNull();
});

it("hides games on the list", async () => {
  expect(await host(undefined, { settings: { hidden: ["stardew"] } }).render()).toBeNull();
  expect(isHidden({ id: "10", name: "Counter-Strike" }, ["", "1"])).toBe(false);
  expect(isHidden({ id: "10", name: "Counter-Strike" }, ["10"])).toBe(true);
});

it("explains a wrong key and a wrong ID", async () => {
  await expect(host({ status: 403, text: "<html>" }).render()).rejects.toThrow("API key");
  await expect(host(players()).render()).rejects.toThrow("does not know the SteamID64");
});

it("waits out outages", async () => {
  const down = host({ status: 503 });
  expect(await down.render()).toBeNull();
  expect(down.logs[0]).toContain("503");
});

it("formats playtime and tells apps from shortcuts", () => {
  expect(formatPlaytime(undefined)).toBeNull();
  expect(formatPlaytime(1)).toBe("1 minute");
  expect(formatPlaytime(61)).toBe("1 hour");
  expect(formatPlaytime(90_000)).toBe("1,500 hours");
  expect(isSteamApp("413150")).toBe(true);
  expect(isSteamApp("13835058055282163712")).toBe(false);
});
