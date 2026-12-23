/**
 * Starts the app in a way that lets us run code in its window. Both ways are
 * part of the browser engines, so the app is exactly the one that users get.
 */
import { type ChildProcess, spawn } from "node:child_process";
import { until } from "./until";

export interface RunningApp {
  /** What the app wrote so far, if it writes to us. */
  output(): string;
  /** Runs the body of an async function in the window. */
  run?: (body: string) => Promise<unknown>;
  /** Set once the app has ended. */
  exit(): string | undefined;
  kill(): Promise<void>;
}

function start(program: string, args: string[], env: NodeJS.ProcessEnv) {
  const child: ChildProcess = spawn(program, args, { env, stdio: ["ignore", "pipe", "pipe"] });
  let output = "";
  let exit: string | undefined;
  for (const stream of [child.stdout, child.stderr]) {
    stream?.setEncoding("utf8").on("data", (text: string) => {
      output += text;
    });
  }
  child.on("error", (error) => {
    exit = String(error);
  });
  child.on("exit", (code, signal) => {
    exit = String(signal ?? code);
  });
  return {
    output: () => output,
    exit: () => exit,
    async kill() {
      child.kill();
    },
  };
}

/** Without a way into the window, as on macOS. */
export function startPlain(program: string, args: string[], env: NodeJS.ProcessEnv): RunningApp {
  return start(program, args, env);
}

/**
 * WebView2 on Windows speaks the protocol of the developer tools of Chrome. For
 * an administrator, the port has to be in the registry, see `build.yml`.
 */
export async function startWebView2(
  program: string,
  args: string[],
  env: NodeJS.ProcessEnv,
): Promise<RunningApp> {
  const port = 9333;
  const app = start(program, args, {
    ...env,
    WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port}`,
  });
  const address = await until("the window can be reached", async () => {
    if (app.exit() !== undefined) throw new Error(`The app stopped by itself with ${app.exit()}`);
    const answer = await fetch(`http://127.0.0.1:${port}/json/list`).catch(() => undefined);
    const targets = (await answer?.json()) as { type: string; webSocketDebuggerUrl: string }[];
    return targets?.find(({ type }) => type === "page")?.webSocketDebuggerUrl;
  });
  const socket = new WebSocket(address);
  await new Promise((resolve, reject) => {
    socket.addEventListener("open", resolve);
    socket.addEventListener("error", reject);
  });
  interface Answer {
    result?: unknown;
    error?: unknown;
  }
  const waiting = new Map<number, (answer: Answer) => void>();
  socket.addEventListener("message", ({ data }) => {
    const answer = JSON.parse(String(data));
    waiting.get(answer.id)?.(answer);
    waiting.delete(answer.id);
  });
  socket.addEventListener("close", () => {
    for (const settle of waiting.values()) settle({ error: "The window is gone" });
    waiting.clear();
  });
  let last = 0;
  return {
    ...app,
    async run(body) {
      const id = ++last;
      const expression = `(async () => { ${body} })()`;
      const params = { expression, awaitPromise: true, returnByValue: true };
      const answer = await new Promise<Answer>((resolve) => {
        waiting.set(id, resolve);
        socket.send(JSON.stringify({ id, method: "Runtime.evaluate", params }));
      });
      const { result, exceptionDetails } = (answer.result ?? {}) as {
        result?: { value?: unknown };
        exceptionDetails?: { exception?: { description?: string; value?: unknown } };
      };
      if (answer.error || exceptionDetails) {
        const { description, value } = exceptionDetails?.exception ?? {};
        throw new Error(description ?? JSON.stringify(value ?? answer.error));
      }
      return result?.value;
    },
  };
}

/** WebKitGTK on Linux has a driver of its own, which also starts the app. */
export async function startWebKit(
  program: string,
  args: string[],
  env: NodeJS.ProcessEnv,
): Promise<RunningApp> {
  const port = 9334;
  const driver = start("WebKitWebDriver", [`--port=${port}`], {
    ...env,
    TAURI_WEBVIEW_AUTOMATION: "true",
  });
  const ask = async (method: string, path: string, body?: unknown) => {
    const answer = await fetch(`http://127.0.0.1:${port}${path}`, {
      method,
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const { value } = (await answer.json()) as { value: { error?: string; message?: string } };
    if (!answer.ok) throw new Error(`${value.error}: ${value.message}`);
    return value;
  };
  await until("the driver runs", async () => {
    if (driver.exit() !== undefined) throw new Error(`The driver stopped: ${driver.exit()}`);
    return ask("GET", "/status").catch(() => undefined);
  });
  const { sessionId } = (await ask("POST", "/session", {
    capabilities: {
      alwaysMatch: { "webkitgtk:browserOptions": { binary: program, args } },
    },
  })) as { sessionId?: string };
  return {
    ...driver,
    async run(body) {
      const script = `const done = arguments[arguments.length - 1];
        (async () => { ${body} })().then(
          (value) => done({ value }),
          (error) => done({ error: String(error?.stack ?? error) }),
        );`;
      const answer = (await ask("POST", `/session/${sessionId}/execute/async`, {
        script,
        args: [],
      })) as { value?: unknown; error?: string };
      if (answer.error !== undefined) throw new Error(answer.error);
      return answer.value;
    },
    async kill() {
      await ask("DELETE", `/session/${sessionId}`).catch(() => {});
      await driver.kill();
    },
  };
}
