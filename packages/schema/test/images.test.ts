import { describe, expect, it } from "vitest";
import { allowsImage, limitImages, permissionsSchema } from "../src/index";
import cases from "../testdata/images.json";

interface Case {
  name: string;
  permissions: unknown;
  settings?: Record<string, unknown>;
  address: string;
  written?: string;
  allowed: boolean;
}

describe("shared picture cases", () => {
  it.each(cases as Case[])("$name", ({ permissions, settings, address, written, allowed }) => {
    const granted = permissionsSchema.parse(permissions);
    expect(allowsImage(granted, settings ?? {}, address, written)).toBe(allowed);
  });
});

it("takes out a picture with everything next to it", () => {
  const presence = {
    type: "playing" as const,
    details: "Hello",
    largeImage: "https://a.example/1.png",
    largeText: "Stays, because it is a line of its own",
    smallImage: "https://evil.example/1.png",
    smallText: "Goes",
    smallUrl: "https://evil.example",
    buttons: [],
  };
  const { smallImage, smallText, smallUrl, ...rest } = presence;
  expect(limitImages(presence, { images: ["a.example"] }, {})).toEqual(rest);
});
