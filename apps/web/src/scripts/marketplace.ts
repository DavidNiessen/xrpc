import { gsap } from "gsap";
import { Flip } from "gsap/Flip";
import { calm } from "./motion";

gsap.registerPlugin(Flip);

const order: Record<string, (a: DOMStringMap, b: DOMStringMap) => number> = {
  name: (a, b) => (a.name ?? "").localeCompare(b.name ?? ""),
  date: (a, b) => (b.date ?? "").localeCompare(a.date ?? ""),
  hue: (a, b) => Number(a.hue) - Number(b.hue),
};

/** Filters the tiles that are already on the page. The address keeps the choice. */
export function startMarketplace() {
  const form = document.querySelector<HTMLFormElement>("[data-filter]");
  const grid = document.querySelector<HTMLElement>("[data-grid]");
  const submit = document.querySelector<HTMLElement>("[data-submit]");
  const empty = document.querySelector<HTMLElement>("[data-empty]");
  const count = document.querySelector<HTMLElement>("[data-count]");
  if (!form || !grid || !submit || !empty || !count) return;
  const tiles = [...grid.querySelectorAll<HTMLElement>("[data-id]")];
  const fields = form.elements as typeof form.elements & {
    q: HTMLInputElement;
    category: RadioNodeList;
    sort: HTMLSelectElement;
  };

  const apply = () => {
    const words = fields.q.value.toLowerCase().split(/\s+/).filter(Boolean);
    const category = fields.category.value;
    let shown = 0;
    for (const tile of tiles) {
      const { text = "", categories = "" } = tile.dataset;
      const fits =
        (!category || categories.split(" ").includes(category)) &&
        words.every((word) => text.includes(word));
      tile.hidden = !fits;
      if (fits) shown++;
    }
    const compare = order[fields.sort.value];
    if (compare) tiles.sort((a, b) => compare(a.dataset, b.dataset));
    grid.append(...tiles, submit);
    empty.hidden = shown > 0;
    count.textContent = `${shown} ${shown === 1 ? "plugin" : "plugins"}`;
  };

  const update = () => {
    if (calm()) apply();
    else {
      const state = Flip.getState([...tiles, submit]);
      apply();
      Flip.from(state, {
        duration: 0.55,
        ease: "power3.inOut",
        absolute: true,
        onEnter: (elements) =>
          gsap.fromTo(
            elements,
            { opacity: 0, scale: 0.9 },
            { opacity: 1, scale: 1, duration: 0.4 },
          ),
        onLeave: (elements) => gsap.to(elements, { opacity: 0, scale: 0.9, duration: 0.25 }),
      });
    }
    const query = new URLSearchParams();
    for (const name of ["q", "category", "sort"] as const) {
      const { value } = fields[name];
      if (value && value !== "name") query.set(name, value);
    }
    history.replaceState(null, "", query.size ? `?${query}` : location.pathname);
  };

  const query = new URLSearchParams(location.search);
  if (query.size) {
    fields.q.value = query.get("q") ?? "";
    fields.category.value = query.get("category") ?? "";
    fields.sort.value = query.get("sort") ?? "name";
    apply();
  }
  form.addEventListener("input", update);
  form.addEventListener("submit", (event) => event.preventDefault());
}
