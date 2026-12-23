/**
 * Starts a finished app next to a stand-in for Discord and waits until it has
 * said hello there and shown its window.
 *
 *   tsx scripts/smoke.ts <program>
 */
import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const APPLICATION = "1585309214061109382";
const LIMIT = 60_000;
const program = process.argv[2];
if (!program) throw new Error("Which program?");

const folder = await mkdtemp(join(tmpdir(), "xrpc-"));
const address =
  process.platform === "win32" ? "\\\\?\\pipe\\discord-ipc-0" : join(folder, "discord-ipc-0");

const waiting = new Set(["Discord was greeted", "the window is ready"]);
const { promise: done, resolve: finish, reject: fail } = Promise.withResolvers<void>();
const reached = (what: string) => {
  if (!waiting.delete(what)) return;
  console.log(`✓ ${what}`);
  if (!waiting.size) finish();
};

function frame(message: unknown): Buffer {
  const body = Buffer.from(JSON.stringify(message));
  const head = Buffer.alloc(8);
  head.writeUInt32LE(1, 0);
  head.writeUInt32LE(body.length, 4);
  return Buffer.concat([head, body]);
}

const discord = createServer((socket) => {
  socket.on("error", () => {});
  let received = Buffer.alloc(0);
  socket.on("data", (part) => {
    received = Buffer.concat([received, part]);
    while (received.length >= 8 && received.length >= 8 + received.readUInt32LE(4)) {
      const end = 8 + received.readUInt32LE(4);
      const message = JSON.parse(received.toString("utf8", 8, end));
      const hello = received.readUInt32LE(0) === 0;
      received = received.subarray(end);
      if (!hello) {
        socket.write(frame({ cmd: message.cmd, nonce: message.nonce, evt: null, data: {} }));
        continue;
      }
      if (message.client_id !== APPLICATION) fail(new Error("Wrong application ID"));
      const user = { id: "1", username: "ada", global_name: "Ada", avatar: null };
      socket.write(frame({ cmd: "DISPATCH", evt: "READY", data: { v: 1, user } }));
      reached("Discord was greeted");
    }
  });
});
await new Promise<void>((ready) => discord.listen(address, ready));

const app = spawn(resolve(program), [], {
  env: {
    ...process.env,
    ...(process.platform === "win32" ? {} : { XDG_RUNTIME_DIR: folder, TMPDIR: folder }),
  },
});
let output = "";
for (const stream of [app.stdout, app.stderr]) {
  stream.setEncoding("utf8").on("data", (text: string) => {
    output += text;
    if (output.includes("the window is ready")) reached("the window is ready");
  });
}
app.on("error", fail);
app.on("exit", (code) => fail(new Error(`The app stopped by itself with ${code}`)));
const timer = setTimeout(
  () => fail(new Error(`Still waiting after a minute: ${[...waiting].join(", ")}`)),
  LIMIT,
);

try {
  await done;
} catch (error) {
  console.error(output);
  console.error(error);
  process.exitCode = 1;
} finally {
  clearTimeout(timer);
  app.removeAllListeners("exit");
  app.kill();
  discord.close();
  await rm(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(
    () => {},
  );
}
process.exit();
