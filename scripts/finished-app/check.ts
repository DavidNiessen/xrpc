/**
 * Starts a finished app next to a stand-in for Discord and tries everything it
 * can do once. On macOS, nothing reaches into the window, so there it is enough
 * that the app says hello to Discord and shows its window.
 *
 *   tsx scripts/finished-app/check.ts <program>
 */
import { existsSync } from "node:fs";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { Discord } from "./discord";
import { drive, testPlugin } from "./drive";
import { type RunningApp, startPlain, startWebKit, startWebView2 } from "./remote";
import { until } from "./until";

const APPLICATION = "1586376760797298720";
const IDENTIFIER = "dev.niessen.xrpc";
const { platform, env, argv } = process;
if (!argv[2]) throw new Error("Which program?");
const program = resolve(argv[2]);

const folder = await mkdtemp(join(tmpdir(), "xrpc-"));
const own = (name: string) => join(folder, name);
/** Only Linux lets us choose where the app keeps its files. */
const kept = {
  win32: [join(env.APPDATA ?? "", IDENTIFIER), join(env.LOCALAPPDATA ?? "", IDENTIFIER, "logs")],
  darwin: [
    join(homedir(), "Library/Application Support", IDENTIFIER),
    join(homedir(), "Library/Logs", IDENTIFIER),
  ],
}[platform as string] ?? [own("data"), join(own("data"), IDENTIFIER, "logs")];
const [data = "", logs = ""] = kept;
if (existsSync(data) && !env.CI) {
  throw new Error(`xrpc is in use here. This would change what is in ${data}`);
}

async function log(): Promise<string> {
  const files = await readdir(logs).catch(() => []);
  const texts = await Promise.all(files.map((file) => readFile(join(logs, file), "utf8")));
  return texts.join("\n");
}

const plugin = own("check.xrpcplugin");
await writeFile(plugin, testPlugin());
const discord = new Discord();
await discord.listen(platform === "win32" ? "\\\\?\\pipe\\discord-ipc-0" : own("discord-ipc-0"));

const surroundings = {
  ...env,
  ...(platform === "win32" ? {} : { XDG_RUNTIME_DIR: folder, TMPDIR: folder }),
  ...(platform === "linux" ? { XDG_DATA_HOME: own("data"), XDG_CONFIG_HOME: own("config") } : {}),
};
const start = { win32: startWebView2, linux: startWebKit }[platform as string] ?? startPlain;

let app: RunningApp | undefined;
try {
  app = await start(program, [plugin], surroundings);
  const written = async () => {
    if (app?.exit() !== undefined) throw new Error(`The app stopped by itself with ${app.exit()}`);
    return `${app?.output()}\n${await log()}`;
  };
  await until("the window is ready", async () => (await written()).includes("the window is ready"));
  await until("Discord was greeted", () => discord.client);
  if (discord.client !== APPLICATION) throw new Error("Wrong application ID");
  if (app.run) await drive(app.run, discord);
  if ((await log()).includes("panicked")) throw new Error("Something panicked");
} catch (error) {
  console.error(app?.output());
  console.error(await log());
  console.error(error);
  process.exitCode = 1;
} finally {
  await app?.kill();
  discord.close();
  await rm(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(
    () => {},
  );
}
process.exit();
