import { letterWidths, NARROW, WIDE } from "~/lib/type";
import { calm } from "./motion";

const REACH = 1.6;
const STRENGTH = 0.5;

interface Letter {
  element: HTMLElement;
  narrow: number;
  range: number;
  /** Position on the axis, 0 to 1. */
  t: number;
}

interface Line {
  element: HTMLElement;
  letters: Letter[];
}

const clamp = (value: number) => Math.min(1, Math.max(0, value));
const toAxis = (width: number) => (width - NARROW) / (WIDE - NARROW);
const pointer = { x: -1e4, y: -1e4 };

/** One heading. The signal is a wave that runs through its letters once. */
class Elastic {
  private readonly lines: Line[];
  private readonly rest: number;
  private readonly fill: boolean;
  private readonly unfold: boolean;
  private signal = 10;
  visible = false;

  constructor(readonly host: HTMLElement) {
    this.fill = host.dataset.elastic === "fill";
    this.unfold = host.dataset.unfold !== undefined;
    this.rest = toAxis(Number(host.dataset.width));
    this.lines = [...host.querySelectorAll<HTMLElement>(".elastic-line")].map((element) => ({
      element,
      letters: [...element.children].map((child) => {
        const letter = child.textContent === "\u00a0" ? " " : (child.textContent ?? "");
        const [narrow, wide] = letterWidths(letter);
        const t = toAxis(Number.parseFloat(element.style.fontStretch));
        return { element: child as HTMLElement, narrow, range: wide - narrow, t };
      }),
    }));
  }

  send() {
    this.signal = -0.2;
  }

  /** Returns whether anything still moves. */
  frame(delta: number): boolean {
    const boxes = this.lines.map(({ element }) => element.getBoundingClientRect());
    const first = boxes[0];
    if (!first) return false;
    const size = Number.parseFloat(getComputedStyle(this.lines[0]?.element as Element).fontSize);
    const entered = clamp((innerHeight - first.top) / (innerHeight * 0.55));
    const base = this.unfold ? this.rest * (1 - (1 - entered) ** 3) : this.rest;
    this.signal += delta * 1.5;
    const signalling = this.signal < 1.4;
    let moving = signalling;

    this.lines.forEach(({ letters }, index) => {
      const box = boxes[index] as DOMRect;
      const near = Math.max(0, 1 - Math.abs(pointer.y - box.top - box.height / 2) / (size * 1.1));
      let x = box.left;
      const pull = letters.map((letter, at) => {
        const width = (letter.narrow + letter.range * letter.t) * size;
        const distance = (pointer.x - x - width / 2) / size;
        x += width;
        const wave = signalling
          ? Math.exp(-(((at / letters.length - this.signal) * 5) ** 2)) * STRENGTH
          : 0;
        return Math.exp(-((distance / REACH) ** 2)) * near * STRENGTH + wave;
      });
      const length = this.fill
        ? (box.width / size) * 0.998
        : letters.reduce((sum, { narrow, range }) => sum + narrow + range * base, 0);
      const goal = this.solve(letters, pull, length, base);
      letters.forEach((letter, at) => {
        const next = goal[at] as number;
        const step = (next - letter.t) * (1 - Math.exp(-delta * 11));
        if (Math.abs(next - letter.t) < 0.0015) return;
        moving = true;
        letter.t += step;
        letter.element.style.fontStretch = `${(NARROW + letter.t * (WIDE - NARROW)).toFixed(1)}%`;
      });
    });
    return moving;
  }

  /** Shifts all letters equally until the line has the wanted length again. */
  private solve(letters: Letter[], pull: number[], length: number, base: number): number[] {
    let shift = 0;
    let result = pull;
    for (let round = 0; round < 4; round++) {
      result = pull.map((amount) => clamp(base + amount + shift));
      const now = letters.reduce(
        (sum, { narrow, range }, at) => sum + narrow + range * (result[at] as number),
        0,
      );
      const free = letters.reduce((sum, { range }, at) => {
        const value = result[at] as number;
        return sum + (value > 0 && value < 1 ? range : range * 0.1);
      }, 0);
      shift += (length - now) / free;
    }
    return result;
  }
}

export function startElastic() {
  if (calm()) return;
  const all = [...document.querySelectorAll<HTMLElement>("[data-elastic]")].map(
    (host) => new Elastic(host),
  );
  if (!all.length) return;
  let running = false;
  let last = 0;
  const loop = (time: number) => {
    const delta = Math.min(0.05, (time - last) / 1000);
    last = time;
    let moving = false;
    for (const elastic of all) if (elastic.visible) moving = elastic.frame(delta) || moving;
    running = moving;
    if (moving) requestAnimationFrame(loop);
  };
  const wake = () => {
    if (running) return;
    running = true;
    last = performance.now();
    requestAnimationFrame(loop);
  };
  const observer = new IntersectionObserver(
    (entries) => {
      for (const { target, isIntersecting } of entries) {
        const elastic = all.find(({ host }) => host === target);
        if (elastic) elastic.visible = isIntersecting;
      }
      wake();
    },
    { rootMargin: "10% 0px" },
  );
  for (const { host } of all) observer.observe(host);

  addEventListener("scroll", wake, { passive: true });
  addEventListener("resize", wake);
  if (matchMedia("(hover: hover)").matches) {
    addEventListener(
      "pointermove",
      (event) => {
        pointer.x = event.clientX;
        pointer.y = event.clientY;
        wake();
      },
      { passive: true },
    );
  }
  addEventListener("xrpc:signal", () => {
    for (const elastic of all) if (elastic.visible) elastic.send();
    wake();
  });
}
