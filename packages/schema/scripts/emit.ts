/** Writes the public JSON Schemas that editors and other tools validate against. */
import { mkdir, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { manifestSchema, marketplaceSchema } from "../src/index";

const out = new URL("../dist/", import.meta.url);
const root = "https://davidniessen.github.io/xrpc/schema";

const files = {
  "plugin.v1.json": { title: "xrpc plugin manifest", schema: manifestSchema },
  "marketplace.v1.json": { title: "xrpc marketplace index", schema: marketplaceSchema },
};

await mkdir(out, { recursive: true });
for (const [file, { title, schema }] of Object.entries(files)) {
  const json = { ...z.toJSONSchema(schema, { io: "input" }), $id: `${root}/${file}`, title };
  await writeFile(new URL(file, out), `${JSON.stringify(json, null, 2)}\n`);
  console.log(fileURLToPath(new URL(file, out)));
}
