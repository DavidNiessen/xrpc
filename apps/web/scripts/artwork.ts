/**
 * Draws the pictures that the plugins use in their examples: covers, posters
 * and an avatar, all original. Run it with `node scripts/artwork.ts` after
 * a change. The addresses are part of published manifests, so names must stay.
 * The site itself shows the small copies.
 */
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { chromium } from "@playwright/test";
import sharp from "sharp";

const folder = join(import.meta.dirname, "../public/examples");

const common = /* glsl */ `#version 300 es
precision highp float;
uniform vec2 size;
out vec4 color;
float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + 1.0), f.x), f.y);
}
float fbm(vec2 p) {
  float v = 0.0, a = 0.5;
  for (int i = 0; i < 5; i++) { v += a * noise(p); p = mat2(1.6, 1.2, -1.2, 1.6) * p + 3.1; a *= 0.5; }
  return v;
}
mat2 turn(float a) { return mat2(cos(a), -sin(a), sin(a), cos(a)); }
float band(float d, float w) { return smoothstep(w + 0.0025, w - 0.0025, abs(d)); }
float fill(float d) { return smoothstep(0.0025, -0.0025, d); }
vec3 paint(vec2 p);
void main() {
  vec3 sum = vec3(0);
  for (int i = 0; i < 9; i++) {
    vec2 o = vec2(i % 3, i / 3) / 3.0;
    vec2 p = (gl_FragCoord.xy + o - 0.5 * size) / size.x * 2.0;
    sum += paint(p);
  }
  vec3 c = sum / 9.0;
  vec2 g = gl_FragCoord.xy;
  c += (hash(g + 0.7) - 0.5) * 0.055 + (noise(g * 0.035) - 0.5) * 0.02;
  color = vec4(clamp(c, 0.0, 1.0), 1);
}`;

const pictures: Record<string, { size: [number, number]; paint: string }> = {
  "cover-coral": {
    size: [512, 512],
    // Thick folded ribbons with a small sun behind them.
    paint: /* glsl */ `vec3 paint(vec2 p) {
      vec3 c = mix(vec3(.98,.78,.62), vec3(.96,.42,.27), smoothstep(-1.0, 1.0, p.y + .25 * p.x));
      c = mix(c, vec3(1.0,.93,.80), fill(length(p - vec2(.34,.36)) - .30));
      for (int i = 0; i < 7; i++) {
        float f = float(i);
        vec2 q = turn(-.55 + f * .05) * (p + vec2(.95 - f * .06, .95 - f * .045));
        float r = 1.72 - f * .215;
        float d = length(q * vec2(1.0, 1.12)) - r + .05 * sin(q.x * 3.0 + f);
        float shade = smoothstep(-.215, 0.0, d);
        vec3 a = mix(vec3(.93,.23,.16), vec3(.30,.05,.10), f / 6.5);
        vec3 b = mix(vec3(1.0,.60,.40), vec3(.72,.12,.16), f / 6.5);
        c = mix(c * (1.0 - .35 * smoothstep(.09, .0, d) * step(0.0, d)), mix(a, b, shade * shade), fill(d));
      }
      return c;
    }`,
  },
  "cover-tide": {
    size: [512, 512],
    // Two sets of rings that run into each other.
    paint: /* glsl */ `vec3 paint(vec2 p) {
      float a = length(p - vec2(-.95, .55)), b = length(p - vec2(1.05, -.75));
      float w = sin(a * 21.0 + .7 * fbm(p * 1.4) * 6.0) + sin(b * 21.0);
      vec3 c = mix(vec3(.02,.09,.16), vec3(.05,.35,.45), smoothstep(-1.6, .4, w));
      c = mix(c, vec3(.35,.82,.80), smoothstep(.45, .55, w));
      c = mix(c, vec3(.95,.97,.88), smoothstep(1.35, 1.45, w));
      float s = fill(length(p - vec2(.05, -.08)) - .13);
      return mix(c, vec3(1.0,.42,.25), s);
    }`,
  },
  "cover-moss": {
    size: [512, 512],
    // A map of hills, cut into steps.
    paint: /* glsl */ `vec3 paint(vec2 p) {
      float h = fbm(p * 1.15 + vec2(2.3, 7.1)) + .22 * fbm(p * 3.0);
      float n = floor(h * 15.0), e = fract(h * 15.0);
      float k = clamp((n - 4.0) / 8.0, 0.0, 1.0);
      vec3 c = mix(vec3(.07,.13,.08), vec3(.30,.45,.16), smoothstep(0.0, .5, k));
      c = mix(c, vec3(.86,.86,.55), smoothstep(.45, 1.0, k));
      c *= .86 + .2 * smoothstep(0.0, .35, e);
      c = mix(c, vec3(.05,.09,.05), smoothstep(.09, .02, e) * .7);
      float ring = band(length(p - vec2(.18, .1)) - .52, .022);
      return mix(c, vec3(.97,.95,.88), ring);
    }`,
  },
  "cover-dusk": {
    size: [512, 512],
    // A low sun over still water.
    paint: /* glsl */ `vec3 paint(vec2 p) {
      float y = p.y + .18;
      vec3 sky = mix(vec3(.98,.55,.36), vec3(.36,.16,.42), smoothstep(0.0, .62, y));
      sky = mix(sky, vec3(.09,.06,.20), smoothstep(.45, 1.15, y));
      float r = length(vec2(p.x, y - .1));
      sky += vec3(.45,.18,.10) * exp(-r * 2.6);
      sky = mix(sky, vec3(1.0,.88,.66), fill(r - .40));
      for (int i = 0; i < 4; i++) {
        float f = float(i);
        float hill = .03 + .20 * (1.0 - f / 4.0) * noise(vec2(p.x * (1.4 + f) + f * 7.0, f)) + .04 * noise(vec2(p.x * 7.0 + f, 4.0));
        sky = mix(sky, mix(vec3(.45,.17,.36), vec3(.10,.05,.15), f / 3.0), fill(y - hill * (1.0 - .16 * f)));
      }
      float d = -y;
      float ripple = sin(d * 90.0 / (.35 + d) + noise(vec2(p.x * 5.0, d * 30.0)) * 2.5);
      float path = smoothstep(.42 + d * .1, .1, abs(p.x) + .05 * ripple);
      vec3 sea = mix(vec3(.30,.12,.30), vec3(.06,.04,.14), smoothstep(0.0, .8, d));
      sea = mix(sea, vec3(1.0,.62,.38), path * smoothstep(-.1, .4, ripple) * exp(-d * 1.3));
      return y > 0.0 ? sky : sea;
    }`,
  },
  "avatar-coral": {
    size: [512, 512],
    // A face made of the mark.
    paint: /* glsl */ `vec3 paint(vec2 p) {
      vec3 c = mix(vec3(1.0,.36,.20), vec3(.80,.16,.20), smoothstep(-.9, 1.0, -p.y + p.x * .3));
      vec2 q = turn(.12) * p;
      c = mix(c, vec3(.98,.90,.80), fill(length(q + vec2(0, .12)) - .66));
      c = mix(c, vec3(.13,.09,.09), fill(max(length(q - vec2(0, .30)) - .62, -(length(q - vec2(.12, -.62)) - .92))));
      vec2 e = vec2(abs(q.x) - .24, q.y + .06);
      c = mix(c, vec3(.13,.09,.09), fill(length(e) - .065));
      float smile = band(length(q + vec2(0, .20)) - .26, .032) * step(q.y, -.29);
      c = mix(c, vec3(.13,.09,.09), smile);
      vec2 k = vec2(abs(q.x) - .42, q.y + .24);
      return mix(c, vec3(1.0,.50,.38), .75 * fill(length(k) - .09));
    }`,
  },
  "game-moss": {
    size: [512, 512],
    // An island of tiles.
    paint: /* glsl */ `vec3 paint(vec2 p) {
      vec2 g = floor((p + 1.0) * 12.0); vec2 f = fract((p + 1.0) * 12.0);
      vec2 u = (g + .5) / 12.0 - 1.0;
      float h = fbm(u * 1.5 + vec2(5.2, 1.4)) * 1.15 + .32 - length(u) * .5;
      float check = mod(g.x + g.y, 2.0);
      vec3 c = mix(vec3(.10,.36,.45), vec3(.13,.42,.50), check);
      if (h > .40) c = mix(vec3(.90,.80,.54), vec3(.86,.75,.48), check);
      if (h > .47) c = mix(vec3(.45,.66,.25), vec3(.39,.60,.22), check);
      if (h > .60) c = mix(vec3(.22,.45,.20), vec3(.18,.40,.18), check);
      if (h > .72) c = mix(vec3(.66,.64,.58), vec3(.58,.56,.51), check);
      float r = hash(g + 3.0);
      vec2 m = f - .5;
      if (h > .60 && h < .72 && r > .45) c = mix(c, vec3(.09,.26,.12), fill((length(m) - .36) / 12.0));
      if (h > .47 && h < .60 && r > .86) c = mix(c, vec3(1.0,.43,.24), fill((length(m) - .20) / 12.0));
      if (h > .47 && h < .60 && r < .10) c = mix(c, vec3(.98,.93,.72), fill((length(m) - .16) / 12.0));
      if (h < .36 && r > .90) c = mix(c, vec3(.55,.82,.84), step(abs(m.y), .08) * step(abs(m.x), .32));
      return c * (.93 + .1 * step(.06, min(f.x, f.y)));
    }`,
  },
  "poster-dusk": {
    size: [512, 768],
    // Someone small in front of something large.
    paint: /* glsl */ `vec3 paint(vec2 p) {
      vec3 c = mix(vec3(.95,.47,.30), vec3(.20,.08,.28), smoothstep(-.7, 1.4, p.y));
      for (int i = 0; i < 9; i++) {
        float f = float(i), r = 1.18 - f * .125;
        float d = length(p - vec2(0, .18)) - r;
        c = mix(c, mix(vec3(.24,.08,.30), vec3(1.0,.72,.46), pow(f / 8.0, 1.25)), fill(d));
        c *= 1.0 - .16 * smoothstep(-.06, 0.0, d) * step(d, 0.0);
      }
      float dune = -.80 + .16 * sin(p.x * 1.7 + .6) + .02 * noise(p * vec2(4.0, 1.0));
      c = mix(c, mix(vec3(.10,.04,.13), vec3(.45,.14,.22), smoothstep(-1.5, -.7, p.y)), fill(p.y - dune));
      vec2 q = p - vec2(.02, -.575);
      float body = max(abs(q.x) - .022 - .012 * smoothstep(.02, -.13, q.y), abs(q.y) - .10);
      float head = length(q - vec2(0, .135)) - .026;
      c = mix(c, vec3(.08,.03,.10), fill(min(body, head)));
      float shadow = max(abs(q.x + (q.y + .10) * .55) - .03, max(q.y + .10, -(q.y + .52)));
      return mix(c, vec3(.06,.02,.08), .65 * fill(shadow));
    }`,
  },
  "poster-tide": {
    size: [512, 768],
    // A ship on its way past a ringed planet.
    paint: /* glsl */ `vec3 paint(vec2 p) {
      vec3 c = mix(vec3(.02,.05,.10), vec3(.03,.17,.24), smoothstep(1.4, -1.4, p.y));
      c += .5 * fbm(p * 1.6 + 4.0) * vec3(.02,.10,.14);
      vec2 s = floor(p * 46.0); float r = hash(s);
      c += step(.985, r) * fill((length(fract(p * 46.0) - .5) - .16) / 46.0) * vec3(.8,.95,1.0) * hash(s + 9.0);
      vec2 o = p - vec2(.42, -.62); float d = length(o) - .95;
      float light = clamp(dot(normalize(vec3(o, sqrt(max(0.0, .9025 - dot(o, o))))), normalize(vec3(-.7, .75, .35))), 0.0, 1.0);
      float stripes = fbm(vec2(o.x * .9 + 2.0, (o.y - o.x * .32) * 7.0));
      vec3 planet = mix(vec3(.05,.30,.38), vec3(.62,.90,.82), stripes * 1.15) * (.05 + 1.05 * light);
      c = mix(c, planet, fill(d));
      c += vec3(.12,.5,.5) * exp(-max(d, 0.0) * 9.0) * step(0.0, d) * .5;
      vec2 e = turn(-.42) * o; e.y *= 4.4; float ring = length(e);
      float rings = smoothstep(1.18, 1.20, ring) * smoothstep(1.72, 1.70, ring) * (.45 + .55 * step(.35, fract(ring * 11.0)));
      float front = step((turn(-.42) * o).y, 0.0);
      c = mix(c, vec3(.95,.92,.78) * (.35 + .65 * light), rings * max(front, step(0.0, d)) * .9);
      vec2 q = turn(-.42) * (p - vec2(-.36, .56));
      float ship = max(abs(q.y) - .02 * smoothstep(.17, -.12, q.x), abs(q.x) - .15);
      c = mix(c, vec3(1.0,.96,.88), fill(ship));
      float trail = smoothstep(-1.4, -.15, q.x) * step(q.x, -.15) * smoothstep(.012, 0.0, abs(q.y));
      return c + vec3(1.0,.36,.18) * trail;
    }`,
  },
};

await mkdir(join(folder, "small"), { recursive: true });
const browser = await chromium.launch({
  ...(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {}),
  args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
});
const page = await browser.newPage();
for (const [name, { size, paint }] of Object.entries(pictures)) {
  const data = await page.evaluate(
    ({ width, height, source }) => {
      const canvas = Object.assign(document.createElement("canvas"), { width, height });
      const gl = canvas.getContext("webgl2", { preserveDrawingBuffer: true });
      if (!gl) throw new Error("WebGL 2 is not available");
      const program = gl.createProgram();
      const attach = (type: number, text: string) => {
        const shader = gl.createShader(type) as WebGLShader;
        gl.shaderSource(shader, text);
        gl.compileShader(shader);
        const log = gl.getShaderInfoLog(shader);
        if (log) throw new Error(log);
        gl.attachShader(program, shader);
      };
      attach(
        gl.VERTEX_SHADER,
        "#version 300 es\nvoid main() { gl_Position = vec4(vec2(gl_VertexID % 2, gl_VertexID / 2) * 4.0 - 1.0, 0, 1); }",
      );
      attach(gl.FRAGMENT_SHADER, source);
      gl.linkProgram(program);
      gl.useProgram(program);
      gl.uniform2f(gl.getUniformLocation(program, "size"), width, height);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      return canvas.toDataURL("image/png").split(",")[1] ?? "";
    },
    { width: size[0], height: size[1], source: `${common}\n${paint}` },
  );
  const picture = sharp(Buffer.from(data, "base64"));
  await picture
    .clone()
    .png({ palette: true, colours: 200, dither: 0.6, effort: 10 })
    .toFile(join(folder, `${name}.png`));
  await picture
    .resize({ width: 256, height: 256, position: "centre" })
    .webp({ quality: 80 })
    .toFile(join(folder, "small", `${name}.webp`));
  console.log(name);
}
await browser.close();
