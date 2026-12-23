# xrpc.niessen.dev

The website of xrpc: landing page, downloads, marketplace and docs. Static pages by Astro, React only for the parts that people can play with.

```sh
pnpm build:plugins                     # in the root, writes public/marketplace
pnpm --filter @xrpc/web dev            # http://localhost:4321
pnpm --filter @xrpc/web build          # writes dist, with the search index
pnpm --filter @xrpc/web test:e2e       # needs a build and Chromium
```

The search only works in a build, because Pagefind reads the finished pages.

| Folder                   | What is in it                                                                                         |
| ------------------------ | ----------------------------------------------------------------------------------------------------- |
| `src/content/docs`       | The docs in MDX. `order` and `group` in the head place a page in the menu.                            |
| `src/components/landing` | One file for each scene of the landing page                                                           |
| `src/islands`            | React components: the previews, playgrounds and the theme studio                                      |
| `src/scripts`            | Everything else that moves: headlines, scrolling, the WebGL field                                     |
| `public/examples`        | Pictures that the examples of the plugins use. Their addresses are part of the plugins, so keep them. |

Two scripts write files that are checked in: `scripts/fonts.py` cuts the fonts, `scripts/artwork.ts` draws the example pictures. Both explain themselves at the top.
