import mdx from "@astrojs/mdx";
import react from "@astrojs/react";
import sitemap from "@astrojs/sitemap";
import { defineConfig } from "astro/config";

/** Importing one helper from the schema package must not bring the validator along. */
const schemaWithoutValidator = {
  name: "schema-without-validator",
  transform: {
    filter: { id: /packages\/schema\/src\// },
    handler: () => ({ moduleSideEffects: false }),
  },
};

export default defineConfig({
  site: "https://xrpc.niessen.dev",
  trailingSlash: "always",
  integrations: [react(), mdx(), sitemap({ filter: (page) => !page.endsWith("/404/") })],
  markdown: {
    shikiConfig: {
      themes: { light: "github-light-high-contrast", dark: "vesper" },
      defaultColor: false,
      wrap: false,
    },
  },
  vite: { plugins: [schemaWithoutValidator] },
});
