import { exampleVariables } from "@xrpc/preview";
import type { PluginManifest, Variables } from "@xrpc/schema";
import type { SourceView } from "~/bindings/SourceView";
import type { TemplateValue } from "./TemplateInput";

const builtinNames: Record<string, string> = {
  time: "Time",
  date: "Date",
  weekday: "Day of the week",
  hostname: "Name of this computer",
  os: "Operating system",
  username: "Your name in Discord",
  "app.version": "Version of xrpc",
};

const list = (variables: Variables, names: Record<string, string>): TemplateValue[] =>
  Object.entries(variables).map(([key, value]) => ({
    key,
    label: names[key],
    value: value === null || value === undefined || value === false ? "" : String(value),
  }));

export const builtinValues = (builtins: Variables) => list(builtins, builtinNames);

/** What a plugin reports right now, or its examples while it has nothing to say. */
export function pluginValues(manifest: PluginManifest, source: SourceView | undefined) {
  const live = source?.variables ?? null;
  const examples = exampleVariables(manifest, Date.now());
  const names = Object.fromEntries(manifest.variables.map(({ key, label }) => [key, label]));
  const all: Variables = live
    ? { ...Object.fromEntries(manifest.variables.map(({ key }) => [key, ""])), ...live }
    : examples;
  return { live: live !== null, variables: all, values: list(all, names) };
}
