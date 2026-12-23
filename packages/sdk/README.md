# @xrpc/sdk

Types, a test host and a command line tool for [xrpc](https://xrpc.niessen.dev) plugins.

```sh
npx --package https://github.com/DavidNiessen/xrpc/releases/latest/download/xrpc-plugin-sdk.tgz \
  xrpc-plugin init my-plugin --id com.example.my-plugin
```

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

| Import              | Content                                                          |
| ------------------- | ---------------------------------------------------------------- |
| `@xrpc/sdk`         | `definePlugin`, `playbackTimes` and all types                    |
| `@xrpc/sdk/music`   | `findTrack`, which looks up covers and links                     |
| `@xrpc/sdk/testing` | `createTestHost`, which runs a plugin under the rules of the app |

The full guide is at https://xrpc.niessen.dev/docs/plugins/.
