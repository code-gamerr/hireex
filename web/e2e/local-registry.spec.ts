import { expect, test, type Page } from "@playwright/test";

import copy from "../messages/lanes/local-registry.json";
import hebrew from "../messages/he.json";

async function mockWorkspace(page: Page, baseURL: string, mode: "local" | "demo" | "unknown",
    waitForDemoStatus?: Promise<void>) {
  const origin = new URL(baseURL).origin;
  const mutations: { method: string; path: string; body: unknown }[] = [];
  const settings = {
    sources: { greenhouse: false }, source_boards: { greenhouse: ["fictional-retained"] },
    dedup_threshold: 0.97, auto_pipeline: false,
  };
  const get: Record<string, unknown> = {
    "/api/settings": settings,
    "/api/account": { id: "synthetic", role: "owner" },
    "/api/llm/settings": { provider: "none", reasoning: "off", num_ctx: 512, api_key_configured: false },
    "/api/sources": [{ id: "greenhouse", label: "Greenhouse", available: true, enabled: false,
      board_kind: "slug", slug_pattern: "[A-Za-z0-9][A-Za-z0-9_-]{0,63}" }],
    "/api/settings/pack-subscription": null,
    "/api/onboarding/draft": { initialized: true, ready: true, needs_onboarding: false,
      sample_data: false, sample_profile: null, draft: null, recovery: [], profile: null,
      profile_version: null, settings: {} },
  };
  await page.route("**/*", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== origin) return route.abort();
    if (!url.pathname.startsWith("/api/")) return route.continue();
    if (request.method() !== "GET") {
      const body = request.postDataJSON();
      mutations.push({ method: request.method(), path: url.pathname, body });
      return url.pathname === "/api/settings" && request.method() === "PUT"
        ? route.fulfill({ json: { ...settings, source_boards: body.source_boards } })
        : route.abort();
    }
    if (url.pathname === "/api/demo/status") {
      await waitForDemoStatus;
      return mode === "demo" ? route.fulfill({ json: { available: true } })
        : route.fulfill({ status: mode === "local" ? 404 : 503, json: {} });
    }
    if (mode === "demo" && ["/api/account", "/api/onboarding/draft"].includes(url.pathname)) {
      return route.fulfill({ status: 401, json: {} });
    }
    return Object.hasOwn(get, url.pathname) ? route.fulfill({ json: get[url.pathname] })
      : route.fulfill({ status: 404, json: {} });
  });
  return mutations;
}

test("Settings reads locally and saves only an explicit board draft", async ({ page, baseURL }) => {
  const mutations = await mockWorkspace(page, baseURL!, "local");
  await page.goto("/settings");
  await page.getByRole("tab", { name: "Sources" }).click();
  const panel = page.getByRole("group", { name: copy.en.title });
  const file = panel.getByLabel(copy.en.file);
  const payload = { format: "hireex.local-registry.v1", entries: [{
    name: "Fictional Browser Board", provider: "greenhouse", region: "us",
    board: "fictional-browser", kind: "candidate",
  }] };
  const data = { name: "fixture.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(payload)) };
  await file.setInputFiles(data);
  const row = panel.getByRole("checkbox", { name: /Fictional Browser Board/ });
  await expect(row).not.toBeChecked();
  await panel.getByRole("searchbox").fill("fictional-browser");
  await row.check();
  await panel.getByRole("button", { name: copy.en.disconnect }).click();
  await expect(row).toHaveCount(0);
  expect(mutations).toEqual([]);
  await file.setInputFiles(data);
  await expect(row).not.toBeChecked();
  await row.check();
  await panel.getByRole("button", { name: "Add to settings draft (1)" }).click();
  const provider = page.locator("#source-greenhouse");
  await expect(provider).not.toBeChecked();
  await expect(page.locator("#boards-greenhouse")).toHaveValue("fictional-retained, fictional-browser");
  expect(mutations).toEqual([]);
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect.poll(() => mutations).toEqual([{ method: "PUT", path: "/api/settings", body: {
    source_boards: { greenhouse: ["fictional-retained", "fictional-browser"] },
    source_board_baseline: { greenhouse: ["fictional-retained"] },
  } }]);
  await expect(provider).not.toBeChecked();
});

test("pending and unknown modes admit neither catalog nor signed-pack files", async ({ page, baseURL }) => {
  let resolveStatus!: () => void;
  const heldStatus = new Promise<void>((resolve) => { resolveStatus = resolve; });
  const mutations = await mockWorkspace(page, baseURL!, "unknown", heldStatus);
  try {
    await page.goto("/settings");
    await page.getByRole("tab", { name: "Sources" }).click();
    await expect(page.getByText(copy.en.checking)).toBeVisible();
    await expect(page.locator('input[type="file"]')).toHaveCount(0);
    resolveStatus();
    await expect(page.getByText(copy.en.unknown)).toBeVisible();
    await expect(page.locator('input[type="file"]')).toHaveCount(0);
    expect(mutations).toEqual([]);
  } finally {
    resolveStatus();
  }
});

test.describe("Disconnect focus at 390px", () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

  for (const locale of ["en", "he"] as const) {
    for (const state of ["ready", "loading"] as const) {
      test(`${locale} ${state} returns keyboard focus to the local catalog picker`, async ({ page, baseURL }) => {
        const mutations = await mockWorkspace(page, baseURL!, "local");
        const chooserEvents: unknown[] = [];
        page.on("filechooser", (event) => chooserEvents.push(event));
        if (state === "loading") {
          await page.addInitScript(() => {
            const read = FileReader.prototype.readAsArrayBuffer;
            const abort = FileReader.prototype.abort;
            const held: FileReader[] = [];
            let cancelled = false;
            FileReader.prototype.readAsArrayBuffer = function (file) {
              if (file instanceof File && file.name === "held-fixture.json") held.push(this);
              else read.call(this, file);
            };
            FileReader.prototype.abort = function () {
              if (held.includes(this)) cancelled = true;
              return abort.call(this);
            };
            document.addEventListener("x166-late-load", () => {
              const reader = held[0];
              if (cancelled && reader) {
                document.documentElement.dataset.x166Cancelled = "true";
                reader.dispatchEvent(new ProgressEvent("load"));
              }
            });
          });
        }
        await page.goto(locale === "he" ? "/he/settings" : "/settings");
        const sources = locale === "he" ? hebrew["settings.tabSources"] : "Sources";
        await page.getByRole("tab", { name: sources, exact: true }).click();
        const panel = page.getByRole("group", { name: copy[locale].title });
        const picker = panel.getByLabel(copy[locale].file);
        await picker.setInputFiles({
          name: state === "loading" ? "held-fixture.json" : "fixture.json",
          mimeType: "application/json",
          buffer: Buffer.from(JSON.stringify({ format: "hireex.local-registry.v1", entries: [{
            name: "Fictional Keyboard Board", provider: "greenhouse", region: "us",
            board: "fictional-keyboard", kind: "candidate",
          }] })),
        });
        await expect(panel.getByText(state === "loading" ? copy[locale].loading : "Fictional Keyboard Board", { exact: true })).toBeVisible();
        await picker.focus();
        await page.keyboard.press("Tab");
        const disconnect = panel.getByRole("button", { name: copy[locale].disconnect });
        await expect(disconnect).toBeFocused();
        await page.keyboard.press(state === "ready" ? "Enter" : "Space");
        await expect(disconnect).toHaveCount(0);
        await expect(picker).toBeFocused({ timeout: 1500 });
        if (state === "loading") {
          await page.evaluate(() => document.dispatchEvent(new Event("x166-late-load")));
          await expect(page.locator("html")).toHaveAttribute("data-x166-cancelled", "true");
          await expect(panel.getByRole("alert")).toHaveCount(0);
          await expect(picker).toBeFocused();
        }
        await expect(panel.getByRole("searchbox")).toHaveCount(0);
        expect(chooserEvents).toEqual([]);
        expect(mutations).toEqual([]);
      });
    }
  }
});

test.describe("mobile demo", () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

  test("Hebrew demo lands on a read-only, searchable fictional catalog", async ({ page, baseURL }) => {
    const mutations = await mockWorkspace(page, baseURL!, "demo");
    await page.goto("/he");
    const panel = page.getByRole("group", { name: copy.he.title });
    await expect(panel.getByText(copy.he.demo)).toBeVisible();
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    await expect(panel.locator('input[type="file"], input[type="checkbox"], a')).toHaveCount(0);
    await panel.getByRole("searchbox", { name: copy.he.search }).fill("maple");
    await expect(panel.getByText("Fictional Maple")).toBeVisible();
    await expect(panel.getByText("Fictional Juniper")).toHaveCount(0);
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    expect(mutations).toEqual([]);
  });
});
