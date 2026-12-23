import { z } from "zod";

export const activityTypes = ["playing", "listening", "watching", "competing"] as const;
export const statusDisplays = ["name", "state", "details"] as const;
export const timestampModes = ["none", "session", "clock", "custom"] as const;

const template = (description: string) => z.string().max(1024).describe(description);

export const presenceButtonSchema = z.strictObject({
  label: template("Button text. Discord shows at most 32 characters."),
  url: template("Address the button opens. Must resolve to http or https."),
});

export const presenceTimestampsSchema = z.strictObject({
  mode: z.enum(timestampModes),
  start: template("Unix milliseconds. Used by the custom mode.").optional(),
  end: template("Unix milliseconds. Used by the custom mode.").optional(),
});

export const presenceTemplateSchema = z.strictObject({
  type: z.enum(activityTypes).describe("Verb Discord puts in front of the name."),
  name: template("Replaces the application name.").optional(),
  statusDisplay: z
    .enum(statusDisplays)
    .describe("Which line the member list shows next to the verb.")
    .optional(),
  details: template("First line.").optional(),
  detailsUrl: template("Link for the first line.").optional(),
  state: template("Second line.").optional(),
  stateUrl: template("Link for the second line.").optional(),
  largeImage: template("https address or asset key.").optional(),
  largeText: template("Third line, also the tooltip of the large image.").optional(),
  largeUrl: template("Link for the large image.").optional(),
  smallImage: template("https address or asset key.").optional(),
  smallText: template("Tooltip of the small image.").optional(),
  smallUrl: template("Link for the small image.").optional(),
  buttons: z.array(presenceButtonSchema).max(2).optional(),
  timestamps: presenceTimestampsSchema.optional(),
  party: z.strictObject({ size: template("Current size."), max: template("Maximum.") }).optional(),
});

export type ActivityType = (typeof activityTypes)[number];
export type StatusDisplay = (typeof statusDisplays)[number];
export type TimestampMode = (typeof timestampModes)[number];
export type PresenceButton = z.infer<typeof presenceButtonSchema>;
export type PresenceTimestamps = z.infer<typeof presenceTimestampsSchema>;
export type PresenceTemplate = z.infer<typeof presenceTemplateSchema>;
