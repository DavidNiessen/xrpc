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
      theme: "vesper",
      transformers: [
        {
          name: "title",
          pre(node) {
            const title = /title="([^"]+)"/.exec(this.options.meta?.__raw ?? "")?.[1];
            if (title) node.properties["data-title"] = title;
          },
        },
      ],
    },
  },
  vite: { plugins: [schemaWithoutValidator] },
});
