// Only called by published_consumer.py against its verified disposable Lite install.
const assert = require("node:assert/strict");
const { isDeepStrictEqual } = require("node:util");
const { chromium } = require("playwright-core");

const [port, phase] = process.argv.slice(2);
assert.match(port, /^[0-9]{1,5}$/);
assert.ok(phase === "save" || /^[0-9a-f-]{36}$/.test(phase));
const origin = `http://127.0.0.1:${port}`;
const role = "Sample Platform Engineer";
const csv = `5/12/2026,Engineering,${role},Example Robotics,Tools,https://robotics.example/jobs/platform/`;
let step = "launching Chromium";

// Observe the application's own requests. A rendered card alone cannot prove persistence.
async function result(page, path, act, query = {}) {
  const [response] = await Promise.all([
    page.waitForResponse((r) => {
      const url = new URL(r.url());
      return url.origin === origin && url.pathname === path &&
        Object.entries(query).every(([key, value]) => url.searchParams.get(key) === value);
    }),
    act(),
  ]);
  assert.equal(response.status(), 200);
  return response.json();
}

async function check(browser, locale, width, savedLabel) {
  const mobile = width < 600;
  const context = await browser.newContext({
    viewport: { width, height: 844 }, isMobile: mobile, hasTouch: mobile, serviceWorkers: "block",
  });
  let allowedWrite;
  let errors = 0;
  await context.route("**/*", (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin === origin) {
      if (["GET", "HEAD"].includes(request.method())) return route.continue();
      if (request.method() === "POST" && url.pathname === allowedWrite?.path &&
          isDeepStrictEqual(request.postDataJSON(), allowedWrite.body)) {
        allowedWrite = null;
        return route.continue();
      }
    }
    errors++;
    return route.abort();
  });
  const page = await context.newPage();
  page.setDefaultTimeout(30000);
  page.on("pageerror", () => { errors++; });
  if (phase === "save") {
    step = "opening first-run setup";
    await page.goto(origin);
    // The home page redirects only after the initial onboarding request resolves.
    await page.locator("#onboarding-heading").waitFor();
    step = "importing the fictional CSV via Settings and Sources";
    await page.getByRole("link", { name: "Settings", exact: true }).click();
    await page.getByRole("tab", { name: "Sources", exact: true }).click();
    await page.getByLabel(/Paste Airtable CSV/).fill(csv);
    allowedWrite = { path: "/api/ingest/airtable-csv", body: { csv } };
    const report = await result(page, allowedWrite.path, () =>
      page.getByRole("button", { name: "Import from Airtable", exact: true }).click());
    assert.equal(report.accepted, 1);
    assert.equal(report.requests_made, 0);
    assert.deepEqual(report.failures, []);
    await page.getByTestId("airtable-csv-result").filter({ hasText: /Collected: 1/ }).waitFor();
    await page.getByRole("link", { name: "Jobs", exact: true }).click();
  } else {
    step = `opening Jobs in ${locale} after restart`;
    await page.goto(origin + (locale === "en" ? "" : "/" + locale) + "/jobs");
  }

  step = `searching Jobs in ${locale}`;
  const main = page.getByRole("main");
  const title = main.getByRole("button", { name: role, exact: true });
  const search = main.getByRole("searchbox");
  await title.waitFor();
  await search.fill("Platform");
  const query = { q: "Platform" };
  const matches = await result(page, "/api/jobs", () => search.press("Enter"), query);
  assert.equal(matches.total, 1);
  const job = matches.items[0];
  assert.equal(job.title, role);
  assert.equal(job.source, "airtable");
  if (phase === "save") {
    step = "saving the open job from the drawer";
    assert.equal(job.action, "open");
    await title.press("Enter");
    const drawer = page.getByTestId("job-drawer");
    allowedWrite = {
      path: "/api/jobs/actions",
      body: { action: "saved", selection: { kind: "ids", ids: [job.id] } },
    };
    const saved = await result(page, allowedWrite.path, () =>
      drawer.getByRole("button", { name: "Save", exact: true }).click());
    assert.equal(saved.affected, 1);
    await drawer.getByRole("button", { name: "Save", exact: true, pressed: true }).waitFor();
    await page.keyboard.press("Escape");
    await title.and(page.locator(":focus")).waitFor();
  } else {
    assert.equal(job.id, phase);
  }

  const tab = main.getByRole("tab", { name: savedLabel, exact: true });
  const actions = [() => mobile ? tab.tap() : tab.click(), () => page.reload()];
  for (const [index, act] of actions.entries()) {
    step = `checking Saved in ${locale} ${index ? "after" : "before"} reload`;
    const saved = await result(page, "/api/jobs", act, { ...query, action: "saved", archived: "false" });
    assert.equal(saved.total, 1);
    assert.equal(saved.items[0].id, job.id);
    assert.equal(saved.items[0].action, "saved");
    assert.equal(saved.items[0].archived, false);
    await title.waitFor();
    assert.equal(await tab.getAttribute("aria-selected"), "true");
    assert.equal(await search.inputValue(), query.q);
    assert.equal(await page.locator("html").getAttribute("dir"), locale === "he" ? "rtl" : "ltr");
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  }
  await context.close();
  assert.equal(errors, 0);
  return job.id;
}

async function run() {
  const browser = await chromium.launch({ args: ["--disable-gpu"] });
  try {
    const id = await check(browser, "en", 1360, "Saved");
    if (phase !== "save") {
      await check(browser, "ru", 390, "Сохранённые");
      await check(browser, "he", 360, "משרות שמורות");
    }
    console.log(id);
  } finally {
    await browser.close();
  }
}

run().catch(() => {
  // Do not print page data, response bodies or tokens to Actions.
  console.error(`Published browser check failed while ${step}`);
  process.exitCode = 1;
});
