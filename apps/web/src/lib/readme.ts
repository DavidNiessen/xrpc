import { createSatteriMarkdownProcessor } from "@astrojs/markdown-satteri";
import sanitize from "sanitize-html";
import { type Plugin, readme } from "./marketplace";

const processor = await createSatteriMarkdownProcessor({ syntaxHighlight: false });

const smaller = (_: string, attribs: sanitize.Attributes) => ({ tagName: "h4", attribs });

/** The text of a plugin comes from its author, so only harmless elements stay. */
export async function renderReadme(entry: Plugin): Promise<string> {
  const { code } = await processor.render(readme(entry).replace(/^\s*# .*\n/, ""));
  return sanitize(code, {
    allowedTags: [
      ...["p", "h3", "h4", "ul", "ol", "li", "strong", "em", "del", "code", "pre", "a", "br"],
      ...["blockquote", "hr", "table", "thead", "tbody", "tr", "th", "td"],
    ],
    allowedAttributes: { a: ["href", "rel"], ol: ["start"] },
    allowedSchemes: ["https", "http", "mailto"],
    transformTags: {
      h2: (_, attribs) => ({ tagName: "h3", attribs }),
      h3: smaller,
      h4: smaller,
      a: sanitize.simpleTransform("a", { rel: "nofollow" }),
    },
  });
}
