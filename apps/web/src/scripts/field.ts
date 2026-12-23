import { Flowmap, Mesh, Program, Renderer, Triangle, Vec2 } from "ogl";
import { calm } from "./motion";

/**
 * Two senders, one on each side, whose waves meet where the presence stands.
 * That is the mark of xrpc: `)•(`.
 */
const vertex = /* glsl */ `#version 300 es
in vec2 position;
void main() { gl_Position = vec4(position, 0, 1); }`;

const fragment = /* glsl */ `#version 300 es
precision highp float;
uniform vec2 uSize;
uniform vec2 uCenter;
uniform float uScale;
uniform float uTime;
uniform float uWave;
uniform float uReach;
uniform vec3 uLine;
uniform vec3 uAccent;
uniform float uCalm;
uniform sampler2D uFlow;
out vec4 color;

float hash(float n) { return fract(sin(n * 91.7) * 43758.5453); }

void main() {
  vec2 at = gl_FragCoord.xy / uScale;
  vec4 flow = texture(uFlow, at / uSize);
  float stir = min(1.0, length(flow.xy) * 1.3);
  vec2 p = at - uCenter - flow.xy * 70.0;
  float distance = length(p);
  float wave = exp(-pow((distance - uWave * 1500.0) / 150.0, 2.0)) * exp(-uWave * 1.1);
  p *= 1.0 - wave * 0.05;

  float gap = clamp(uReach * 0.062, 34.0, 78.0);
  float line = 0.0, hot = 0.0;
  for (int i = 0; i < 4; i++) {
    float side = i < 2 ? -1.0 : 1.0;
    float layer = float(i % 2);
    vec2 q = p - vec2(side * uReach, 0.0);
    float d = length(q);
    float phase = d / gap - uTime * 0.16 + layer * 0.5;
    float ring = floor(phase);
    float seed = ring + side * 37.0 + layer * 71.0;
    float near = clamp(1.0 - abs(d - uReach) / uReach, 0.0, 1.0);
    float past = smoothstep(gap * 2.2, 0.0, d - uReach);
    float angle = atan(q.y, -side * q.x);
    // Far away a ring is a string of dashes. In the middle it is one clear arc.
    float core = smoothstep(0.86, 0.93, near);
    float turn = 0.34 + 0.3 * hash(seed + 3.0);
    float dash = angle / turn + hash(seed) * 7.0 + uTime * 0.02 * (hash(seed + 9.0) - 0.5);
    float cell = floor(dash);
    float some = hash(seed + cell * 13.0);
    float extent = mix(0.06, 0.47, some) * turn * step(0.22, hash(some * 57.0));
    angle = mix((dash - cell - 0.5) * turn, angle, step(0.5, core));
    extent = mix(extent, 0.13 + 0.05 * hash(seed + 5.0), step(0.5, core));
    float across = abs(fract(phase) - 0.5) * gap;
    float along = max(0.0, abs(angle) - extent) * d;
    float weight = mix(0.8, gap * 0.16, pow(near, 4.0)) * mix(1.0, 0.45, layer);
    weight *= 1.0 + stir * 3.2 + wave * 2.4;
    float shape = smoothstep(0.75, -0.75, length(vec2(across, along)) - weight);
    float strength = mix(0.2, 0.6, near * near) * past;
    float lit = max(max(stir * 1.5, wave * 1.6), step(0.86, hash(seed + cell * 11.0)) * (0.3 + near));
    float here = shape * min(1.0, strength + (stir * 0.6 + wave * 0.7) * past);
    if (here > line) { line = here; hot = min(1.0, lit); }
  }
  float glow = exp(-distance / (uReach * 0.2)) * 0.14;
  vec3 tint = mix(uLine, uAccent, hot);
  float alpha = line * uCalm;
  color = vec4(tint * alpha + uAccent * glow * (1.0 - alpha), alpha + glow * (1.0 - alpha));
}`;

type Rgb = [number, number, number];

function readColor(value: string): Rgb {
  const numbers = value.match(/[\d.]+/g)?.map(Number) ?? [];
  const scale = value.startsWith("rgb") ? 255 : 1;
  return [0, 1, 2].map((at) => (numbers[at] ?? 0) / scale) as Rgb;
}

const hexToRgb = (hex: string) =>
  [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16) / 255) as Rgb;

export interface FieldOptions {
  /** The waves meet in the middle of this element. */
  anchor: Element;
  /** Lowers the contrast behind text. */
  strength?: number;
}

export function startField(canvas: HTMLCanvasElement, { anchor, strength = 1 }: FieldOptions) {
  let renderer: Renderer;
  try {
    renderer = new Renderer({ canvas, alpha: true, premultipliedAlpha: true, depth: false });
  } catch {
    return;
  }
  const { gl } = renderer;
  if (!renderer.isWebgl2) return;
  const flow = new Flowmap(gl, { size: 96, falloff: 0.26, dissipation: 0.955, alpha: 0.5 });
  const style = getComputedStyle(canvas);
  const accent = readColor(style.outlineColor);
  let target: Rgb = [...accent];
  const uniforms = {
    uSize: { value: [1, 1] },
    uCenter: { value: [0, 0] },
    uScale: { value: 1 },
    uTime: { value: 40 },
    uWave: { value: 9 },
    uReach: { value: 800 },
    uLine: { value: readColor(style.color) },
    uAccent: { value: accent },
    uCalm: { value: strength },
    uFlow: flow.uniform,
  };
  const mesh = new Mesh(gl, {
    geometry: new Triangle(gl),
    program: new Program(gl, { vertex, fragment, uniforms, depthTest: false, transparent: true }),
  });

  let quality = Math.min(devicePixelRatio, 1.5);
  const pointer = { x: 0, y: 0, vx: 0, vy: 0, seen: 0 };

  const measure = () => {
    const box = canvas.getBoundingClientRect();
    const target = anchor.getBoundingClientRect();
    const { clientWidth: width, clientHeight: height } = canvas;
    renderer.dpr = quality;
    renderer.setSize(width, height);
    canvas.style.width = "";
    canvas.style.height = "";
    uniforms.uScale.value = quality;
    uniforms.uSize.value = [width, height];
    uniforms.uCenter.value = [
      target.left - box.left + target.width / 2,
      box.bottom - target.top - target.height / 2,
    ];
    uniforms.uReach.value = Math.max(width * 0.62, 620);
    flow.aspect = width / height;
  };
  const draw = () => renderer.render({ scene: mesh });
  const info = gl.getExtension("WEBGL_debug_renderer_info");
  const card = info ? String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL)) : "";

  measure();
  canvas.dataset.ready = "";
  const push = new Vec2();
  let visible = false;
  // Without a graphics card every frame would cost the processor what the page needs.
  let still = calm() || /swiftshader|llvmpipe|software|basic render/i.test(card);
  let frame = 0;
  let last = 0;
  let slow = 0;
  const loop = (time: number) => {
    frame = requestAnimationFrame(loop);
    const elapsed = time - last;
    last = time;
    const delta = Math.min(0.05, elapsed / 1000);
    // Lowers the resolution on machines that cannot keep up, and in the end stands still.
    slow = elapsed > 24 ? slow + 1 : Math.max(0, slow - 0.5);
    if (slow > 30) {
      if (quality <= 0.5) {
        still = true;
        cancelAnimationFrame(frame);
        return;
      }
      quality = Math.max(0.5, quality * 0.75);
      slow = 0;
      measure();
    }
    uniforms.uTime.value += delta;
    uniforms.uWave.value += delta * 0.75;
    accent.forEach((value, at) => {
      accent[at] = value + ((target[at] as number) - value) * (1 - Math.exp(-delta * 5));
    });
    flow.mouse.set(pointer.x, pointer.y);
    flow.velocity.lerp(push.set(pointer.vx, pointer.vy), 0.2);
    pointer.vx *= 0.82;
    pointer.vy *= 0.82;
    flow.update();
    draw();
  };
  const update = () => {
    cancelAnimationFrame(frame);
    if (!visible || still || document.hidden) return;
    last = performance.now();
    frame = requestAnimationFrame(loop);
  };
  new IntersectionObserver(([entry]) => {
    visible = entry?.isIntersecting ?? false;
    update();
  }).observe(canvas);
  document.addEventListener("visibilitychange", update);
  const observer = new ResizeObserver(() => {
    measure();
    draw();
  });
  observer.observe(canvas);
  observer.observe(anchor);

  addEventListener(
    "pointermove",
    (event) => {
      if (!visible || still) return;
      const box = canvas.getBoundingClientRect();
      const x = (event.clientX - box.left) / box.width;
      const y = 1 - (event.clientY - box.top) / box.height;
      const pause = Math.max(8, event.timeStamp - pointer.seen);
      if (pause < 120) {
        pointer.vx = ((x - pointer.x) * box.width * 0.35) / pause;
        pointer.vy = ((y - pointer.y) * box.height * -0.35) / pause;
      }
      Object.assign(pointer, { x, y, seen: event.timeStamp });
    },
    { passive: true },
  );
  addEventListener("xrpc:theme", () => {
    uniforms.uLine.value = readColor(style.color);
    draw();
  });
  addEventListener("xrpc:signal", ({ detail }) => {
    if (still) return;
    target = hexToRgb(detail.accent);
    uniforms.uWave.value = 0;
  });
}
