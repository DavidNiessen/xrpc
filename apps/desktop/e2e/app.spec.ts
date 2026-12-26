import { expect, test } from "@playwright/test";

test.beforeEach(({ page }) => {
  page.on("pageerror", (error) => {
    throw error;
  });
});

test("the introduction leads to the first plugin", async ({ page }) => {
  await page.goto("?demo=first");
  await expect(page.getByRole("heading", { name: "Say it on your profile" })).toBeVisible();
  await page.getByRole("button", { name: "Next" }).click();
  await page.getByRole("button", { name: "Tidal" }).click();
  await expect(page.getByRole("button", { name: "Tidal" })).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "Next" }).click();
  await page.getByRole("button", { name: "Next" }).click();
  await page.getByRole("button", { name: /Pick a plugin/ }).click();
  await expect(page.getByRole("heading", { name: "Marketplace", level: 1 })).toBeVisible();
});

test("the introduction mentions Discord only when it is missing", async ({ page }) => {
  await page.goto("?demo=first&offline");
  await expect(page.getByText("Discord is not running.")).toBeVisible();
  await page.goto("?demo=first");
  await expect(page.getByRole("heading", { name: "Say it on your profile" })).toBeVisible();
  await page.waitForTimeout(2500);
  await expect(page.getByRole("dialog")).not.toContainText("Discord is");
});

test("a refused application leads to its cause", async ({ page }) => {
  await page.goto("?refused");
  await expect(page.getByRole("heading", { name: "This version is too old" })).toBeVisible();
  await page.getByRole("button", { name: "Look for a new version" }).click();
  await expect(page.getByRole("heading", { name: "Settings", level: 1 })).toBeVisible();

  await page.goto("?refused&application=123456789012345678");
  await expect(page.getByRole("heading", { name: "Unknown application" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Open settings" })).toBeVisible();
});

test("nothing is called on your profile without Discord", async ({ page }) => {
  await page.goto("?");
  await expect(page.getByText("On your profile", { exact: true })).toBeVisible();
  await page.goto("?#/plugins");
  await expect(page.locator(".on-air")).toBeVisible();

  await page.goto("?offline");
  await expect(page.getByText("Waits for Discord")).toBeVisible();
  await expect(page.getByText("On your profile", { exact: true })).toHaveCount(0);
  await page.goto("?offline#/plugins");
  await expect(page.getByText("Waits for Discord").first()).toBeVisible();
  await expect(page.locator(".on-air")).toHaveCount(0);
});

test("a presence can be written, seen, and deleted with a way back", async ({ page }) => {
  await page.goto("?#/presences");
  await page.getByRole("button", { name: "New", exact: true }).click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: /^Blank/ })
    .click();
  const line = page.getByLabel("First line");
  await line.fill("It is {weekday|up");
  await page.keyboard.press("Enter");
  await expect(line).toHaveValue("It is {weekday|upper}");
  await expect(page.locator(".xp-card, .now-stage").first()).toContainText(/It is [A-Z]+DAY/);

  const before = await page.locator(".split-item").count();
  await page.getByRole("button", { name: "More" }).click();
  await page.getByRole("menuitem", { name: "Delete" }).click();
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(page.locator(".split-item")).toHaveCount(before);
});

test("a plugin is installed only after its permissions were seen", async ({ page }) => {
  await page.goto("?#/marketplace");
  await page.getByRole("searchbox").fill("weather");
  await page
    .getByRole("link", { name: /Weather/ })
    .first()
    .click();
  await page.getByRole("button", { name: "Install" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("api.open-meteo.com");
  await dialog.getByRole("button", { name: "Install" }).click();
  await expect(page).toHaveURL(/#\/plugins\/dev\.xrpc\.weather/);
  await page.getByRole("link", { name: "Now" }).click();
  await expect(page.getByRole("main")).toContainText("Weather");
});

test("a plugin for a later version is not missing without a word", async ({ page }) => {
  await page.goto("?newer#/marketplace");
  await expect(page.getByRole("main")).toContainText("Aurora needs a newer version of xrpc.");
  await page.getByRole("button", { name: "Look for updates" }).click();
  await expect(page).toHaveURL(/#\/settings/);
});

test("the palette goes anywhere without the mouse", async ({ page }) => {
  await page.goto("?#/now");
  await expect(page.getByRole("heading", { name: "On air" })).toBeVisible();
  await page.keyboard.press("Control+k");
  await expect(page.getByRole("combobox", { name: "Search and commands" })).toBeFocused();
  await page.keyboard.type("appear");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { name: "Appearance", level: 1 })).toBeVisible();
});

test("the order can be changed with the keyboard", async ({ page }) => {
  await page.goto("?#/now");
  const names = () => page.locator(".queue-entry strong").allTextContents();
  await expect(page.locator(".queue-entry")).not.toHaveCount(0);
  const [first, second] = await names();
  await page.getByRole("button", { name: `${first}, position 1` }).focus();
  await page.keyboard.press("ArrowDown");
  await expect.poll(async () => (await names()).slice(0, 2)).toEqual([second, first]);
});

test("pausing empties the profile", async ({ page }) => {
  await page.goto("?#/now");
  const mark = page.locator(".title-brand .mark");
  await expect(mark).toHaveAttribute("data-live");
  await page.getByRole("main").getByRole("button", { name: "Pause" }).click();
  await expect(mark).not.toHaveAttribute("data-live");
  await expect(page.locator(".xp-card, .now-stage").first()).toContainText(
    "Nothing is shown right now",
  );
  await page.getByRole("main").getByRole("button", { name: "Go on" }).click();
  await expect(page.locator(".xp-card, .now-stage").first()).toContainText("Nights");
});

test("a look changes the whole app at once", async ({ page }) => {
  await page.goto("?#/appearance");
  const accent = () =>
    page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--x-accent"));
  const before = await accent();
  await page.getByRole("button", { name: "Orchid" }).click();
  await expect.poll(accent).not.toBe(before);
});

test("a style sheet of the user has the last word, until it is thrown out", async ({ page }) => {
  await page.goto("?#/appearance");
  const accent = () =>
    page.evaluate(() =>
      getComputedStyle(document.documentElement).getPropertyValue("--x-accent").trim(),
    );
  await expect(page.getByRole("heading", { name: "Appearance", level: 1 })).toBeVisible();
  const before = await accent();
  await page.getByLabel(/CSS/).fill(":root { --x-accent: #ffd400; }");
  await expect.poll(accent).toBe("#ffd400");
  await page.keyboard.press("Shift+F8");
  await expect.poll(accent).toBe(before);
});

test("a style sheet that reaches the web is not applied", async ({ page }) => {
  await page.goto("?#/appearance");
  const requests: string[] = [];
  page.on("request", (request) => requests.push(request.url()));
  await page
    .getByLabel("Your own CSS")
    .fill("body { background: \\75 rl(https://evil.example/a) }");
  await expect(page.getByText("Not applied")).toBeVisible();
  await page.waitForTimeout(800);
  expect(requests.filter((url) => url.includes("evil.example"))).toEqual([]);
});

test("a theme from a file asks before it brings its own CSS", async ({ page }) => {
  await page.goto("?#/appearance");
  const root = (name: string) =>
    page.evaluate(
      (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim(),
      name,
    );
  const theme = { mode: "dark", accent: "#00ff88", customCss: ":root { --mark: 1; }" };
  const load = async () => {
    const chooser = page.waitForEvent("filechooser");
    await page.getByRole("button", { name: /Import/ }).click();
    await (await chooser).setFiles({
      name: "theme.json",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify({ kind: "xrpc-theme", version: 1, theme })),
    });
  };
  const before = await root("--x-accent");
  await load();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("--mark: 1");
  expect(await root("--x-accent")).toBe(before);
  await dialog.getByRole("button", { name: "Without the CSS" }).click();
  await expect.poll(() => root("--x-accent")).not.toBe(before);
  expect(await root("--mark")).toBe("");
  await load();
  await dialog.getByRole("button", { name: "Take all of it" }).click();
  await expect.poll(() => root("--mark")).toBe("1");
});

test("a plugin from another place starts with nothing unless the user says so", async ({
  page,
}) => {
  await page.goto("?#/plugins");
  await page.getByRole("button", { name: "Add" }).click();
  await page.getByRole("menuitem", { name: "From a file" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("from another place: Official marketplace");
  await expect(dialog.getByRole("switch", { name: /Hand over/ })).not.toBeChecked();
});

test("a typed secret is never in the page", async ({ page }) => {
  await page.goto("?#/plugins/dev.xrpc.github/settings");
  const field = page.locator("input[type=password]").first();
  await field.pressSequentially("hunter2");
  await expect(field).toHaveValue("hunter2");
  expect(await page.content()).not.toContain("hunter2");
  await field.press("Enter");
  await expect(field).toHaveValue("");
  await expect(page.getByText("A value is saved")).toBeVisible();
});

for (const os of ["windows", "macos", "linux"]) {
  test(`the title bar belongs to ${os}`, async ({ page }) => {
    await page.goto(`?os=${os}#/now`);
    const close = page.getByRole("banner").getByRole("button", { name: "Close" });
    // macOS draws its own three lights.
    await expect(close).toHaveCount(os === "macos" ? 0 : 1);
  });
}

for (const [os, width] of [
  ["windows", 1120],
  ["windows", 560],
  ["linux", 1120],
  ["linux", 560],
] as const) {
  test(`pause stands in line with the window buttons on ${os} at ${width}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 740 });
    await page.goto(`?os=${os}#/now`);
    const buttons = page.getByRole("banner").locator(".title-button");
    await expect(buttons).toHaveCount(4);
    const row = () =>
      buttons.evaluateAll((all) =>
        all.map((button) => {
          const [box, icon] = [button, button.firstElementChild as Element].map((element) =>
            element.getBoundingClientRect(),
          ) as [DOMRect, DOMRect];
          const middle = icon.y + icon.height / 2;
          return { x: box.x, y: middle, size: [box.width, box.height, icon.width, icon.height] };
        }),
      );
    const check = async () => {
      const [first, ...rest] = await row();
      const step = (rest[0]?.x ?? 0) - (first?.x ?? 0);
      const bar = await page.getByRole("banner").boundingBox();
      expect(first?.y).toBeCloseTo((bar?.height ?? 0) / 2, 0);
      rest.forEach((button, at) => {
        expect(button.y).toBe(first?.y);
        expect(button.size).toEqual(first?.size);
        expect(button.x - (first?.x ?? 0)).toBeCloseTo(step * (at + 1), 1);
      });
    };
    await check();
    await page.getByRole("button", { name: "Pause: show nothing for now" }).first().click();
    await check();
  });
}

test("Windows knows where the maximise button is, from the first moment on", async ({ page }) => {
  const matches = async () => {
    const box = await page.getByRole("button", { name: "Maximise" }).boundingBox();
    const area = [box?.x, box?.y, box?.width, box?.height].join();
    await expect(page.locator("html")).toHaveAttribute("data-maximize-area", area);
    expect(box?.width).toBe(46);
  };
  await page.goto("?os=windows#/now");
  await matches();
  await page.setViewportSize({ width: 800, height: 600 });
  await matches();
});

for (const width of [1120, 400]) {
  test(`a message keeps its shape while it goes at ${width}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 740 });
    await page.goto("?#/presences/bread");
    await page.getByRole("button", { name: "More" }).click();
    await page.getByRole("menuitem", { name: "Delete" }).click();
    const toast = page.locator(".toast");
    await expect.poll(() => toast.evaluate((it) => getComputedStyle(it).opacity)).toBe("1");
    const [before, after] = await toast.evaluate(async (it: HTMLElement) => {
      const size = () => [it.offsetWidth, it.offsetHeight];
      const start = size();
      it.querySelector<HTMLElement>(".toast-close")?.click();
      // It is taken out of the list right away and fades for a while after that.
      while (!it.dataset.motionPopId) await new Promise(requestAnimationFrame);
      return [start, size()];
    });
    expect(after).toEqual(before);
  });
}

test("a plugin opens at its top, and the list stays where it was", async ({ page }) => {
  await page.setViewportSize({ width: 1120, height: 500 });
  await page.goto("?#/marketplace");
  const link = page.getByRole("link", { name: /Weather/ }).first();
  await link.scrollIntoViewIfNeeded();
  const top = () => page.locator(".main").evaluate((main) => main.scrollTop);
  await expect.poll(top).toBeGreaterThan(100);
  const before = await top();
  await link.click();
  await expect(page.getByRole("heading", { name: "Weather", level: 1 })).toBeVisible();
  expect(await top()).toBe(0);
  await page.getByRole("button", { name: "Marketplace" }).click();
  await expect(link).toBeVisible();
  expect(await top()).toBeCloseTo(before, -1);
});

test("the search has a name without its text", async ({ page }) => {
  await page.setViewportSize({ width: 400, height: 740 });
  await page.goto("?#/now");
  await page.getByRole("button", { name: "Search and commands" }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
});

test("the log can be opened and left again", async ({ page }) => {
  await page.goto("?#/plugins/dev.xrpc.apple-music/log");
  await expect(page.locator(".log")).toBeVisible();
  await page.getByRole("tab", { name: "About" }).click();
  await expect(page.getByRole("tabpanel")).toBeVisible();
  await page.getByRole("link", { name: "Settings" }).first().click();
  await expect(page.getByRole("heading", { name: "Settings", level: 1 })).toBeVisible();
});

test("the backdrop comes to rest when nobody is there", async ({ page }) => {
  await page.clock.install();
  await page.goto("/");
  await page.clock.runFor(1000);
  const picture = () =>
    page.locator("canvas.signal").evaluate((canvas: HTMLCanvasElement) => canvas.toDataURL());
  const moves = async () => {
    const before = await picture();
    await page.clock.runFor(500);
    return (await picture()) !== before;
  };
  expect(await moves()).toBe(true);
  await page.clock.runFor(12_000);
  expect(await moves()).toBe(false);
  await page.mouse.move(300, 300);
  await page.clock.runFor(500);
  expect(await moves()).toBe(true);
});

test("a backup from a later version says that something is missing", async ({ page }) => {
  await page.goto("?#/settings");
  for (const config of [{}, { later: 1 }]) {
    const chooser = page.waitForEvent("filechooser");
    await page.getByRole("button", { name: "Restore" }).click();
    await (await chooser).setFiles({
      name: "backup.json",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify({ kind: "xrpc-backup", version: 1, config })),
    });
    await page.getByRole("dialog").getByRole("button", { name: "Restore" }).click();
    const message = page.locator(".toast").last();
    await expect(message).toContainText("Restored.");
    if ("later" in config) await expect(message).toContainText("newer version");
    else await expect(message).not.toContainText("newer version");
  }
});
