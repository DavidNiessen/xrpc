# Contributing

Thank you for being here. Bug reports, plugins, translations of an idea into code, better words in the docs: all of it helps.

- **Bugs and larger changes** start with an [issue](https://github.com/DavidNiessen/xrpc/issues/new/choose), so that nobody works for nothing. Small fixes can go straight to a pull request.
- **Security problems** do not belong in an issue. See [SECURITY.md](SECURITY.md).
- Everyone follows the [code of conduct](CODE_OF_CONDUCT.md).

## Set up

You need Node.js 24, pnpm 10 (`corepack enable` brings it), stable Rust and the [libraries of Tauri](https://v2.tauri.app/start/prerequisites/). On Debian and Ubuntu, `.github/actions/linux-libraries.sh` installs the latter.

```sh
pnpm install
pnpm build:packages   # the shared packages, once and after changing one of them
```

Then start what you want to work on:

| Command        | What it starts                                                                                                                                                                     |
| -------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm dev`     | The real app                                                                                                                                                                       |
| `pnpm dev:ui`  | Only the interface, at http://localhost:5183 with made-up data. Quick, and needs no Rust. `?demo=empty\|first\|offline\|update` and `?os=windows\|macos\|linux` show other states. |
| `pnpm dev:web` | The website at http://localhost:4321. Run `pnpm build:plugins` once before.                                                                                                        |

## How it fits together

| Folder                   | What is in it                                                                                                     |
| ------------------------ | ----------------------------------------------------------------------------------------------------------------- |
| `crates/xrpc-core`       | The connection to Discord, templates, rules, and which presence is shown. Knows nothing about plugins or windows. |
| `crates/xrpc-plugins`    | Packages, permissions and the sandbox in which plugins run. Reads what is playing or in front on each system.     |
| `crates/xrpc-app`        | Puts both together: settings, sources, installing, updating, backups                                              |
| `apps/desktop/src-tauri` | The Tauri shell: window, tray, links, files, updates, and the commands that the interface calls                   |
| `apps/desktop/src`       | The interface, in React. `src/bindings` is generated from Rust by `cargo test`.                                   |
| `apps/web`               | [xrpc.niessen.dev](https://xrpc.niessen.dev), in Astro                                                            |
| `packages/schema`        | The formats of manifests, presences and marketplaces, and templates in TypeScript                                 |
| `packages/sdk`           | What plugin authors use: types, a test host and the command line tool                                             |
| `packages/preview`       | How Discord draws a presence, for the app and the website                                                         |
| `packages/tokens`        | Colours and themes, for the app and the website                                                                   |
| `plugins`                | The official marketplace                                                                                          |

[docs/PLAN.md](docs/PLAN.md) has the reasons behind the larger decisions.

Templates and themes exist in Rust and TypeScript, because the preview must not differ from what Discord gets. `packages/schema/testdata` holds cases that both sides have to pass, so a change to a template filter begins there.

## Before you push

These are the checks of the pipeline. All of them have to pass.

```sh
pnpm check                                   # Biome and TypeScript
pnpm test                                    # packages, plugins and interface
pnpm build:plugins                           # builds and checks every plugin
cargo fmt --all
cargo clippy --workspace --all-targets -- -D warnings
cargo test --workspace
```

`pnpm fix` formats and repairs what can be repaired. If you changed something that can be seen, run the browser tests as well, which include the ones for accessibility:

```sh
pnpm --filter @xrpc/desktop build:demo && pnpm --filter @xrpc/desktop test:e2e
pnpm build:web && pnpm --filter @xrpc/web test:e2e
```

The pipeline also starts the finished app on every system and, on Windows and Linux, runs each of its commands once. `scripts/finished-app/check.ts` does that. A new command needs a line there.

## Submit a plugin

1. Create it as the [guide](https://xrpc.niessen.dev/docs/plugins/) describes and try it in the app.
2. Copy it to `plugins/your-plugin`. A neighbour such as [`plugins/countdown`](plugins/countdown) shows which files belong there.
3. Keep an id of your own, such as `io.github.yourname.sourdough`. Ids with `dev.xrpc.` are for the plugins of this project.
4. Run `pnpm install`, `pnpm build:plugins`, `pnpm check` and `pnpm test`.
5. Open a pull request with the title `feat(plugins): add <name>`.

[What we look at](https://xrpc.niessen.dev/docs/official/#what-we-look-at) says what the review is about. The short version: it is useful, asks for as little as possible, says what it does with data, and has tests.

To change a plugin that is already there, raise its `version`. The pipeline tells you if you forget, because otherwise nobody would get the change.

Plugins do not have to live here. Your own repository can be installed from directly, and it can even be a [marketplace](https://xrpc.niessen.dev/docs/marketplaces/).

## Style

- Biome and rustfmt decide about formatting.
- Comments say why, not what.
- Text in the app is short and says what happens. No jargon, no exclamation marks, British spelling.
- Motion has a purpose and respects the motion setting. Everything works at 340 pixels, with the keyboard, and in every look.
- A new dependency needs a reason that is larger than the dependency.

## Pull requests

Commits follow [Conventional Commits](https://www.conventionalcommits.org). Pull requests are squashed, so what counts is **the title**: it becomes the commit and the line in the changelog. `feat:` and `fix:` are what users read about. Mark a change that breaks something with `!`, as in `feat(sdk)!: rename the cache`.

Keep a pull request to one thing, fill in the form, and add a screenshot if something looks different.

## Releases

[release-please](https://github.com/googleapis/release-please) keeps a pull request open that collects what was merged. Because a workflow opens it, GitHub waits with the checks until a maintainer presses **Approve workflows to run** on that pull request. Once it is merged, the pipeline builds the installers for every system, signs the files of the updater and publishes everything together. The website and the marketplace go out with every merge to `main`, so a plugin does not have to wait for a release.

## Licence

What you contribute is released under the [MIT licence](LICENSE), like the rest.
