import { expect, it } from "vitest";
import { findRequest } from "../src/index";

it.each([
  "body { background: url(https://evil.example/a) }",
  "body { background: url( 'HTTPS://evil.example/a' ) }",
  "body { background: url(//evil.example/a) }",
  "body { background: \\75 rl(https://evil.example) }",
  "body { background: \\000075\\72\\6c(https://evil.example) }",
  "body { background: \\u\\rl(https://evil.example) }",
  '@import "https://evil.example/a.css";',
  "@\\69mport 'https://evil.example/a.css';",
  "body { background: image-set('https://evil.example/a' 1x) }",
  "body { background: -webkit-image-set('https://evil.example/a' 1x) }",
  "@font-face { font-family: a; src: src('https://evil.example/a') }",
  "a { content: '/*' } b { background: url(https://evil.example) } c { content: '*/' }",
  "a { background: url(data:,), url(https://evil.example) }",
])("finds what loads something in %s", (css) => {
  expect(findRequest(css)).toBeTruthy();
});

it.each([
  "",
  ":root { --x-accent: #ffd400; }",
  "body { background: url(data:image/png;base64,AAAA) }",
  "body { background: url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg'/%3E\") }",
  "svg { filter: url(#glow) }",
  "@font-face { font-family: a; src: local('Inter') }",
  "a::before { content: '\\201C'; }",
])("allows %s", (css) => {
  expect(findRequest(css)).toBeNull();
});

it("names the place", () => {
  expect(findRequest("a { color: red; background: url(https://a.example/x); }")).toBe(
    "url(https://a.example/x)",
  );
});
