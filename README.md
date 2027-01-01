<p align="center">
  <img src="assets/brand/icon.svg" width="96" height="96" alt="">
</p>

<h1 align="center">xrpc</h1>

<p align="center">
  Say it on your Discord profile. Write your own Rich Presence,<br>
  or let plugins fill it with the song you play, the code you write or the weather outside.
</p>

<p align="center">
  <a href="https://github.com/DavidNiessen/xrpc/releases/latest"><img src="https://img.shields.io/github/v/release/DavidNiessen/xrpc?label=release&color=ff4f2b" alt="Latest release"></a>
  <a href="https://github.com/DavidNiessen/xrpc/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/DavidNiessen/xrpc/ci.yml?branch=main&label=CI" alt="State of the pipeline"></a>
  <a href="LICENSE"><img src="https://img.shields.io/github/license/DavidNiessen/xrpc?color=blue" alt="MIT licence"></a>
</p>

<p align="center">
  <a href="https://xrpc.niessen.dev/download/"><strong>Download</strong></a> ·
  <a href="https://xrpc.niessen.dev/marketplace/">Marketplace</a> ·
  <a href="https://xrpc.niessen.dev/docs/">Docs</a> ·
  <a href="https://github.com/DavidNiessen/xrpc/discussions">Discussions</a>
</p>

<picture>
  <source media="(prefers-color-scheme: light)" srcset="assets/screenshots/now-light.webp">
  <img src="assets/screenshots/now-dark.webp" alt="The start page of xrpc: a Discord profile that listens to Apple Music, next to the list of presences and plugins in the order in which they are shown">
</picture>

## What it does

- **Write presences yourself.** Lines, pictures, buttons and timers, with live values such as `{time|HH:mm}` and a preview that shows what others see.
- **Let plugins do it.** 19 official ones, from Apple Music, Spotify, rekordbox and djay Pro to code editors, Steam, Jellyfin, Home Assistant and the weather. What becomes of their values is up to you: every line of every plugin can be rewritten.
- **Decide what comes first.** Put everything in an order, let presences take turns, or give each one its own hours and programs.
- **Bring your own.** Install a plugin from a file, a folder or a GitHub repository, and add marketplaces of others next to the official one.
- **Make it yours.** Colours, corners, type, density, motion, backdrop, and a style sheet of your own if that is not enough. Themes are files that can be shared.
- **Forget about it.** It starts with the system, stays in the tray and uses next to nothing there, because the window is gone when it is closed.

Plugins run in a sandbox. They reach only the hosts and the parts of the system that you have approved, and an update that wants more waits for you.

There are no accounts, no telemetry and no servers of ours. The [privacy page](https://xrpc.niessen.dev/docs/privacy/) lists every connection that xrpc makes.

<table>
  <tr>
    <td><img src="assets/screenshots/plugin.webp" alt="The looks of the Apple Music plugin: a field for every line, a live preview and the values the plugin reports"></td>
    <td><img src="assets/screenshots/marketplace.webp" alt="The marketplace inside of the app"></td>
  </tr>
  <tr>
    <td><img src="assets/screenshots/looks.webp" alt="The appearance page in a light violet look"></td>
    <td><img src="assets/screenshots/terminal.webp" alt="The same app in a black and green look with sharp corners"></td>
  </tr>
</table>

## Install

| System                              | Get it                                                                                  |
| ----------------------------------- | --------------------------------------------------------------------------------------- |
| Windows 10 and 11, x64 and ARM      | The setup from the [download page](https://xrpc.niessen.dev/download/)                  |
| macOS 11 and newer, Apple and Intel | The disk image from the [download page](https://xrpc.niessen.dev/download/)             |
| Linux, x64 and ARM                  | AppImage, `.deb` or `.rpm` from the [download page](https://xrpc.niessen.dev/download/) |

You also need the Discord desktop app, since the one in the browser does not accept presences. xrpc finds it by itself and updates itself when you agree.

The installers do not carry a paid certificate, so Windows and macOS ask once whether you trust them. The download page says where to click, and how to check that a file was built here:

```sh
gh attestation verify <file> --repo DavidNiessen/xrpc
```

## Write a plugin

A plugin is a manifest, an icon and one function that returns values:

```ts
import { definePlugin } from "@xrpc/sdk";

export default definePlugin({
  async update(ctx) {
    const song = await ctx.media.current();
    if (!song) return null;
    return { variables: { title: song.title, artist: song.artist } };
  },
});
```

The [guide](https://xrpc.niessen.dev/docs/plugins/) goes from an empty folder to a plugin that others can install. Everything in [`plugins/`](plugins) is written the same way.

## Build it

You need [Node.js](https://nodejs.org) 24, [pnpm](https://pnpm.io) 10, [Rust](https://rustup.rs) and the [libraries of Tauri](https://v2.tauri.app/start/prerequisites/) for your system.

```sh
git clone https://github.com/DavidNiessen/xrpc
cd xrpc
pnpm install
pnpm build:packages
pnpm dev
```

[CONTRIBUTING.md](CONTRIBUTING.md) explains how the parts fit together and how a plugin gets into the marketplace.

## Help, security, licence

Questions go to [Discussions](https://github.com/DavidNiessen/xrpc/discussions), see [SUPPORT.md](SUPPORT.md). Security problems are reported [in private](SECURITY.md).

xrpc is released under the [MIT licence](LICENSE). It is not affiliated with Discord, Apple, Spotify or any other company whose names appear here to say what works with what.
