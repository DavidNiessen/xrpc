import { describe, expect, it } from "vitest";
import {
  parseTemplate,
  presenceTemplateSchema,
  renderPresence,
  renderTemplate,
  templateVariables,
  type Variables,
} from "../src/index";
import renderCases from "../testdata/render.json";
import templateCases from "../testdata/template.json";

interface TemplateCase {
  template: string;
  vars?: Variables;
  out: string;
  issues?: number;
}

describe("shared template cases", () => {
  it.each(templateCases as TemplateCase[])(
    "$template -> $out",
    ({ template, vars, out, issues }) => {
      expect(renderTemplate(template, vars ?? {})).toBe(out);
      expect(parseTemplate(template).issues).toHaveLength(issues ?? 0);
    },
  );
});

describe("shared render cases", () => {
  it.each(renderCases)("$name", ({ template, vars, out }) => {
    const parsed = presenceTemplateSchema.parse(template);
    const variables = (vars ?? {}) as unknown as Variables;
    expect(renderPresence(parsed, variables, { since: 111, midnight: 222 })).toEqual(out);
  });

  it("cuts long lines to 128 characters", () => {
    const { details } = renderPresence(
      { type: "playing", details: "é".repeat(300) },
      {},
      { since: 0, midnight: 0 },
    );
    expect([...(details ?? "")]).toHaveLength(128);
  });
});

it("lists the variables of a template", () => {
  expect(templateVariables("{a}[[ {b|upper}]] {a}")).toEqual(["a", "b"]);
});
