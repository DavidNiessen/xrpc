/** Stands in for the desktop app of Discord. */
import { createServer } from "node:net";

interface Activity {
  details?: string;
  state?: string;
  buttons?: { label: string; url: string }[];
}

function frame(message: unknown): Buffer {
  const body = Buffer.from(JSON.stringify(message));
  const head = Buffer.alloc(8);
  head.writeUInt32LE(1, 0);
  head.writeUInt32LE(body.length, 4);
  return Buffer.concat([head, body]);
}

export class Discord {
  /** Application ID of the one that said hello, as long as it is there. */
  client: string | undefined;
  activity: Activity | null = null;
  readonly #server = createServer((socket) => {
    socket.on("error", () => {});
    socket.on("close", () => {
      this.client = undefined;
      this.activity = null;
    });
    let received = Buffer.alloc(0);
    socket.on("data", (part) => {
      received = Buffer.concat([received, part]);
      while (received.length >= 8 && received.length >= 8 + received.readUInt32LE(4)) {
        const end = 8 + received.readUInt32LE(4);
        const message = JSON.parse(received.toString("utf8", 8, end));
        const hello = received.readUInt32LE(0) === 0;
        received = received.subarray(end);
        if (hello) {
          this.client = message.client_id;
          const user = { id: "1", username: "ada", global_name: "Ada", avatar: null };
          socket.write(frame({ cmd: "DISPATCH", evt: "READY", data: { v: 1, user } }));
          continue;
        }
        if (message.cmd === "SET_ACTIVITY") this.activity = message.args.activity ?? null;
        socket.write(frame({ cmd: message.cmd, nonce: message.nonce, evt: null, data: {} }));
      }
    });
  });

  async listen(address: string) {
    await new Promise<void>((resolve, reject) => {
      this.#server.on("error", reject).listen(address, resolve);
    });
  }

  close() {
    this.#server.close();
  }
}
