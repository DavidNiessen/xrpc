import { z } from "zod";
import { historyApps, readableApps } from "./apps";
import { presenceTemplateSchema } from "./presence";

export const categories = [
  "music",
  "video",
  "games",
  "development",
  "productivity",
  "system",
  "social",
  "smart-home",
  "fun",
  "other",
] as const;

export const platforms = ["windows", "macos", "linux"] as const;

export const pluginIdPattern = /^[a-z][a-z0-9-]*(\.[a-z0-9][a-z0-9-]*)+$/;
export const semverPattern =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(-[0-9A-Za-z.-]+)?(\+[0-9A-Za-z.-]+)?$/;
export const keyPattern = /^[a-zA-Z][a-zA-Z0-9_]*$/;
/** `example.com`, `*.example.com` or `{settings.key}`. */
export const hostPattern =
  /^(\{settings\.[a-zA-Z][a-zA-Z0-9_]*\}|(\*\.)?([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z][a-z0-9-]*[a-z0-9])$/;

const key = z.string().regex(keyPattern).max(40);
const label = z.string().min(1).max(60);
const httpsUrl = z.url({ protocol: /^https$/ }).max(512);

const base = {
  key,
  label,
  description: z.string().max(300).optional(),
  group: z.string().max(40).optional().describe("Heading the setting is listed under."),
  required: z.boolean().optional().describe("The plugin stays idle until this has a value."),
  visibleWhen: z
    .strictObject({ key, equals: z.union([z.string(), z.number(), z.boolean()]) })
    .optional()
    .describe("Show this setting only while another one has the given value."),
};

const options = z
  .array(z.strictObject({ value: z.string().max(100), label }))
  .min(1)
  .max(100);

export const settingSchema = z.discriminatedUnion("type", [
  z.strictObject({ ...base, type: z.literal("toggle"), default: z.boolean().optional() }),
  z.strictObject({
    ...base,
    type: z.literal("text"),
    default: z.string().optional(),
    placeholder: z.string().max(120).optional(),
    pattern: z.string().max(200).optional().describe("Regular expression the value must match."),
    multiline: z.boolean().optional(),
  }),
  z.strictObject({
    ...base,
    type: z.literal("secret"),
    placeholder: z.string().max(120).optional(),
  }),
  z.strictObject({
    ...base,
    type: z.literal("number"),
    default: z.number().optional(),
    min: z.number().optional(),
    max: z.number().optional(),
    step: z.number().positive().optional(),
    unit: z.string().max(12).optional(),
  }),
  z.strictObject({
    ...base,
    type: z.literal("slider"),
    default: z.number().optional(),
    min: z.number(),
    max: z.number(),
    step: z.number().positive().optional(),
    unit: z.string().max(12).optional(),
  }),
  z.strictObject({ ...base, type: z.literal("select"), default: z.string().optional(), options }),
  z.strictObject({
    ...base,
    type: z.literal("multiselect"),
    default: z.array(z.string()).optional(),
    options,
  }),
  z.strictObject({
    ...base,
    type: z.literal("color"),
    default: z
      .string()
      .regex(/^#[0-9a-f]{6}$/i)
      .optional(),
  }),
  z.strictObject({
    ...base,
    type: z.literal("list"),
    default: z.array(z.string()).optional(),
    placeholder: z.string().max(120).optional(),
    maxItems: z.number().int().positive().max(200).optional(),
  }),
  z.strictObject({
    ...base,
    type: z.literal("date"),
    default: z.string().optional(),
    withTime: z.boolean().optional(),
  }),
]);

export const variableSchema = z.strictObject({
  key,
  label,
  description: z.string().max(200).optional(),
  example: z.string().max(300).describe("Shown in previews while the plugin is idle."),
});

export const actionSchema = z.strictObject({
  key,
  label: z.string().min(1).max(24).describe("Text of the button in the app."),
});

export const permissionsSchema = z.strictObject({
  network: z.array(z.string().regex(hostPattern)).max(20).optional(),
  images: z
    .array(z.union([z.literal("*"), z.string().regex(hostPattern)]))
    .max(20)
    .optional()
    .describe("Hosts of pictures in the presence, in addition to those in network."),
  media: z.boolean().optional(),
  processes: z
    .union([z.literal("*"), z.array(z.string().min(1).max(100)).max(100)])
    .optional()
    .describe("Executable names without extension, or * for all of them."),
  activeWindow: z.boolean().optional(),
  system: z.boolean().optional(),
  accessibility: z
    .array(z.enum(readableApps))
    .min(1)
    .optional()
    .describe("Programs whose main window the plugin may read, from a fixed list."),
  history: z
    .array(z.enum(historyApps))
    .min(1)
    .optional()
    .describe("Programs whose play history the plugin may read, from a fixed list."),
});

/**
 * The version of xrpc that brought a permission. Versions before it refuse a manifest with it,
 * so a plugin has to say in `engines` that it needs this one.
 */
export const permissionSince: Record<keyof z.infer<typeof permissionsSchema>, string> = {
  network: "1.0.0",
  images: "1.0.0",
  media: "1.0.0",
  processes: "1.0.0",
  activeWindow: "1.0.0",
  system: "1.0.0",
  accessibility: "1.1.0",
  history: "1.3.0",
};

/** The lowest version comes first, then perhaps one that is too new. */
const enginesPattern = /^(?:>=|\^|~)(\d+\.\d+\.\d+)(?:, ?<\d+\.\d+\.\d+)?$/;

function isBefore(version: string, other: string) {
  return version.localeCompare(other, "en", { numeric: true }) < 0;
}

export const manifestSchema = z
  .strictObject({
    $schema: z.string().optional(),
    manifestVersion: z.literal(1),
    id: z
      .string()
      .regex(pluginIdPattern)
      .max(80)
      .describe("Reverse domain name. Cannot change after release."),
    name: z.string().min(1).max(40),
    version: z.string().regex(semverPattern),
    description: z.string().min(1).max(160),
    author: z.strictObject({ name: z.string().min(1).max(60), url: httpsUrl.optional() }),
    license: z.string().min(1).max(60),
    homepage: httpsUrl.optional(),
    repository: httpsUrl.optional(),
    main: z.string().regex(/^[\w-]+\.js$/),
    icon: z.string().regex(/^[\w-]+\.(svg|png)$/),
    accent: z
      .string()
      .regex(/^#[0-9a-f]{6}$/i)
      .optional(),
    engines: z.strictObject({
      xrpc: z
        .string()
        .max(60)
        .regex(enginesPattern, "has to be like >=1.0.0, ^1.2.0 or >=1.2.0, <3.0.0")
        .describe("Versions of xrpc that can run it. Permissions of later versions need these."),
    }),
    platforms: z.array(z.enum(platforms)).min(1).optional().describe("All when omitted."),
    categories: z.array(z.enum(categories)).min(1).max(3),
    keywords: z.array(z.string().max(30)).max(15).optional(),
    interval: z.number().int().min(1).max(3600).describe("Seconds between updates."),
    permissions: permissionsSchema.default({}),
    variables: z.array(variableSchema).max(60).default([]),
    settings: z.array(settingSchema).max(60).default([]),
    actions: z
      .array(actionSchema)
      .max(6)
      .optional()
      .describe("Buttons that run code of the plugin, such as start or skip."),
    presence: presenceTemplateSchema.describe("Default template. The user can change all of it."),
  })
  .superRefine((manifest, ctx) => {
    const settingKeys = new Set<string>();
    manifest.settings.forEach((setting, index) => {
      if (settingKeys.has(setting.key)) {
        ctx.addIssue({
          code: "custom",
          path: ["settings", index, "key"],
          message: `duplicate setting "${setting.key}"`,
        });
      }
      settingKeys.add(setting.key);
    });
    manifest.settings.forEach((setting, index) => {
      if (setting.visibleWhen && !settingKeys.has(setting.visibleWhen.key)) {
        ctx.addIssue({
          code: "custom",
          path: ["settings", index, "visibleWhen", "key"],
          message: `unknown setting "${setting.visibleWhen.key}"`,
        });
      }
    });
    const variableKeys = new Set<string>();
    manifest.variables.forEach((variable, index) => {
      if (variableKeys.has(variable.key)) {
        ctx.addIssue({
          code: "custom",
          path: ["variables", index, "key"],
          message: `duplicate variable "${variable.key}"`,
        });
      }
      variableKeys.add(variable.key);
    });
    const lowest = enginesPattern.exec(manifest.engines.xrpc)?.[1];
    for (const [permission, since] of Object.entries(permissionSince)) {
      if (!lowest || !(permission in manifest.permissions) || !isBefore(lowest, since)) continue;
      ctx.addIssue({
        code: "custom",
        path: ["engines", "xrpc"],
        message: `the permission "${permission}" needs at least >=${since}`,
      });
    }
    for (const permission of ["network", "images"] as const) {
      const types = permission === "network" ? ["text"] : ["text", "list"];
      manifest.permissions[permission]?.forEach((host, index) => {
        const key = /^\{settings\.(.+)\}$/.exec(host)?.[1];
        if (!key) return;
        const setting = manifest.settings.find((other) => other.key === key);
        if (setting && types.includes(setting.type)) return;
        ctx.addIssue({
          code: "custom",
          path: ["permissions", permission, index],
          message: setting
            ? `the setting "${key}" has to be of the type ${types.join(" or ")}`
            : `unknown setting "${key}"`,
        });
      });
    }
  });

export type Category = (typeof categories)[number];
export type Platform = (typeof platforms)[number];
export type PluginSetting = z.infer<typeof settingSchema>;
export type PluginVariable = z.infer<typeof variableSchema>;
export type PluginAction = z.infer<typeof actionSchema>;
export type PluginPermissions = z.infer<typeof permissionsSchema>;
export type PluginManifest = z.infer<typeof manifestSchema>;
export type PluginManifestInput = z.input<typeof manifestSchema>;
