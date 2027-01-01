# xrpc product plan

xrpc is an open source Discord rich presence app. You decide what your profile
says: write a presence by hand, let a plugin fill it with live data, or combine
both with rules. Everything visible, in the app and on the profile, can be
changed by the user.

This document is the source of truth for scope and for the contracts that the
app, the plugins and the website share. Change it in the same pull request as
the code that departs from it.

## 1. Principles

1. **Plugins supply data, users own the presentation.** A plugin publishes named
   variables and a default template. Every line, image, button and timer of that
   template can be rewritten by the user without touching plugin code.
2. **Nothing runs unasked.** Third-party code runs in a sandbox with no ambient
   access. Each capability is declared in the manifest, shown before install,
   enforced by the host and revocable afterwards.
3. **Quiet by default.** No account, no telemetry, no server of ours. The app
   talks to Discord on the local machine, to the marketplaces the user added and
   to the hosts that installed plugins declared.
4. **Motion explains.** Animation shows where something came from or what
   changed. It respects the system's reduced-motion setting and has its own
   control in the app.
5. **One codebase, every width.** Each screen works from 340 px to ultrawide, by
   touch, mouse and keyboard.

## 2. Scope of 1.0

### App

| Area        | Contents                                                                                                     |
| ----------- | ------------------------------------------------------------------------------------------------------------ |
| Now         | Live preview of the profile card, active source, connection state, pause, source queue                       |
| Presences   | Handwritten presences with every field Discord supports, templates, conditions, duplicate, import and export |
| Plugins     | Installed plugins, generated settings form, template editor, permissions, logs, updates                      |
| Marketplace | Official and user-added marketplaces, search, categories, detail page, permission review                     |
| Appearance  | Mode, accent, presets, density, radius, type scale, motion, backdrop, custom CSS, theme import and export    |
| Settings    | Autostart, start minimised, close to tray, updates, Discord application ID, backup, diagnostics              |
| Shell       | Tray menu, themed title bar per OS, single instance, `xrpc://` links, onboarding, command palette            |

### Not in 1.0

Mobile builds (layout and core are ready, but neither iOS nor Android lets a
third party reach the Discord client in the same way), translations, OAuth
helper for plugins, activity invites. They are on the public roadmap.

## 3. Architecture

```
apps/desktop            React UI
apps/desktop/src-tauri  Tauri shell: windows, tray, commands, settings, updater
apps/web                Astro site: landing, downloads, docs, marketplace
crates/xrpc-core        Presence model, templates, Discord IPC, arbitration engine
crates/xrpc-plugins     Manifest, packages, sandbox, host APIs, marketplaces
packages/schema         Zod schemas and types, emits the public JSON Schemas
packages/sdk            Plugin SDK: types, definePlugin, test host, CLI
packages/tokens         Design tokens shared by app and site
plugins/*               Official plugins, one folder each
```

The two crates do not depend on Tauri, so they are tested without a window and
can back a command line client later.

### Presence pipeline

```
source (handwritten or plugin)
  -> variables + template
  -> render            {placeholders}, [[optional parts]], filters
  -> normalise         Discord's length, count and URL limits
  -> arbitrate         enabled, conditions met, highest priority wins
  -> throttle          coalesce to 5 updates per 20 seconds
  -> Discord IPC       SET_ACTIVITY over named pipe or unix socket
```

Sources are ordered by the user. In `priority` mode the first active source is
shown. In `rotate` mode active sources take turns at a chosen interval. Discord
being closed is a normal state: the client reconnects with backoff and sends the
latest presence once it is back.

## 4. Contracts

### 4.1 Template language

| Syntax                 | Meaning                                        |
| ---------------------- | ---------------------------------------------- |
| `{title}`              | Value of a variable, empty if missing          |
| `{title\|upper}`       | Filter. Filters chain from left to right       |
| `{title\|truncate:32}` | Filter with an argument                        |
| `[[ by {artist}]]`     | Kept only if every variable inside has a value |
| `\{` `\[` `\\`         | Literal character                              |

Filters: `upper`, `lower`, `capitalize`, `trim`, `truncate:n`, `default:text`,
`replace:from:to`, `round:n`, `duration` (milliseconds to `m:ss`), `bytes`,
`number`, `urlencode`.

Unknown filters are errors in the editor and pass the value through at runtime.
Built-in variables, available to every source: `time`, `date`, `weekday`,
`hostname`, `os`, `username` (Discord name), `app.version`.

### 4.2 Presence template

Every string is a template.

```jsonc
{
  "type": "listening", // playing | listening | watching | competing
  "name": "Apple Music", // overrides the application name
  "statusDisplay": "details", // name | state | details
  "details": "{title}",
  "detailsUrl": "{url}",
  "state": "{artist}",
  "stateUrl": "",
  "largeImage": "{artwork}", // https URL or asset key
  "largeText": "{album}",
  "largeUrl": "",
  "smallImage": "",
  "smallText": "",
  "smallUrl": "",
  "buttons": [{ "label": "Listen", "url": "{url}" }],
  "timestamps": { "mode": "custom", "start": "{startedAt}", "end": "{endsAt}" },
  "party": { "size": "{size}", "max": "{max}" }
}
```

A presence that ends up without buttons gets one, "Get xrpc", which leads to
https://xrpc.niessen.dev. Buttons from the user or a plugin replace it. A user
who sets the buttons to an empty list gets none, and a setting turns the default
off everywhere.

Timestamp modes: `none`, `session` (since the source became active), `clock`
(since local midnight, so the counter shows the time of day), `custom` (Unix
milliseconds from templates).

### 4.3 Plugin package

A `.xrpcplugin` file is a zip with this content at its root. Limits: 5 MB
packed, 20 MB unpacked, 200 files, no links, no paths that leave the root.

```
plugin.json     manifest
main.js         one ES module, no imports
icon.svg        or icon.png
README.md       shown in the marketplace
```

### 4.4 Manifest

```jsonc
{
  "$schema": "https://xrpc.niessen.dev/schema/plugin.v1.json",
  "manifestVersion": 1,
  "id": "dev.xrpc.apple-music", // reverse domain, lowercase, permanent
  "name": "Apple Music",
  "version": "1.0.0", // semver
  "description": "Shows the song you are playing.",
  "author": { "name": "xrpc", "url": "https://github.com/DavidNiessen/xrpc" },
  "license": "MIT",
  "homepage": "",
  "repository": "",
  "main": "main.js",
  "icon": "icon.svg",
  "accent": "#fa2d48",
  "engines": { "xrpc": ">=1.0.0" },
  "platforms": ["windows", "macos", "linux"],
  "categories": ["music"],
  "keywords": ["itunes"],
  "interval": 5, // seconds between updates, 1 to 3600
  "permissions": {
    "network": ["itunes.apple.com", "api.deezer.com"],
    "images": ["*.mzstatic.com", "*.dzcdn.net"], // pictures from other hosts are left out
    "media": true
  },
  "variables": [{ "key": "title", "label": "Song title", "example": "Nights" }],
  "settings": [
    { "key": "showPaused", "type": "toggle", "label": "Show paused songs", "default": false }
  ],
  "actions": [{ "key": "skip", "label": "Skip" }], // optional buttons in the app
  "presence": { "type": "listening", "details": "{title}" }
}
```

Categories: `music`, `video`, `games`, `development`, `productivity`, `system`,
`social`, `smart-home`, `fun`, `other`.

Setting types: `toggle`, `text`, `secret`, `number`, `slider`, `select`,
`multiselect`, `color`, `list`, `date`. Common keys: `key`, `label`,
`description`, `default`, `group`, `required`, `visibleWhen: { key, equals }`.
Secrets go to the operating system's keychain and never into exports or logs.

### 4.5 Permissions and sandbox

Each plugin runs in its own QuickJS engine inside the Rust process, away from
the webview. It has no file system, process, module loader or network of its
own. Everything arrives through the `ctx` argument.

| Permission                | Grants                                                                                                                                                               |
| ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `network: string[]`       | HTTPS to the listed hosts. `*.example.com` matches subdomains. `{settings.server}` allows the host the user typed into that setting, including a local one over HTTP |
| `media`                   | Title, artist, position and player of the current media session                                                                                                      |
| `processes: string[]`     | Whether the listed executables are running. `"*"` lists all names                                                                                                    |
| `activeWindow`            | Title and application of the focused window                                                                                                                          |
| `system`                  | CPU, memory, battery, uptime, OS                                                                                                                                     |
| `accessibility: string[]` | Texts and controls in the window of a program from a closed list in the app, read through UI Automation or AXUIElement. Read only                                    |
| `history: string[]`       | Tracks that a program from a closed list in the app has played in the last twelve hours, from its library on the disk. Read only                                     |

Rules enforced by the host:

- Requests to loopback, link-local and private addresses are refused unless the
  host came from a user-entered setting. The check runs on the resolved address,
  and again on every redirect.
- A play history is read from the library of the program while that runs, at most
  every two seconds. The library is opened for reading only and closed again
  after each look. Plugins get the last twelve hours without paths of files.
- A window is read on a thread of its own, with a deadline. The whole window at
  most every 10 seconds and with breaks, known elements at most five times a
  second. Lists, nested windows and password fields are left out.
- Memory 64 MB, 2 seconds of uninterrupted script time, 30 seconds per update,
  2 MB per response, 60 requests per minute, 1 MB of storage.
- Five failures in a row stop the plugin and tell the user why.
- An update that asks for more than the user approved waits for approval.

### 4.6 Plugin API

```ts
export default definePlugin<Settings>({
  activate?(ctx): void | Promise<void>,
  update(ctx): Update | Idle | null,          // may be async, null means inactive
  action?(ctx, key): void | Promise<void>,    // a button from the manifest
  deactivate?(ctx): void | Promise<void>,
});

interface Update {
  variables: Record<string, string | number | boolean | null>;
  presence?: Partial<PresenceTemplate>;  // changes the default template only
  nextUpdate?: number;                   // milliseconds, once
}
```

`Idle` is `{ nextUpdate }` without variables. Requests that get no answer throw a
`TemporaryError`. Those are shown to the user but do not count towards the five
failures.

`ctx` holds `settings`, `http.fetch`, `storage`, `media`, `processes`,
`window`, `system`, `log`, `app` and `sleep(ms)`. A user's own template wins over `presence`.

### 4.7 Marketplace index

A marketplace is a JSON file on any HTTPS host. In a GitHub repository it is
`xrpc.marketplace.json` at the root.

```jsonc
{
  "$schema": "https://xrpc.niessen.dev/schema/marketplace.v1.json",
  "schemaVersion": 1,
  "id": "dev.xrpc.official",
  "name": "xrpc official",
  "description": "Reviewed plugins from the xrpc repository.",
  "homepage": "https://xrpc.niessen.dev/marketplace",
  "plugins": [
    {
      "manifest": {
        /* the full manifest of the newest version */
      },
      "download": "packages/dev.xrpc.apple-music-1.0.0.xrpcplugin",
      "sha256": "…",
      "size": 5120,
      "icon": "icons/dev.xrpc.apple-music.svg",
      "readme": "readmes/dev.xrpc.apple-music.md",
      "updatedAt": "2026-12-23T00:00:00Z"
    }
  ]
}
```

Relative URLs resolve against the index. The download must match `sha256` and
its manifest must match the listed id, version and permissions.

Sources a user can add:

- **Official**: built from `plugins/` and published with the website. Always
  present, can be hidden.
- **Marketplace by GitHub**: `owner/repo` or `owner/repo@ref`.
- **Marketplace by URL**: any HTTPS address of an index.
- **Plugin by GitHub**: newest release asset ending in `.xrpcplugin`, otherwise
  a built plugin at the repository root.
- **Plugin by file**: `.xrpcplugin` picked or dropped on the window.
- **Development folder**: loaded in place and reloaded on change.

## 5. Official plugins at launch

| Plugin         | Data source                                              | Permissions             |
| -------------- | -------------------------------------------------------- | ----------------------- |
| Apple Music    | Media session, artwork from the iTunes Search API        | media, network          |
| Spotify        | Media session, artwork lookup                            | media, network          |
| Now Playing    | Any media session, with allow and block lists            | media, network          |
| Last.fm        | Last.fm API, works for scrobbles from any device         | network                 |
| Jellyfin       | The user's server                                        | network (own server)    |
| Plex           | The user's server                                        | network (own server)    |
| VLC            | VLC's local web interface                                | network (own server)    |
| Code Editor    | Focused window: VS Code, Cursor, Zed, JetBrains and more | activeWindow, processes |
| Steam          | Steam Web API, including Steam Deck play                 | network                 |
| Lichess        | Current game                                             | network                 |
| GitHub         | Latest public activity                                   | network                 |
| System Monitor | CPU, memory, battery                                     | system                  |
| Pomodoro       | Focus and break cycles                                   | none                    |
| Countdown      | Days and hours to a date                                 | none                    |
| Weather        | Open-Meteo                                               | network                 |
| Home Assistant | Any entity on the user's server                          | network (own server)    |
| Status Rotator | The user's own lines in turn                             | none                    |
| rekordbox      | Its window, covers from Apple and Deezer                 | accessibility, network  |
| djay Pro       | Its play history, covers from Apple and Deezer           | history, network        |

Each has a manifest, an icon, a README and tests against the SDK's test host.
Official plugins use the public API only. If one needs something the API lacks,
the API is extended for everyone.

## 6. Design language

- **Idea**: presence as a signal. The mark is a heavy x with a dot cut into its
  lower right corner, where Discord puts the status on an avatar. On air the dot
  is filled, paused it is a ring. It is always flat, without a glow. The source is
  `assets/brand/mark.svg`; `pnpm icons` draws every icon from the brand files.
- **Colour**: ink `#0c0b0a`, bone `#f3efe8`, pulse `#ff4f2b`, live `#5fe3a1`.
  Discord's blurple is only used inside the profile preview.
- **Type**: Anybody (variable width and weight) for display, where width itself
  is animated. Geist for interface text, Geist Mono for values and templates.
- **Shape**: large radii on surfaces, hairlines rather than shadows.
- **Motion**: springs for anything the user touches, 180 to 420 ms. Shared
  elements move between list and detail. The preview card morphs when its
  content changes.

Tokens live in `packages/tokens` as CSS custom properties. The app derives its
whole palette from mode, accent and contrast, so a theme is a small JSON object.

## 7. Website

Astro, static, on GitHub Pages at https://xrpc.niessen.dev. Landing page with WebGL and
scroll-driven scenes, downloads that detect the system and read the latest
release, documentation, and a marketplace built from the same index as the app.
All content is readable without JavaScript and with reduced motion.

## 8. Quality and release

- Rust: `fmt`, `clippy -D warnings`, unit and integration tests against a fake
  Discord socket and a local HTTP server.
- TypeScript: strict, Biome, Vitest, Playwright for the app and the site at
  phone, tablet and desktop widths.
- CI on Windows, macOS and Linux for every pull request. Plugin pull requests
  are also validated, packed and checked for permission changes.
- release-please keeps the changelog and version. Merging its pull request
  builds installers for all three systems, signs the updater files and publishes
  the release. The site redeploys afterwards.
- Installers are not signed with a Windows or Apple certificate yet. The
  downloads page says so and explains the warning the system will show.
