import { describe, expect, it } from "vitest";
import type { DiscordState } from "~/bindings/DiscordState";
import type { Snapshot } from "~/bindings/Snapshot";
import { splitPermissions } from "~/lib/permissions";
import { describeState, listSources } from "~/lib/sources";

describe("splitPermissions", () => {
  const all = {
    network: ["a.example", "*.b.example"],
    images: ["c.example"],
    media: true,
    processes: ["code"],
  };

  it("gives every host and every other permission its own switch", () => {
    expect(splitPermissions(all).map(({ key }) => key)).toEqual([
      "network:a.example",
      "network:*.b.example",
      "images:c.example",
      "media",
      "processes",
    ]);
    expect(splitPermissions({ media: false, network: [] })).toEqual([]);
  });

  it("puts the parts together again", () => {
    const parts = splitPermissions(all);
    expect(parts.reduce((sum, { add }) => add(sum), {})).toEqual(all);
    expect(parts[0]?.remove(all)).toEqual({ ...all, network: ["*.b.example"] });
    expect(parts[2]?.remove(all)).toEqual({ ...all, images: [] });
    expect(parts[3]?.remove(all)).toEqual({ ...all, media: undefined });
  });
});

describe("listSources", () => {
  it("follows the order and leaves out what is gone", () => {
    const snapshot = {
      order: ["plugin:dev.a", "presence:1", "plugin:gone", "presence:gone"],
      presences: [{ id: "1", name: "Mine", enabled: false }],
      plugins: [{ id: "dev.a", name: "A", icon: "data:,", enabled: true }],
    } as unknown as Snapshot;
    expect(listSources(snapshot)).toEqual([
      {
        id: "plugin:dev.a",
        kind: "plugin",
        key: "dev.a",
        name: "A",
        icon: "data:,",
        enabled: true,
      },
      { id: "presence:1", kind: "presence", key: "1", name: "Mine", icon: null, enabled: false },
    ]);
  });
});

describe("describeState", () => {
  const user = { id: "7", username: "ada", displayName: "Ada", avatarUrl: null };

  it("describes a source without a state as off", () => {
    expect(describeState(undefined, { status: "searching" })).toEqual({
      text: "Off",
      tone: "quiet",
    });
  });

  it("calls a source on your profile only while Discord is connected", () => {
    const text = (discord: DiscordState) => describeState({ state: "shown" }, discord).text;
    expect(text({ status: "connected", user, problem: null })).toBe("On your profile");
    expect(text({ status: "searching" })).toBe("Waits for Discord");
    expect(text({ status: "invalidId" })).toBe("Waits for Discord");
  });
});
