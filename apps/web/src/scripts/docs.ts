interface Pagefind {
  debouncedSearch(query: string): Promise<{ results: { data(): Promise<Page> }[] } | null>;
}

interface Page {
  url: string;
  excerpt: string;
  meta: { title?: string };
  sub_results: { url: string; title: string; excerpt: string }[];
}

export function startDocs() {
  addCopyButtons();
  markPosition();
  startSearch();
  const pages = document.querySelector<HTMLDetailsElement>("[data-pages]");
  const wide = matchMedia("(width >= 1000px)");
  const adapt = () => {
    if (pages) pages.open = wide.matches;
  };
  wide.addEventListener("change", adapt);
  adapt();
}

function addCopyButtons() {
  for (const block of document.querySelectorAll<HTMLElement>(".prose pre")) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = "Copy";
    button.addEventListener("click", async () => {
      await navigator.clipboard.writeText(block.querySelector("code")?.textContent ?? "");
      button.textContent = "Copied";
      setTimeout(() => {
        button.textContent = "Copy";
      }, 1400);
    });
    const frame = document.createElement("div");
    frame.className = "code";
    if (block.dataset.title) {
      const title = document.createElement("span");
      title.textContent = block.dataset.title;
      frame.append(title);
    }
    block.replaceWith(frame);
    frame.append(block, button);
  }
}

/** Marks the section that is being read in the table of contents. */
function markPosition() {
  const links = new Map(
    [...document.querySelectorAll<HTMLAnchorElement>("[data-contents] a")].map((link) => [
      decodeURIComponent(link.hash.slice(1)),
      link,
    ]),
  );
  if (!links.size) return;
  const observer = new IntersectionObserver(
    (entries) => {
      const entry = entries.find(({ isIntersecting }) => isIntersecting);
      if (!entry) return;
      for (const [id, link] of links) {
        if (id === entry.target.id) link.setAttribute("aria-current", "location");
        else link.removeAttribute("aria-current");
      }
    },
    { rootMargin: "-90px 0px -75% 0px" },
  );
  for (const id of links.keys()) {
    const heading = document.getElementById(id);
    if (heading) observer.observe(heading);
  }
}

function startSearch() {
  const dialog = document.querySelector<HTMLDialogElement>("[data-search]");
  const input = dialog?.querySelector("input");
  const list = dialog?.querySelector<HTMLElement>("[data-search-results]");
  const status = dialog?.querySelector<HTMLElement>("[data-search-status]");
  if (!dialog || !input || !list || !status) return;
  let engine: Promise<Pagefind> | undefined;

  const open = () => {
    dialog.showModal();
    input.select();
    // Written by Pagefind after the build, so the bundler must not look for it.
    const path = "/pagefind/pagefind.js";
    engine ??= import(/* @vite-ignore */ path);
  };
  document.querySelector("[data-search-open]")?.addEventListener("click", open);
  addEventListener("keydown", (event) => {
    const typing = (event.target as HTMLElement).closest("input, textarea, select");
    const shortcut = event.key === "/" || (event.key === "k" && (event.metaKey || event.ctrlKey));
    if (!shortcut || dialog.open || (typing && event.key === "/")) return;
    event.preventDefault();
    open();
  });
  dialog.addEventListener("click", (event) => {
    if (event.target === dialog) dialog.close();
  });

  input.addEventListener("input", async () => {
    const query = input.value.trim();
    if (!query) {
      list.replaceChildren();
      status.textContent = "";
      return;
    }
    try {
      const found = await (await engine)?.debouncedSearch(query);
      if (!found || input.value.trim() !== query) return;
      const pages = await Promise.all(found.results.slice(0, 6).map((result) => result.data()));
      const entries = pages.flatMap((page) => {
        const parts = page.sub_results.slice(0, 2);
        return parts.map((part) => ({ ...part, page: page.meta.title ?? "" }));
      });
      list.replaceChildren(...entries.map(showResult));
      status.textContent = entries.length ? "" : `Nothing about “${query}”`;
    } catch {
      status.textContent = "The search could not be loaded.";
    }
  });
  dialog.addEventListener("keydown", (event) => {
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    const stops = [input, ...list.querySelectorAll("a")];
    const at = stops.indexOf(document.activeElement as HTMLInputElement);
    stops[at + (event.key === "ArrowDown" ? 1 : -1)]?.focus();
    event.preventDefault();
  });
}

function showResult({
  url,
  title,
  excerpt,
  page,
}: {
  url: string;
  title: string;
  excerpt: string;
  page: string;
}) {
  const item = document.createElement("li");
  const link = document.createElement("a");
  link.href = url;
  const name = document.createElement("strong");
  name.textContent = title === page ? title : `${page}: ${title}`;
  const text = document.createElement("span");
  // Pagefind escapes the text and adds nothing but <mark>.
  text.innerHTML = excerpt;
  link.append(name, text);
  item.append(link);
  return item;
}
