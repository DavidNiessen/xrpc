// Evaluates to a function that turns the native call into the `ctx` object.
// The types of `ctx` are in packages/sdk/src/index.ts.
(native, infoJson, plugin) => {
  if (typeof plugin !== "object" || plugin === null || typeof plugin.update !== "function") {
    throw new TypeError("the default export must be an object with an update() function");
  }
  const { parse, stringify } = JSON;
  const call = async (op, input) => {
    const { ok, error, temporary } = parse(await native(op, stringify(input ?? null)));
    if (error === undefined) return ok;
    throw temporary ? Object.assign(new Error(error), { temporary }) : new Error(error);
  };
  const info = Object.freeze(parse(infoJson));

  const show = (value) => {
    if (typeof value === "string") return value;
    if (value instanceof Error) return `${value.name}: ${value.message}`;
    try {
      return stringify(value) ?? String(value);
    } catch {
      return String(value);
    }
  };
  const logger =
    (level) =>
    (...values) => {
      void call("log", { level, message: values.map(show).join(" ") });
    };
  const log = Object.freeze({
    debug: logger("debug"),
    info: logger("info"),
    warn: logger("warn"),
    error: logger("error"),
  });
  globalThis.console = Object.freeze({ ...log, log: log.info });

  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  globalThis.btoa = (input) => {
    const text = String(input);
    let out = "";
    for (let i = 0; i < text.length; i += 3) {
      const codes = [0, 1, 2].map((offset) => text.charCodeAt(i + offset));
      if (codes.some((code) => code > 255)) {
        throw new RangeError("btoa only takes characters up to U+00FF");
      }
      const bits = (codes[0] << 16) | ((codes[1] || 0) << 8) | (codes[2] || 0);
      const left = text.length - i;
      out += alphabet[bits >> 18] + alphabet[(bits >> 12) & 63];
      out += left > 1 ? alphabet[(bits >> 6) & 63] : "=";
      out += left > 2 ? alphabet[bits & 63] : "=";
    }
    return out;
  };
  globalThis.atob = (input) => {
    const text = String(input).replace(/[\s=]/g, "");
    let out = "";
    let bits = 0;
    let count = 0;
    for (const char of text) {
      const value = alphabet.indexOf(char);
      if (value < 0) throw new TypeError("atob got a character that is not base64");
      bits = ((bits << 6) | value) & 0xffffff;
      count += 6;
      if (count >= 8) {
        count -= 8;
        out += String.fromCharCode((bits >> count) & 255);
      }
    }
    return out;
  };

  const processKey = (name) =>
    String(name)
      .trim()
      .split(/[/\\]/)
      .pop()
      .toLowerCase()
      .replace(/\.exe$/, "");

  const context = (settings) =>
    Object.freeze({
      settings: Object.freeze(settings),
      app: info,
      log,
      sleep: (ms) => call("sleep", { ms }),
      http: Object.freeze({
        async fetch(url, options = {}) {
          const { json, headers = {}, body, ...rest } = options;
          const request = { ...rest, url: String(url), headers: { ...headers }, body };
          if (json !== undefined) {
            request.body = stringify(json);
            request.headers["content-type"] ??= "application/json";
          }
          const response = await call("fetch", request);
          return Object.freeze({
            ok: response.status >= 200 && response.status < 300,
            status: response.status,
            url: response.url,
            headers: response.headers,
            text: () => response.body,
            json: () => parse(response.body),
          });
        },
      }),
      storage: Object.freeze({
        get: (key) => call("storage.get", { key }),
        set: (key, value) => call("storage.set", { key, value: value ?? null }),
        delete: (key) => call("storage.set", { key, value: null }),
        keys: () => call("storage.keys"),
      }),
      media: Object.freeze({
        sessions: () => call("media"),
        current: async () => (await call("media"))[0] ?? null,
      }),
      processes: Object.freeze({
        running: () => call("processes"),
        isRunning: async (name) => (await call("processes")).includes(processKey(name)),
      }),
      window: Object.freeze({ active: () => call("window") }),
      system: Object.freeze({ info: () => call("system") }),
      accessibility: Object.freeze({
        read: (app) => call("screen", { app }),
        refresh: (app, ids) => call("screen.elements", { app, ids }),
      }),
      history: Object.freeze({ read: (app) => call("history", { app }) }),
    });

  return async (phase, settings, detail) => {
    const handler = plugin[phase];
    if (typeof handler !== "function") return "{}";
    try {
      const result = await handler.call(plugin, context(parse(settings)), detail);
      return phase === "update" ? stringify({ ok: result ?? null }) : "{}";
    } catch (error) {
      if (error?.temporary !== true) throw error;
      return stringify({ temporary: String(error.message) });
    }
  };
};
