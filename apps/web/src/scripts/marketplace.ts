import { calm } from "./motion";

const GLIDE: KeyframeAnimationOptions = { duration: 480, easing: "cubic-bezier(0.65, 0, 0.2, 1)" };
const FADE: KeyframeAnimationOptions = { duration: 320, easing: "ease-out" };
const AWAY: Keyframe = { opacity: 0, scale: 0.94 };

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

  let running: Animation[] = [];
  let leaving: HTMLElement[] = [];
  const settle = () => {
    for (const animation of running) animation.cancel();
    for (const copy of leaving) copy.remove();
    running = [];
    leaving = [];
  };

  /**
   * Tiles that stay glide to their new place, the others come and go where they
   * are. The tiles never leave the layout, and their styles are not touched, so
   * the next choice can interrupt this at any moment.
   */
  const move = () => {
    const place = (tile: HTMLElement) => {
      const { left, top, width, height } = tile.getBoundingClientRect();
      const origin = grid.getBoundingClientRect();
      return { left: left - origin.left, top: top - origin.top, width, height };
    };
    const all = [...tiles, submit];
    // From outside of the screen, a tile would only rush through the picture.
    const before = new Map(
      all
        .filter((tile) => {
          const { top, bottom } = tile.getBoundingClientRect();
          return !tile.hidden && bottom > 0 && top < innerHeight;
        })
        .map((tile) => [tile, place(tile)]),
    );
    const height = grid.offsetHeight;
    settle();
    apply();

    // What follows the tiles moves along instead of jumping.
    running.push(
      grid.animate([{ height: `${height}px` }, { height: `${grid.offsetHeight}px` }], GLIDE),
    );
    for (const tile of all) {
      const old = before.get(tile);
      if (tile.hidden) {
        if (old) leaving.push(leave(tile, old));
      } else if (old) {
        const { left, top } = place(tile);
        const translate = `${old.left - left}px ${old.top - top}px`;
        running.push(tile.animate([{ translate }, { translate: "0px 0px" }], GLIDE));
      } else {
        running.push(tile.animate([AWAY, {}], FADE));
      }
    }
  };

  /** A copy that fades out while the tile itself is already gone. */
  const leave = (
    tile: HTMLElement,
    at: { left: number; top: number; width: number; height: number },
  ) => {
    const copy = tile.cloneNode(true) as HTMLElement;
    delete copy.dataset.id;
    copy.hidden = false;
    copy.inert = true;
    copy.style.position = "absolute";
    for (const side of ["left", "top", "width", "height"] as const) {
      copy.style[side] = `${at[side]}px`;
    }
    // Before the others, so that they glide over it.
    grid.prepend(copy);
    const animation = copy.animate([{}, AWAY], { ...FADE, fill: "forwards" });
    animation.onfinish = () => copy.remove();
    running.push(animation);
    return copy;
  };

  const update = () => {
    if (calm()) apply();
    else move();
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
