import { defineConfig } from "tsup";

export default defineConfig({
  entry: {
    index: "src/index.ts",
    music: "src/music.ts",
    testing: "src/testing.ts",
    cli: "src/cli/index.ts",
  },
  format: "esm",
  target: "node22",
  clean: true,
  dts: { entry: { index: "src/index.ts", music: "src/music.ts", testing: "src/testing.ts" } },
  // The schema package is private, so it becomes part of the bundle.
  // esbuild finds its own binary at runtime and has to stay a dependency.
  noExternal: [/^(?!esbuild$)/],
});
