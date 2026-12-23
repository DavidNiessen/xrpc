import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { unzipSync } from "fflate";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildProject, loadProject, PluginError, packFiles } from "../src/cli/project";
import { starterFiles } from "../src/cli/template";
import { definePlugin, playbackTimes } from "../src/index";
import { findTrack } from "../src/music";
import { createTestHost } from "../src/testing";

const manifest = {
  manifestVersion: 1,
  id: "com.example.demo",
  name: "Demo",
  version: "1.0.0",
  description: "A demo.",
  author: { name: "Someone" },
  license: "MIT",
  main: "main.js",
  icon: "icon.svg",
  engines: { xrpc: ">=0.1.0" },
  categories: ["other"],
  interval: 5,
  permissions: { network: ["itunes.apple.com", "{settings.server}"], media: true },
  variables: [{ key: "title", label: "Title", example: "Nights" }],
  settings: [{ key: "server", type: "text", label: "Server", default: "nas.local:80" }],
  presence: { type: "listening", details: "{title}" },
};

describe("createTestHost", () => {
  const plugin = definePlugin({
    async update(ctx) {
      const song = await ctx.media.current();
      return song && { variables: { title: song.title } };
    },
  });

  it("renders with the template of the manifest", async () => {
    const host = createTestHost(plugin, manifest, { media: [{ title: "Nights" }] });
    expect(await host.render()).toMatchObject({ type: "listening", details: "Nights" });
    host.state.media = [];
    expect(await host.render()).toBeNull();
  });

  it("enforces permissions and hosts", async () => {
    const { context } = createTestHost(plugin, manifest, { http: () => ({ json: 1 }) });
    await expect(context.system.info()).rejects.toThrow("system");
    await expect(context.http.fetch("https://evil.example")).rejects.toThrow("evil.example");
    await expect(context.http.fetch("http://itunes.apple.com")).rejects.toThrow();
    expect((await context.http.fetch("http://nas.local/x")).json()).toBe(1);
  });

  it("rejects variables that the manifest does not list", async () => {
    const host = createTestHost(
      definePlugin({ update: () => ({ variables: { typo: 1 } }) }),
      manifest,
    );
    await expect(host.update()).rejects.toThrow('"typo"');
  });
});

describe("playbackTimes", () => {
  it("has values only while playing", () => {
    const session = { positionMs: 1000, durationMs: 5000, measuredAt: 10_000 } as const;
    expect(playbackTimes({ ...session, state: "playing" })).toEqual({
      startedAt: 9000,
      endsAt: 14_000,
    });
    expect(playbackTimes({ ...session, state: "paused" }).startedAt).toBeNull();
  });
});

describe("findTrack", () => {
  const song = { title: "Nights (Remastered)", artist: "Frank Ocean", album: "Blonde" };
  const results = [
    { trackName: "Nights", artistName: "Someone Else", artworkUrl100: "https://x/100x100bb.jpg" },
    { trackName: "Nights", artistName: "Frank Ocean", artworkUrl100: "https://y/100x100bb.jpg" },
  ];

  it("picks the right artist, asks for a large cover and caches", async () => {
    const plugin = definePlugin({ update: () => null });
    const host = createTestHost(plugin, manifest, { http: () => ({ json: { results } }) });
    const track = await findTrack(host.context, song);
    expect(track.artwork).toBe("https://y/512x512bb.jpg");
    await findTrack(host.context, song);
    expect(host.requests).toHaveLength(1);
  });

  it("does not remember failures", async () => {
    const plugin = definePlugin({ update: () => null });
    const host = createTestHost(plugin, manifest, { http: () => ({ status: 503 }) });
    expect((await findTrack(host.context, song)).artwork).toBeNull();
    await findTrack(host.context, song);
    expect(host.requests).toHaveLength(2);
  });
});

describe("project", () => {
  let folder: string;
  const write = async (files: Record<string, string>) => {
    for (const [name, content] of Object.entries(files)) {
      await mkdir(dirname(join(folder, name)), { recursive: true });
      await writeFile(join(folder, name), content);
    }
  };
  beforeEach(async () => {
    folder = await mkdtemp(join(tmpdir(), "xrpc-sdk-"));
  });
  afterEach(() => rm(folder, { recursive: true }));

  it("builds and packs the starter reproducibly", async () => {
    await write(starterFiles("com.example.starter", "Starter"));
    // The starter imports the SDK by name, which only resolves once it is installed.
    const source = await readFile(join(folder, "src/index.ts"), "utf8");
    const sdk = JSON.stringify(join(import.meta.dirname, "../src/index.ts"));
    await write({ "src/index.ts": source.replace('"@xrpc/sdk"', sdk) });
    const project = await loadProject(folder);
    const files = await buildProject(project);
    const first = packFiles(project.manifest, files);
    expect(first.file).toBe("com.example.starter-0.1.0.xrpcplugin");
    expect(packFiles(project.manifest, files).sha256).toBe(first.sha256);
    expect(Object.keys(unzipSync(first.bytes))).toEqual([
      "README.md",
      "icon.svg",
      "main.js",
      "plugin.json",
    ]);
  });

  it("reports unknown variables and broken templates", async () => {
    const presence = { type: "playing", details: "{nope}", state: "{title" };
    await write({ "plugin.json": JSON.stringify({ ...manifest, presence }), "icon.svg": "<svg/>" });
    const error = await loadProject(folder).catch((error: unknown) => error);
    expect(error).toBeInstanceOf(PluginError);
    expect((error as PluginError).problems).toEqual([
      'presence.details: "nope" is not listed in variables',
      'presence.state: Missing "}"',
    ]);
  });
});
