import { describe, expect, it } from "vitest";
import {
  historyApps,
  hostPattern,
  manifestSchema,
  type PluginManifestInput,
  readableApps,
} from "../src/index";
import apps from "../testdata/apps.json";
import withHistory from "../testdata/history-apps.json";

const valid: PluginManifestInput = {
  manifestVersion: 1,
  id: "com.example.demo",
  name: "Demo",
  version: "1.0.0",
  description: "A demo.",
  author: { name: "Someone" },
  license: "MIT",
  main: "main.js",
  icon: "icon.svg",
  engines: { xrpc: ">=1.0.0" },
  categories: ["other"],
  interval: 5,
  settings: [{ key: "server", type: "text", label: "Server" }],
  presence: { type: "playing", details: "{title}" },
};

const messages = (input: unknown) => {
  const result = manifestSchema.safeParse(input);
  return result.success ? [] : result.error.issues.map((issue) => issue.message);
};

describe("manifestSchema", () => {
  it("accepts a minimal manifest and fills in defaults", () => {
    const manifest = manifestSchema.parse(valid);
    expect(manifest.permissions).toEqual({});
    expect(manifest.variables).toEqual([]);
  });

  it.each(["Demo", "demo", "com.Example.demo", "com..demo", "../evil"])("rejects id %s", (id) => {
    expect(messages({ ...valid, id })).not.toEqual([]);
  });

  it("rejects unknown keys so typos do not pass silently", () => {
    expect(messages({ ...valid, permisions: {} })).not.toEqual([]);
  });

  it("rejects paths in main and icon", () => {
    expect(messages({ ...valid, main: "../main.js" })).not.toEqual([]);
    expect(messages({ ...valid, icon: "a/icon.svg" })).not.toEqual([]);
  });

  it("rejects duplicate and dangling setting references", () => {
    const setting = { key: "a", type: "toggle", label: "A" } as const;
    expect(messages({ ...valid, settings: [setting, setting] })).toContain('duplicate setting "a"');
    expect(
      messages({ ...valid, settings: [{ ...setting, visibleWhen: { key: "b", equals: true } }] }),
    ).toContain('unknown setting "b"');
    expect(
      messages({ ...valid, settings: [setting], permissions: { network: ["{settings.a}"] } }),
    ).toContain('the setting "a" has to be of the type text');
    expect(messages({ ...valid, permissions: { network: ["{settings.host}"] } })).toContain(
      'unknown setting "host"',
    );
  });

  it("only knows the programs that the app can read", () => {
    expect(readableApps).toEqual(apps);
    const engines = { xrpc: ">=1.1.0" };
    const ask = (accessibility: string[]) =>
      messages({ ...valid, engines, permissions: { accessibility } });
    expect(ask(["rekordbox"])).toEqual([]);
    expect(ask(["chrome"])).not.toEqual([]);
  });

  it("only knows the play histories that the app can read", () => {
    expect(historyApps).toEqual(withHistory);
    const ask = (history: string[], xrpc = ">=1.3.0") =>
      messages({ ...valid, engines: { xrpc }, permissions: { history } });
    expect(ask(["djay"])).toEqual([]);
    expect(ask(["chrome"])).not.toEqual([]);
    expect(ask(["djay"], ">=1.1.0")).toContain('the permission "history" needs at least >=1.3.0');
  });

  it("names the version that a permission needs", () => {
    const permissions = { images: ["example.com"] };
    const at = (xrpc: string) => messages({ ...valid, permissions, engines: { xrpc } });
    expect(at(">=0.9.0")).toContain('the permission "images" needs at least >=1.0.0');
    for (const range of [">=1.0.0", "^1.2.0", ">=1.10.0, <3.0.0"]) expect(at(range)).toEqual([]);
    for (const range of ["*", "1", "<2.0.0", ">=1.0.0 <2.0.0"]) expect(at(range)).not.toEqual([]);
  });

  it("limits buttons to two", () => {
    const button = { label: "A", url: "https://a.example" };
    expect(
      messages({ ...valid, presence: { type: "playing", buttons: [button, button, button] } }),
    ).not.toEqual([]);
  });
});

describe("hostPattern", () => {
  it.each(["example.com", "*.example.com", "api.open-meteo.com", "{settings.server}"])(
    "accepts %s",
    (host) => expect(hostPattern.test(host)).toBe(true),
  );
  it.each(["*", "*.com.", "https://example.com", "localhost", "127.0.0.1", "a b.com", "ex.com/x"])(
    "rejects %s",
    (host) => expect(hostPattern.test(host)).toBe(false),
  );
});
