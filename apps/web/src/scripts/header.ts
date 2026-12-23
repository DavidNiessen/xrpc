const tones = ["ink", "bone", "paper", "pulse"] as const;

/** Takes over the colours of the section behind it, hides on the way down and runs the menu. */
export function startHeader() {
  const header = document.querySelector<HTMLElement>("[data-header]");
  const toggle = document.querySelector<HTMLButtonElement>("[data-toggle]");
  const menu = document.querySelector<HTMLElement>("[data-menu]");
  if (!header || !toggle || !menu) return;
  let tone = tones.find((name) => header.classList.contains(name)) ?? "ink";
  const wear = (next: string) => {
    header.classList.remove(...tones);
    header.classList.add(next);
  };

  // Observes a line at the height of the header's text.
  const observer = new IntersectionObserver(
    (entries) => {
      for (const { isIntersecting, target } of entries) {
        if (!isIntersecting) continue;
        tone = (target as HTMLElement).dataset.tone as typeof tone;
        if (toggle.ariaExpanded !== "true") wear(tone);
      }
    },
    { rootMargin: "-36px 0px -99.9% 0px" },
  );
  for (const section of document.querySelectorAll("[data-tone]")) observer.observe(section);

  let before = scrollY;
  addEventListener(
    "scroll",
    () => {
      if (Math.abs(scrollY - before) < 6) return;
      header.toggleAttribute("data-hidden", scrollY > before && scrollY > 240);
      header.toggleAttribute("data-solid", scrollY > 24);
      before = scrollY;
    },
    { passive: true },
  );

  const setMenu = (open: boolean) => {
    toggle.ariaExpanded = String(open);
    menu.toggleAttribute("data-open", open);
    menu.inert = !open;
    document.documentElement.style.overflow = open ? "hidden" : "";
    wear(open ? "pulse" : tone);
  };
  toggle.addEventListener("click", () => setMenu(toggle.ariaExpanded !== "true"));
  addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || toggle.ariaExpanded !== "true") return;
    setMenu(false);
    toggle.focus();
  });
  matchMedia("(width >= 720px)").addEventListener("change", () => setMenu(false));
}
