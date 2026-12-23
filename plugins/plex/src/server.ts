import type { HttpOptions, PluginContext } from "@xrpc/sdk";

/** Something the user has to fix, unlike an outage that passes on its own. */
export class SetupError extends Error {}

/** Accepts what people copy from the browser, such as `nas:32400/web/index.html#!/`. */
export function baseUrl(input: string): string {
  const text = input.trim().replace(/[?#].*$/, "");
  const full = /^https?:\/\//i.test(text) ? text : `http://${text}`;
  return full.replace(/\/web(\/.*)?$/i, "").replace(/\/+$/, "");
}

/**
 * Asks the user's server for JSON. `null` means that a server that worked
 * before is away, for example because it restarts or the laptop left the house.
 * A server that never answered is an error, since the address is likely wrong.
 */
export async function askServer<T>(
  ctx: PluginContext<object>,
  options: HttpOptions & { name: string; base: string; path: string; denied: string },
): Promise<T | null> {
  const { name, base, path, denied, ...request } = options;
  let problem: string;
  try {
    const response = await ctx.http.fetch(base + path, request);
    if (response.status === 401 || response.status === 403) throw new SetupError(denied);
    if (response.ok) {
      const body = response.json<T>();
      if ((await ctx.storage.get("reached")) !== base) await ctx.storage.set("reached", base);
      return body;
    }
    problem = `status ${response.status}`;
  } catch (error) {
    if (error instanceof SetupError) throw error;
    problem = error instanceof SyntaxError ? "not the expected data" : String(error);
  }
  if ((await ctx.storage.get("reached")) !== base) {
    throw new Error(
      `No ${name} server found at ${base}. Check the address and the port, and that the server runs. (${problem})`,
    );
  }
  ctx.log.warn(`${name} does not answer: ${problem}`);
  return null;
}
