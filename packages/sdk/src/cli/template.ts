import type { PluginManifestInput } from "@xrpc/schema";

const SDK_URL = "https://github.com/DavidNiessen/xrpc/releases/latest/download/xrpc-plugin-sdk.tgz";

/** Files of a new plugin. */
export function starterFiles(id: string, name: string): Record<string, string> {
  const json = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;
  const manifest: PluginManifestInput & { $schema: string } = {
    $schema: "https://xrpc.niessen.dev/schema/plugin.v1.json",
    manifestVersion: 1,
    id,
    name,
    version: "0.1.0",
    description: "Shows how long your computer has been running.",
    author: { name: "Your name" },
    license: "MIT",
    main: "main.js",
    icon: "icon.svg",
    accent: "#ff4f2b",
    engines: { xrpc: ">=0.1.0" },
    categories: ["other"],
    interval: 15,
    permissions: { system: true },
    variables: [
      { key: "uptime", label: "Uptime", description: "In milliseconds", example: "5400000" },
      { key: "greeting", label: "Greeting", example: "Hello" },
    ],
    settings: [{ key: "greeting", type: "text", label: "Greeting", default: "Hello" }],
    presence: { type: "playing", details: "{greeting}", state: "Up for {uptime|duration}" },
  };
  return {
    "plugin.json": json(manifest),
    "package.json": json({
      name: id.split(".").pop(),
      version: "0.1.0",
      private: true,
      type: "module",
      scripts: {
        dev: "xrpc-plugin dev",
        build: "xrpc-plugin build",
        pack: "xrpc-plugin pack",
        test: "vitest run",
      },
      devDependencies: { "@xrpc/sdk": SDK_URL, typescript: "^6.0.0", vitest: "^5.0.0" },
    }),
    "tsconfig.json": json({
      compilerOptions: {
        target: "ES2023",
        lib: ["ES2023"],
        module: "ESNext",
        moduleResolution: "bundler",
        strict: true,
        noEmit: true,
        resolveJsonModule: true,
        skipLibCheck: true,
      },
      include: ["src", "test"],
    }),
    ".gitignore": "node_modules/\ndist/\n*.xrpcplugin\n",
    "icon.svg": `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="16" fill="#ff4f2b"/><path d="M32 16v16l10 8" fill="none" stroke="#fff" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"/></svg>\n`,
    "README.md": `# ${name}\n\nShows how long your computer has been running.\n`,
    "src/index.ts": `import { definePlugin } from "@xrpc/sdk";

interface Settings {
  greeting: string;
}

export default definePlugin<Settings>({
  async update(ctx) {
    const { uptimeSeconds } = await ctx.system.info();
    return {
      variables: { uptime: uptimeSeconds * 1000, greeting: ctx.settings.greeting },
    };
  },
});
`,
    "test/index.test.ts": `import { createTestHost } from "@xrpc/sdk/testing";
import { expect, it } from "vitest";
import manifest from "../plugin.json";
import plugin from "../src/index";

it("shows the uptime", async () => {
  const host = createTestHost(plugin, manifest, { system: { uptimeSeconds: 90 } });
  expect(await host.render()).toMatchObject({ details: "Hello", state: "Up for 1:30" });
});
`,
  };
}
