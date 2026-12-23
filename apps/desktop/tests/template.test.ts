import { describe, expect, it } from "vitest";
import { suggest } from "~/editor/TemplateInput";

const values = [
  { key: "artist", value: "Frank Ocean", label: "Artist" },
  { key: "title", value: "Nights", label: "Title" },
  { key: "subtitle", value: "", label: "Subtitle" },
];
const at = (marked: string) => suggest(marked.replace("^", ""), marked.indexOf("^"), values);
const texts = (marked: string) => at(marked)?.suggestions.map(({ text }) => text);

describe("suggest", () => {
  it("says nothing outside of braces", () => {
    expect(at("plain ^text")).toBeNull();
    expect(at("{title}^ and more")).toBeNull();
    expect(at("^{title}")).toBeNull();
    expect(at("\\{ti^")).toBeNull();
  });

  it("offers every value after a brace", () => {
    expect(texts("{^")).toEqual(["artist", "title", "subtitle"]);
  });

  it("puts values that begin with the typed text first", () => {
    expect(texts("by {ti^")).toEqual(["title", "artist", "subtitle"]);
  });

  it("closes the brace only when it is open", () => {
    expect(at("{ti^")?.suggestions[0]?.insert).toBe("title}");
    expect(at("{ti^}")?.suggestions[0]?.insert).toBe("title");
  });

  it("says what a value is right now, or its name when it is empty", () => {
    expect(at("{^")?.suggestions.map(({ hint }) => hint)).toEqual([
      "Frank Ocean",
      "Nights",
      "Subtitle",
    ]);
  });

  it("offers filters after a bar", () => {
    const filters = texts("{title|u^");
    expect(filters).toContain("upper");
    expect(filters?.every((name) => name.startsWith("u"))).toBe(true);
    expect(at("{title|u^")?.from).toBe("{title|".length);
    expect(texts("{title|upper|lo^")).toContain("lower");
  });

  it("stays out of the arguments of a filter", () => {
    expect(at("{title|truncate:2^")).toBeNull();
  });

  it("leaves filters with arguments open", () => {
    const truncate = at("{title|trunc^")?.suggestions.find(({ text }) => text === "truncate");
    expect(truncate?.insert).toBe("truncate:");
  });
});
