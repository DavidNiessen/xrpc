import type { PluginManifest, RenderedPresence } from "@xrpc/schema";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { examplePresence, formatTimer, headline, MemberRow, PresenceCard } from "../src/index";

const song: RenderedPresence = {
  type: "listening",
  name: "Apple Music",
  statusDisplay: "state",
  details: "Nights",
  state: "Frank Ocean",
  largeText: "Blonde",
  buttons: [{ label: "Listen", url: "https://a.example" }],
};

it("shows every part of a song", () => {
  const html = renderToStaticMarkup(<PresenceCard presence={song} still />);
  for (const text of ["Listening to Apple Music", "Nights", "Frank Ocean", "Blonde", "Listen"]) {
    expect(html).toContain(text);
  }
});

it("puts the name of a game into the card", () => {
  const game: RenderedPresence = { type: "playing", party: [2, 4], buttons: [] };
  const html = renderToStaticMarkup(<PresenceCard presence={game} appName="Chess" />);
  expect(headline(game, "Chess")).toBe("Playing");
  expect(html).toContain("Chess");
  expect(html).toContain("(2 of 4)");
});

it("follows the chosen line in the member list", () => {
  const html = renderToStaticMarkup(<MemberRow presence={song} user={{ name: "Dev" }} />);
  expect(html).toContain("Listening to <b>Frank Ocean</b>");
});

it("formats timers", () => {
  expect(formatTimer(65_000)).toBe("01:05");
  expect(formatTimer(3_725_000)).toBe("1:02:05");
  expect(formatTimer(-5)).toBe("00:00");
});

it("fills examples with a running timer and the default button", () => {
  const manifest = {
    variables: [
      { key: "title", label: "", example: "Nights" },
      { key: "startedAt", label: "", example: "" },
      { key: "endsAt", label: "", example: "" },
    ],
    presence: {
      type: "listening",
      details: "{title}",
      timestamps: { mode: "custom", start: "{startedAt}", end: "{endsAt}" },
    },
  } as unknown as PluginManifest;
  const presence = examplePresence(manifest, 1_000_000_000);
  expect(presence.details).toBe("Nights");
  expect(presence.start).toBeLessThan(1_000_000_000);
  expect(presence.end).toBeGreaterThan(1_000_000_000);
  expect(presence.buttons[0]?.label).toBe("Get xrpc");
  expect(examplePresence(manifest, 0, { buttons: [] }).buttons).toEqual([]);
});
