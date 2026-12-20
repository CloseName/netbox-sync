import { test, expect } from "./operation-fixture";
import { source, diagnostics, run, runId } from "../tests/fixtures.mjs";
const digest = "a".repeat(64);
const row = (action: string, extra: any = {}) => ({
  action,
  object_kind: "virtualization.virtual_machines",
  external_id: "vm-1",
  name: "vm-app-01",
  reason: "Managed fields differ",
  reason_code: "GUARDED_EXECUTOR_ACTION",
  matched_object_id: 1,
  before: [["memory", 4096]],
  after: [["memory", 8192]],
  ...extra,
});
const plan = (items: any[] = []) => ({
  source_instance: "source-1",
  source_type: "proxmox",
  source_fingerprint: "s",
  target_fingerprint: "t",
  provider_fingerprint: "p",
  netbox_fingerprint: "n",
  schema_version: 1,
  planner_version: "web-5a-1",
  digest,
  apply_allowed: !items.some((i) => i.action === "BLOCKED"),
  items,
});
const retention = row("RETAIN_ONLY", {
  object_kind: "source",
  name: "Source 001",
  reason: "Objects missing from discovery are retained in NetBox.",
  before: [],
  after: [],
});

test('observation-only plan cannot open confirmation or submit sync', async ({page})=>{
  const hardware={version:1,source:'esxi',status:'collected',identifiers:[],conflicts:[],observed_at:'2026-10-22T10:00:00Z'};
  const value=plan([row('UPDATE', {object_kind:'dcim.devices',name:'HOST',
    before:[['custom_fields',{hardware_identity:hardware}]],
    after:[['custom_fields',{hardware_identity:{...hardware,observed_at:'<fresh-collection-time>'}}]],
  }),retention]);
  const writes=await fixture(page,value);
  await build(page);
  const summary=page.locator('.plan-review .sync-summary');
  await expect(summary.locator('div').filter({has:page.locator('dt',{hasText:'Unique changed objects'})}).locator('dd')).toHaveText('0');
  await expect(summary.locator('div').filter({has:page.locator('dt',{hasText:'Update operations'})}).locator('dd')).toHaveText('0');
  await expect(summary.locator('div').filter({has:page.locator('dt',{hasText:'Observation time updates'})}).locator('dd')).toHaveText('1');
  await expect(page.locator('.plan-row')).toHaveCount(0);
  await page.getByRole('button',{name:'Show observation time updates',exact:true}).click();
  await expect(page.locator('.plan-row')).toHaveCount(1);
  await expect(page.getByText('Only hardware observation time differs; hardware content is unchanged.',{exact:true})).toBeVisible();
  await expect(page.getByRole('button',{name:'Review and confirm sync',exact:true})).toBeDisabled();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(writes.filter(w=>w.path.endsWith('/sync')||w.path.endsWith('/sync-confirmations'))).toEqual([]);
  expect(value.items[0].action).toBe('UPDATE');

});

test('content changes still permit sync with observation refreshes in the same plan', async ({page})=>{
  const hardware={version:1,source:'proxmox',status:'unsupported_api',observed_at:'2026-10-22T10:00:00Z'};
  const refresh=row('UPDATE',{object_kind:'dcim.devices',name:'HOST',
    before:[['custom_fields',{hardware_identity:hardware}]],
    after:[['custom_fields',{hardware_identity:{...hardware,observed_at:'<fresh-collection-time>'}}]],
  });
  const value=plan([row('UPDATE'),refresh,retention]);
  const canonical=JSON.stringify(value);
  const writes=await fixture(page,value);
  await build(page);
  await confirm(page);
  await expect.poll(()=>writes.filter(w=>w.path.endsWith('/sync')).length).toBe(1);
  expect(writes.find(w=>w.path.endsWith('/sync-confirmations')).body.plan_digest).toBe(digest);
  expect(writes.find(w=>w.path.endsWith('/sync')).body.confirmation_token).toBe('b'.repeat(64));
  expect(JSON.stringify(value)).toBe(canonical);
});

test('recreated VM shows retained record link and leaves other changes applicable', async ({page})=>{
  await fixture(page, plan([row('UPDATE'), row('REVIEW_REQUIRED', {
    object_kind:'vm', name:'Replacement VM', external_id:'new-uuid',
    reason_code:'VM_RECREATED_NAME', matched_object_id:null,
    before:[['matching_candidates',[{id:1441,name:'Previous VM',url:'https://netbox.example/virtualization/virtual-machines/1441/',external_ids:['old-uuid']}]]], after:[],
  }),retention]));
  await build(page);
  await page.getByRole('button',{name:'All',exact:true}).click();
  await page.getByText('Replacement VM',{exact:true}).click();
  await expect(page.getByRole('link',{name:'Previous VM (#1441)'})).toHaveAttribute('href','https://netbox.example/virtualization/virtual-machines/1441/');
  await expect(page.getByText('old-uuid',{exact:true})).toBeVisible();
  await expect(page.getByText(/Give the new VM a unique name in the hypervisor/)).toBeVisible();
  await expect(page.getByRole('button',{name:'Review and confirm sync',exact:true})).toBeEnabled();
});
test('recreated VM replacement shows preserved card and both UUIDs', async ({page})=>{
  await fixture(page, plan([row('UPDATE', {
    name:'Recreated VM', external_id:'new-generation', reason_code:'VM_GENERATION_REPLACE', matched_object_id:1441,
    before:[['replacement_evidence',{old_identity:{external_id:'old-generation'},children:[]}],
      ['replacement_card_url','https://netbox.example/virtualization/virtual-machines/1441/']],
    after:[['name','Recreated VM']],
  }),retention]));
  await build(page);
  await page.locator('summary').getByText('Recreated VM',{exact:true}).click();
  await expect(page.getByRole('link',{name:'Recreated VM (#1441)'})).toHaveAttribute('href','https://netbox.example/virtualization/virtual-machines/1441/');
  await expect(page.getByText('old-generation',{exact:true})).toBeVisible();
  await expect(page.getByText('new-generation',{exact:true}).first()).toBeVisible();
  await expect(page.getByText(/IPs and external bindings are not transferred/)).toBeVisible();
  await expect(page.getByRole('button',{name:'Review and confirm sync',exact:true})).toBeEnabled();
});
const nav = (page, name) =>
  page
    .getByRole("navigation", { name: "Source sections" })
    .getByRole("link", { name, exact: true });
async function fixture(page, value = plan([row("UPDATE"), retention])) {
  const sources = [source(), { ...source(2), enabled: true }],
    data = diagnostics(sources);
  const writes: any[] = [];
  await page.route("**/api/v1/**", async (route) => {
    const req = route.request(),
      path = new URL(req.url()).pathname;
    if (req.method() !== "GET") writes.push({ path, body: req.postDataJSON() });
    if (path.endsWith("/operations/plan"))
      return route.fulfill({
        json: { ...value, source_instance: path.split("/")[4] },
      });
    if (path.endsWith("/sync-confirmations"))
      return route.fulfill({ json: { confirmation_token: "b".repeat(64) } });
    if (path.endsWith("/sync"))
      return route.fulfill({
        json: { status: "SUCCEEDED", plan_digest: digest, run_id: runId },
      });
    if (path.endsWith("/discovery"))
      return route.fulfill({
        json: {
          source_instance: path.split("/")[4],
          source_type: "proxmox",
          site_slug: "dc1",
          cluster_name: "Cluster 1",
          items: [
            {
              object_kind: "qemu",
              external_id: "vm-1",
              name: "VM inspection",
              classification: "REVIEW_REQUIRED",
              reason: "Unowned match",
              reason_code: "OWNERSHIP_REVIEW",
              future_action: "review",
              matched_object_id: 1,
              matched_object_name: "Existing VM",
            },
          ],
        },
      });
    if (path === "/api/v1/sources") return route.fulfill({ json: { sources } });
    if (path === "/api/v1/diagnostics") return route.fulfill({ json: data });
    if (path === "/api/v1/runs")
      return route.fulfill({ json: { runs: [run()], next_cursor: null } });
    if (path.startsWith("/api/v1/runs/")) return route.fulfill({ json: run() });
    if (path.endsWith("/schedule"))
      return route.fulfill({
        json: {
          source_instance: path.split("/")[4],
          sync_enabled: true,
          sync_interval_seconds: 600,
          scheduler_state: "WAITING",
          last_scheduled_run_at: null,
          next_expected_at: null,
        },
      });
    const found = sources.find(
      (s) => path === "/api/v1/sources/" + s.source_instance,
    );
    return route.fulfill({ status: found ? 200 : 404, json: found ?? {} });
  });
  await page.goto("/sources/source-1/sync");
  return writes;
}
async function build(page) {
  await page.getByRole("button", { name: "Build plan", exact: true }).click();
  await expect(page.getByText("Plan ready for review.")).toBeVisible();
}
async function confirm(page) {
  await page.getByRole("button", { name: "Review and confirm sync" }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page
    .getByRole("button", { name: "Sync to NetBox", exact: true })
    .click();
}
test("empty and independent discovery pending/result", async ({ page }) => {
  const writes = await fixture(page);
  await expect(page.getByText("No plan yet")).toBeVisible();
  await page.screenshot({ path: "test-results/ui3-empty.png", fullPage: true });
  let release: any;
  await page.route("**/api/v1/sources/source-1/operations/discovery", async (route) => {
    await new Promise((resolve) => (release = resolve));
    await route.fallback();
  });
  await page
    .getByRole("button", { name: "Run discovery", exact: true })
    .click();
  await expect(page.getByText(/Run discovery.*Operation in progress/)).toBeVisible();
  await page.screenshot({
    path: "test-results/ui3-discovery-pending.png",
    fullPage: true,
  });
  release();
  await expect(page.getByText(/Discovery received/)).toBeVisible();
  await page.getByText("VM inspection", { exact: true }).click();
  await expect(page.getByText("NetBox match: Existing VM")).toBeVisible();
  await page.screenshot({
    path: "test-results/ui3-discovery-result.png",
    fullPage: true,
  });
  expect(writes.filter((w) => w.path.endsWith("/operations/plan"))).toHaveLength(0);
  await build(page);
});
test("mixed operation counts, default filters and exact two-way diff", async ({
  page,
}) => {
  await fixture(
    page,
    plan([
      row("CREATE", {
        name: "new-vm",
        before: [],
        after: [["name", "new-vm"]],
      }),
      row("UPDATE"),
      row("REVIEW_REQUIRED", {
        name: "needs-review",
        before: [],
        after: [],
        reason: "Foreign ownership requires review",
      }),
      retention,
      ...Array.from({ length: 105 }, (_, i) =>
        row("NO_CHANGE", { name: "unchanged-" + i, before: [], after: [] }),
      ),
    ]),
  );
  await build(page);
  await expect(
    page.getByRole("button", { name: "Changes", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByText("unchanged-0", { exact: true })).toHaveCount(0);
  await expect(page.locator(".sync-summary").first()).toContainText(
    "Unchanged rows105",
  );
  await page.getByText("vm-app-01", { exact: true }).click();
  await expect(
    page.getByRole("table", { name: "Managed fields for vm-app-01" }),
  ).toContainText("4096");
  await expect(
    page.getByRole("table", { name: "Managed fields for vm-app-01" }),
  ).toContainText("8192");
  await page.screenshot({ path: "test-results/ui3-mixed.png", fullPage: true });
  await page.getByRole("button", { name: "Attention", exact: true }).click();
  await expect(page.getByText("needs-review", { exact: true })).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Review and confirm sync" }),
  ).toBeEnabled();
  await page.getByRole("button", { name: "All", exact: true }).click();
  await page
    .getByRole("combobox", { name: "Action", exact: true })
    .selectOption("NO_CHANGE");
  await expect(
    page.getByText("1–50 of 105"),
  ).toBeVisible();
  await page.screenshot({
    path: "test-results/ui3-unchanged.png",
    fullPage: true,
  });
  await page.getByRole("button", { name: "Next",exact:true }).click();
  await expect(
    page.getByText("51–100 of 105"),
  ).toBeVisible();
});
test("blocked defaults to Attention and never opens confirmation", async ({
  page,
}) => {
  const writes = await fixture(
    page,
    plan([
      row("BLOCKED", { reason: "Foreign IP ownership", name: "blocked-vm" }),
      retention,
    ]),
  );
  await page.getByRole('button',{name:'Build plan',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Review plan',exact:true})).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Attention", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  await expect(
    page.getByRole("button", { name: "Review and confirm sync" }),
  ).toBeDisabled();
  await page.getByText("blocked-vm", { exact: true }).click();
  await page.screenshot({
    path: "test-results/ui3-blocked.png",
    fullPage: true,
  });
  expect(
    writes.filter((w) => w.path.endsWith("/sync-confirmations")),
  ).toHaveLength(0);
});
test("review allowed, keyboard modal trap/cancel/return and digest/token exactness", async ({
  page,
}) => {
  const writes = await fixture(
    page,
    plan([
      row("UPDATE"),
      row("REVIEW_REQUIRED", { name: "review-row" }),
      retention,
    ]),
  );
  await build(page);
  const open = page.getByRole("button", { name: "Review and confirm sync" });
  await open.focus();
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await expect(
    dialog.getByRole("button", { name: "Cancel", exact: true }),
  ).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(
    dialog.getByRole("button", { name: "Sync to NetBox" }),
  ).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(
    dialog.getByRole("button", { name: "Cancel", exact: true }),
  ).toBeFocused();
  await page.screenshot({
    path: "test-results/ui3-confirmation.png",
    fullPage: true,
  });
  await page.keyboard.press("Escape");
  await expect(dialog).not.toBeVisible();
  await expect(open).toBeFocused();
  await confirm(page);
  await expect(page.locator(".sync-result")).toContainText("Sync completed");
  expect(
    writes.find((w) => w.path.endsWith("/sync-confirmations")).body,
  ).toEqual({ plan_digest: digest, confirmed: true, operation_id: expect.stringMatching(/^[a-f0-9-]{36}$/) });
  expect(writes.find((w) => w.path.endsWith("/sync")).body).toEqual({
    confirmation_token: "b".repeat(64),
    run_id: expect.stringMatching(/^[a-f0-9-]{36}$/),
    operation_id: expect.stringMatching(/^[a-f0-9-]{36}$/),
  });
  await expect(
    page.getByRole("link", { name: "Open run", exact: true }),
  ).toHaveAttribute("href", "/runs/" + runId);
  await page.screenshot({
    path: "test-results/ui3-success.png",
    fullPage: true,
  });
  await nav(page, "Schedule").click();
  await expect(nav(page, "Schedule")).toHaveAttribute("aria-current", "page");
  await nav(page, "Changes").click();
  await expect(
    page.getByRole("heading", { name: "Sync completed", exact: true }),
  ).toBeVisible();
});
for (const [status, label] of [
  ["SUCCEEDED", "Sync completed"],
  ["FAILED_BEFORE_WRITE", "Failed before write"],
  ["PARTIALLY_APPLIED", "Partially applied"],
  ["OUTCOME_UNCERTAIN", "Outcome unknown"],
])
  test("apply DTO outcome " + status, async ({ page }) => {
    await fixture(page);
    await page.route("**/api/v1/sources/source-1/sync", (route) =>
      route.fulfill({ json: { status, plan_digest: digest } }),
    );
    await build(page);
    await confirm(page);
    await expect(
      page.getByRole("heading", { name: label, exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("link", { name: "Open run", exact: true }),
    ).toHaveCount(1);
    await expect(
      page.getByRole("button", { name: "Review and confirm sync" }),
    ).toBeDisabled();
    if (status === "OUTCOME_UNCERTAIN")
      await page.screenshot({
        path: "test-results/ui3-uncertain.png",
        fullPage: true,
      });
  });
for (const [code, label] of [
  ["APPLY_LOCKED", "Sync did not start"],
  ["PLAN_BLOCKED", "Blocked"],
  ["PLAN_STALE", "Stale plan"],
  ["APPLY_FAILED", "Request failed"],
  ["APPLY_UNAVAILABLE", "Outcome unknown"],
])
  test("apply error " + code, async ({ page }) => {
    await fixture(page);
    await page.route("**/api/v1/sources/source-1/sync", (route) =>
      route.fulfill({
        status: 409,
        json: { error: { code, message: "RAW SECRET" } },
      }),
    );
    await build(page);
    await confirm(page);
    await expect(
      page.getByRole("heading", { name: label, exact: true }),
    ).toBeVisible();
    await expect(page.getByText("RAW SECRET")).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: "Review and confirm sync" }),
    ).toBeDisabled();
    if (code === "PLAN_STALE")
      await page.screenshot({
        path: "test-results/ui3-stale.png",
        fullPage: true,
      });
  });
test("stale at prepare never submits apply", async ({ page }) => {
  const writes = await fixture(page);
  await page.route("**/api/v1/sources/source-1/sync-confirmations", (route) =>
    route.fulfill({ status: 409, json: { error: { code: "PLAN_STALE" } } }),
  );
  await build(page);
  await confirm(page);
  await expect(
    page.getByRole("heading", { name: "Stale plan", exact: true }),
  ).toBeVisible();
  expect(writes.filter((w) => w.path.endsWith("/sync"))).toHaveLength(0);
});
test("network loss after apply remains uncertain", async ({ page }) => {
  await fixture(page);
  await page.route("**/api/v1/sources/source-1/sync", (route) =>
    route.abort("connectionreset"),
  );
  await build(page);
  await confirm(page);
  await expect(
    page.getByRole("heading", { name: "Outcome unknown", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText(/Client\/network response was lost/),
  ).toBeVisible();
});
test("duplicate clicks do not duplicate planning or apply", async ({
  page,
}) => {
  const writes = await fixture(page);
  let releasePlan: any, releaseApply: any;
  await page.route("**/api/v1/sources/source-1/operations/plan", async (route) => {
    await new Promise((resolve) => (releasePlan = resolve));
    await route.fallback();
  });
  await page
    .getByRole("button", { name: "Build plan", exact: true })
    .evaluate((button: HTMLButtonElement) => {
      button.click();
      button.click();
    });
  await expect(
    page.getByRole("button", { name: "Build plan", exact: true }),
  ).toBeDisabled();
  releasePlan();
  await expect(page.getByText("Plan ready for review.")).toBeVisible();
  await page.route("**/api/v1/sources/source-1/sync", async (route) => {
    await new Promise((resolve) => (releaseApply = resolve));
    await route.fallback();
  });
  await page.getByRole("button", { name: "Review and confirm sync" }).click();
  await page
    .getByRole("button", { name: "Sync to NetBox" })
    .evaluate((button: HTMLButtonElement) => {
      button.click();
      button.click();
    });
  await expect(
    page.getByRole("dialog").getByText(/Sync to NetBox.*Waiting for server acknowledgement/),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toBeVisible();
  releaseApply();
  await expect(
    page.getByRole("heading", { name: "Sync completed", exact: true }),
  ).toBeVisible();
  expect(writes.filter((w) => w.path.endsWith("/operations/plan"))).toHaveLength(1);
  expect(writes.filter((w) => w.path.endsWith("/sync"))).toHaveLength(1);
});
for (const stage of ["sync-confirmations", "sync"])
  test(
    "late " + stage + " stays isolated after source switch",
    async ({ page }) => {
      const writes = await fixture(page);
      let release: any;
      await page.route("**/api/v1/sources/source-1/" + stage, async (route) => {
        await new Promise((resolve) => (release = resolve));
        await route.fallback();
      });
      await build(page);
      await confirm(page);
      await expect(
        page
          .getByRole("dialog")
          .getByRole("button", { name: "Sync to NetBox" }),
      ).toBeDisabled();
      // Simulate a browser-history route change while the modal is pending.
      await page.evaluate(() => {
        history.pushState({}, "", "/sources/source-2/sync");
        dispatchEvent(new PopStateEvent("popstate"));
      });
      await expect(
        page.getByRole("heading", { name: "Source 002", exact: true }),
      ).toBeVisible();
      release();
      await expect(page.getByText("No plan yet")).toBeVisible();
      await expect(
        page.getByRole("heading", { name: "Sync completed", exact: true }),
      ).toHaveCount(0);
      if (stage === "sync-confirmations")
        expect(writes.filter((w) => w.path.endsWith("/sync"))).toHaveLength(0);
    },
  );
for (const width of [1440, 1280, 1024, 768])
  test("diff and dialog layout " + width, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await fixture(
      page,
      plan([
        row("UPDATE", {
          before: [
            ["memory", 4096],
            ["custom_fields", { ownership: "x".repeat(300) }],
          ],
          after: [
            ["memory", 8192],
            ["custom_fields", { ownership: "y".repeat(300) }],
          ],
        }),
        retention,
      ]),
    );
    await build(page);
    await page.getByText("vm-app-01", { exact: true }).click();
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBeTruthy();
    await page.screenshot({
      path: "test-results/ui3-diff-" + width + ".png",
      fullPage: true,
    });
    await page.getByRole("button", { name: "Review and confirm sync" }).click();
    const box = await page.getByRole("dialog").boundingBox();
    expect(box!.width).toBeLessThanOrEqual(width);
    await page.screenshot({
      path: "test-results/ui3-dialog-" + width + ".png",
      fullPage: true,
    });
  });

test("failed rebuild preserves previous evidence but cannot apply it", async ({
  page,
}) => {
  await fixture(page);
  await build(page);
  await page.route("**/api/v1/sources/source-1/operations/plan", (route) =>
    route.fulfill({
      status: 503,
      json: { error: { code: "REGISTRY_UNAVAILABLE", message: "RAW SECRET" } },
    }),
  );
  await page.getByRole("button", { name: "Rebuild plan", exact: true }).click();
  await expect(
    page.getByText("Source registry is unavailable.", { exact: true }),
  ).toBeVisible();
  await expect(page.getByText("vm-app-01", { exact: true })).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Review and confirm sync" }),
  ).toBeDisabled();
  await expect(page.getByText("RAW SECRET")).toHaveCount(0);
});
test("uncertain outcome stays visible while a new plan is built", async ({
  page,
}) => {
  await fixture(page);
  await page.route("**/api/v1/sources/source-1/sync", (route) =>
    route.fulfill({
      json: { status: "OUTCOME_UNCERTAIN", plan_digest: digest },
    }),
  );
  await build(page);
  await confirm(page);
  await expect(
    page.getByRole("heading", { name: "Outcome unknown", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Rebuild plan", exact: true }).click();
  await expect(page.getByText("Plan ready for review.")).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Outcome unknown", exact: true }),
  ).toBeVisible();
  expect(await page.evaluate(() => Object.keys(localStorage))).toEqual([]);
  expect(page.url()).not.toContain(digest);
});
test("keyboard row expansion preserves missing values and unusual endpoint kinds", async ({
  page,
}) => {
  await fixture(
    page,
    plan([
      row("CREATE", {
        name: "new-object",
        object_kind: "unusual.endpoint",
        matched_object_id: null,
        before: [],
        after: [
          ["name", "new-object"],
          ["empty", null],
        ],
      }),
      row("REVIEW_REQUIRED", { name: "no-fields", before: [], after: [] }),
      retention,
    ]),
  );
  await build(page);
  const summary = page
    .locator(".plan-row > summary")
    .filter({ hasText: "new-object" });
  await summary.focus();
  await page.keyboard.press("Enter");
  await expect(
    page.getByRole("table", { name: "Managed fields for new-object" }),
  ).toContainText("Not provided");
  await expect(
    page.getByRole("table", { name: "Managed fields for new-object" }),
  ).toContainText("null");
  await page.getByRole("button", { name: "Attention", exact: true }).click();
  await page.getByText("no-fields", { exact: true }).click();
  await expect(
    page.getByText(
      "No managed before/proposed values were provided for this row.",
    ),
  ).toBeVisible();
});
test("switching sibling tab dismisses unsubmitted confirmation and preserves plan", async ({
  page,
}) => {
  const writes = await fixture(page);
  await build(page);
  await page.getByRole("button", { name: "Review and confirm sync" }).click();
  await page.evaluate(() => {
    history.pushState({}, "", "/sources/source-1/schedule");
    dispatchEvent(new PopStateEvent("popstate"));
  });
  await expect(page.getByRole("dialog")).not.toBeVisible();
  await nav(page, "Changes").click();
  await expect(page.getByText("Plan ready for review.")).toBeVisible();
  await expect(page.getByRole("dialog")).not.toBeVisible();
  expect(
    writes.filter((w) => w.path.endsWith("/sync-confirmations")),
  ).toHaveLength(0);
});


test('empty plan cannot be mistaken for ready transfer',async({page})=>{
 await fixture(page,plan([]));await page.goto('/sources/source-1/sync');
 await page.getByRole('button',{name:'Build plan',exact:true}).click();
 await expect(page.getByRole('region',{name:'Review plan',exact:true}).locator('.badge')).toContainText('No changes to apply');
 await expect(page.getByRole('button',{name:'Review and confirm sync',exact:true})).toBeDisabled();
 await expect(page.getByText('Plan permits sync',{exact:true})).toHaveCount(0);
});


test('fresh generation clears stale result and submits its exact operation', async ({page})=>{
  const writes=await fixture(page);await build(page);
  await page.route('**/sync-confirmations',route=>route.fulfill({status:409,json:{error:{code:'PLAN_STALE',reason:'PLAN_DIGEST',event_id:'11111111-1111-4111-8111-111111111111',difference_categories:['NETBOX_OBSERVATION']}}}));
  await confirm(page);
  await expect(page.getByText('Rejected before write. Build and review a new plan.')).toBeVisible();
  await page.locator('[aria-label="Sync result"]').getByText('Technical details').click();
  await expect(page.getByText('11111111-1111-4111-8111-111111111111',{exact:true})).toBeVisible();
  await page.screenshot({path:'test-results/plan-stale-diagnostic.png',fullPage:true});
  await page.route('**/sync-confirmations',route=>{writes.push({path:'/sync-confirmations',body:route.request().postDataJSON()});return route.fulfill({json:{confirmation_token:'b'.repeat(64)}});});
  await page.getByRole('button',{name:'Rebuild plan',exact:true}).click();
  await expect(page.getByText('Plan ready for review.')).toBeVisible();
  await expect(page.getByText('Rejected before write. Build and review a new plan.')).toHaveCount(0);
  await expect(page.getByRole('region',{name:'Review plan'}).getByRole('button',{name:'Review and confirm sync'})).toBeVisible();
  await page.screenshot({path:'test-results/plan-ready-rebuilt.png',fullPage:true});
  await confirm(page);
  await expect(page.getByRole('heading',{name:'Sync completed',exact:true})).toBeVisible();
  const prepare=writes.filter(w=>w.path.endsWith('/sync-confirmations')).at(-1);
  const apply=writes.filter(w=>w.path.endsWith('/sync')).at(-1);
  expect(prepare.body.plan_digest).toBe(digest);expect(prepare.body.operation_id).toBe(apply.body.operation_id);
});


for(const language of ['en','ru'])for(const theme of ['light','dark'])test(`IP observations ${language} ${theme}`,async({page},info)=>{
  const participants=[{name:'Example VM',external_id:'vm-1',provider_object_id:'vm-42',host_id:'host-1',interface:'Network adapter 1',interface_id:'4000',address:'192.0.2.60/24'},
    {name:'Example VM',external_id:'vm-1',provider_object_id:'vm-42',host_id:'host-1',interface:'Network adapter 1',interface_id:'4000',address:'192.0.2.60/32'}];
  await page.setViewportSize({width:theme==='dark'?390:1280,height:1000});
  await fixture(page,plan([row('UPDATE'),row('UNSUPPORTED',{object_kind:'ip_observation',external_id:'192.0.2.60',name:'192.0.2.60',reason_code:'IP_OBSERVATION_ONLY',before:[],after:[['participants',participants]]})]));
  await page.route('**/api/v1/sources/source-1/sync',route=>route.fulfill({json:{status:'SUCCEEDED',plan_digest:digest,run_id:runId,ipam_complete:false}}));
  await build(page);
  const {openUserMenu}=await import('./menu-helper');
  await openUserMenu(page);await page.getByRole('combobox',{name:'Language / Язык',exact:true}).selectOption(language);await page.keyboard.press('Escape');
  await openUserMenu(page);await page.getByRole('combobox',{name:language==='ru'?'Тема':'Theme',exact:true}).selectOption(theme);await page.keyboard.press('Escape');
  const panel=page.getByRole('region',{name:language==='ru'?'Неполные сетевые назначения':'Incomplete network assignments'});
  await expect(panel).toBeVisible();
  await panel.locator('summary').click();
  await expect(panel).toContainText('Example VM · Network adapter 1 · 192.0.2.60/24');
  await expect(panel).toContainText('192.0.2.60/32');
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  await page.screenshot({path:info.outputPath('ip-observations-plan.png'),fullPage:true});
  await page.getByRole('button',{name:language==='ru'?'Проверить и подтвердить синхронизацию':'Review and confirm sync',exact:true}).click();
  await page.getByRole('button',{name:language==='ru'?'Синхронизировать с NetBox':'Sync to NetBox',exact:true}).click();
  await expect(page.getByText(language==='ru'?'Инвентарь синхронизирован с сетевыми наблюдениями. Спорные назначения адресов или MAC не выполнены; проверьте интерфейсы NetBox.':'Inventory synchronized with network observations. Disputed address or MAC assignments remain incomplete; review the NetBox interfaces.',{exact:true})).toBeVisible();
  await page.screenshot({path:info.outputPath('ip-observations-result.png'),fullPage:true});
});


test('lost response reconciles exact accepted run without resubmission', async ({page})=>{
  await fixture(page,plan([row('UPDATE'),row('UNSUPPORTED',{
    object_kind:'ip_observation', reason_code:'IP_OBSERVATION_ONLY', before:[], after:[]})]));
  let acceptedId='', status='RUNNING', submissions=0;
  await page.route('**/api/v1/runs?**',route=>route.fulfill({json:{runs:acceptedId?[{
    ...run(status),run_id:acceptedId,plan_digest:digest,started_at:new Date().toISOString()
  }]:[],next_cursor:null}}));
  await page.route('**/api/v1/sources/source-1/sync',route=>{
    submissions++;acceptedId=route.request().postDataJSON().run_id;
    return route.abort('connectionreset');
  });
  await build(page);await confirm(page);
  await page.evaluate(()=>window.dispatchEvent(new Event('focus')));
  await expect(page.getByRole('heading',{name:'Operation in progress',exact:true})).toBeVisible({timeout:12000});
  status='SUCCEEDED';
  await page.evaluate(()=>window.dispatchEvent(new Event('focus')));
  await expect(page.getByRole('heading',{name:'Sync completed',exact:true})).toBeVisible({timeout:12000});
  await expect(page.getByText('Inventory synchronized with network observations. Disputed address or MAC assignments remain incomplete; review the NetBox interfaces.',{exact:true})).toBeVisible();
  expect(submissions).toBe(1);
});

test('large plan keeps rows in view and full totals legible after filtering',async ({page})=>{
  const items=Array.from({length:1000},(_,i)=>row(i%3?'UPDATE':'CREATE',{name:'guest-'+i,external_id:'vm-'+i,matched_object_id:i%3?i:null}));
  await page.setViewportSize({width:1366,height:768});
  const writes=await fixture(page,plan(items));
  await build(page);
  await page.evaluate(()=>window.scrollTo(0,0));
  const third=page.locator('.diff-rows .plan-row').nth(2);
  await expect(third).toBeInViewport({ratio:1});
  await page.locator('.plan-review input[type=search]').fill('guest-999');
  await page.getByRole('button',{name:'Review and confirm sync'}).click();
  const dialog=page.getByRole('dialog');
  for(const width of [1280,1366,1920]){
    await page.setViewportSize({width,height:768});
    await expect(dialog.locator('.sync-summary dd').first()).toHaveText('1000');
    expect(await dialog.locator('.sync-summary dd').evaluateAll(nodes=>nodes.every(el=>el.clientHeight<=Math.ceil(parseFloat(getComputedStyle(el).lineHeight)) && el.scrollWidth<=el.clientWidth+1))).toBe(true);
    await expect(dialog.locator('tbody')).toContainText('334');
    await expect(dialog.locator('tbody')).toContainText('666');
  }
  expect(writes.filter(w=>w.path.endsWith('/sync'))).toEqual([]);
});
