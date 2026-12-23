import { z } from "zod";
import { manifestSchema, pluginIdPattern } from "./manifest";

export const marketplaceEntrySchema = z.strictObject({
  manifest: manifestSchema.describe("Full manifest of the newest version."),
  download: z.string().min(1).describe("Package address, absolute or relative to the index."),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  size: z.number().int().positive().describe("Package size in bytes."),
  icon: z.string().optional(),
  readme: z.string().optional(),
  updatedAt: z.iso.datetime(),
});

export const marketplaceSchema = z
  .strictObject({
    $schema: z.string().optional(),
    schemaVersion: z.literal(1),
    id: z.string().regex(pluginIdPattern).max(80),
    name: z.string().min(1).max(60),
    description: z.string().max(300),
    homepage: z.url({ protocol: /^https$/ }).optional(),
    plugins: z.array(marketplaceEntrySchema).max(5000),
  })
  .superRefine((marketplace, ctx) => {
    const seen = new Set<string>();
    marketplace.plugins.forEach((entry, index) => {
      if (seen.has(entry.manifest.id)) {
        ctx.addIssue({
          code: "custom",
          path: ["plugins", index, "manifest", "id"],
          message: `duplicate plugin "${entry.manifest.id}"`,
        });
      }
      seen.add(entry.manifest.id);
    });
  });

export type MarketplaceEntry = z.infer<typeof marketplaceEntrySchema>;
export type Marketplace = z.infer<typeof marketplaceSchema>;
