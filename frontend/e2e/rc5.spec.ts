import { test, expect } from './auth-fixture';
import { diagnostics, source, run } from '../tests/fixtures.mjs';

async function fixture(page: any, coverage = false) {
  const calls: string[] = [];
  const sources = Array.from({ length: 20 }, (_, i) => source(i + 1));
  const vms = Array.from({ length: 22 }, (_, i) => ({
    name: 'pfSense-' + (i + 1),
    cluster: 'North-' + i,
    site: 'Campus-' + i,
    id: i + 1,
    address: '192.0.2.' + (i + 1),
    url: 'https://nb.invalid/virtualization/virtual-machines/' + (i + 1) + '/',
    connection:
      i < 5
        ? {
            status: 'CONNECTED',
            address: 'edge-' + i + '.test',
            ssh_port: 22,
            sync_enabled: true,
            interval_minutes: 15,
            collected_at: '2026-11-02T10:00:00Z',
          }
        : i < 14
          ? { status: 'ATTENTION', error: i === 5 ? 'TLS_FAILED' : 'TIMEOUT' }
          : { status: 'NOT_CONNECTED' },
  }));
  const accounts = ['123', '456'].map((account, i) => ({
    name: i ? 'North' : 'Cloud',
    account,
    username: 'reader',
    enabled: true,
    status: 'completed',
    url: 'https://nb.invalid/cloud/',
    summary: {
      projects: 3,
      servers: 16,
      matched: 14,
      unmatched: 2,
      products: coverage
        ? ['collected', 'partial', 'access_denied', 'empty', 'error'].map((state, i) => ({
            product: ['projects', 'network', 'dns', 'volumes', 'compute'][i],
            title: ['Проекты', 'Сети', 'DNS', 'Диски', 'Серверы'][i],
            state_label: 'Статус',
            state,
            observations_by_collection: i < 2 ? { projects: 15 } : {},
          }))
        : [],
    },
  }));
  const data: any = {
    bootstrap: {
      status: 'READY',
      completed: true,
      revision: 1,
      url: 'https://nb.invalid',
      read_token_present: true,
      apply_token_present: true,
      checks: [],
    },
    sources: { sources },
    diagnostics: diagnostics(sources),
    policy: { revision: 1 },
    pfsense: { count: vms.length, items: vms },
    selectel: { items: accounts, import_ready: true },
    teams: { teams: {}, assignments: {}, revision: 1 },
    runs: { runs: [run('FAILED_BEFORE_WRITE')], next_cursor: null },
    ['runs/' + run().run_id]: run('FAILED_BEFORE_WRITE'),
    'registration-attempts': { attempts: [] },
    users: {
      users: [
        { id: 'one', username: 'operator', display_name: 'Operator', role: 'viewer', access_state: 'allowed' },
      ],
      total: 1,
      offset: 0,
      revision: 1,
      enabled: true,
      sync: {},
    },
  };
  await page.route('**/api/v1/**', async (route: any) => {
    const req = route.request(),
      key = new URL(req.url()).pathname.slice(8);
    calls.push(req.method() + ' ' + key);
    if (key.startsWith('pfsense/')) return route.fulfill({ json: vms[Number(key.split('/')[1]) - 1].connection });
    if (key.endsWith('/schedule'))
      return route.fulfill({
        json: {
          source_instance: key.split('/')[1],
          sync_enabled: true,
          sync_interval_seconds: 600,
          sync_calendar: null,
          scheduler_state: 'WAITING',
          last_scheduled_run_at: null,
          next_expected_at: null,
        },
      });
    if (key === 'pfsense') await new Promise((r) => setTimeout(r, 140));
    return route.fulfill({ json: data[key] ?? {} });
  });
  return calls;
}
test('22 VMs, 9 problems, same source and schedule without per-row calls', async ({ page }) => {
  const calls = await fixture(page);
  await page.goto('/');
  await expect(page.locator('.attention-queue button')).toHaveCount(9);
  await expect(page.locator('#issue-panel')).toContainText('Certificate check failed');
  await expect(page.locator('#issue-panel .primary')).toHaveAttribute('href', '/sources/pfsense#vm-6');
  await page.goto('/sources');
  const table = page.locator('.source-list-table tbody');
  await expect(table.locator('tr')).toHaveCount(44);
  for (const q of ['192.0.2.3', 'edge-2.test', 'North-2', 'Campus-2', 'pfSense-3']) {
    await page.locator('.list-tools input[type=search]').fill(q);
    await expect(table).toContainText('pfSense-3');
  }
  await expect(table).toContainText('15 min');
  expect(calls.filter((s) => s.startsWith('GET pfsense/') && s.endsWith('/status'))).toEqual([]);
  await table.locator('td:last-child').first().click();
  await expect(page).toHaveURL(/#vm-3/);
  await page.goBack();
  await expect(table.locator('tr')).toHaveCount(1);
  await page.goto('/runs');
  await expect(page.locator('.by-source')).toContainText('15 min');
  await page.goto('/runs?q=pfSense');
  const last = page.locator('.by-source th a').last();
  await last.click();
  await page.getByRole('link', { name: /Back to runs/ }).click();
  await expect(page).toHaveURL(/runs\?q=pfSense/);
  await expect(last).toBeFocused();
  await expect(last).toBeInViewport();
  expect(calls.every((s) => s.startsWith('GET'))).toBe(true);
});
test('Selectel preserves wizard input, prevents duplicate connect and locks account in edit mode', async ({
  page,
}) => {
  const calls = await fixture(page);
  await page.goto('/sources/add');
  await expect(page.locator('.provider-picker')).not.toContainText('pfSense');
  await page.locator('.provider-picker').getByText('Selectel').click();
  await expect(page.locator('.account-card')).toHaveCount(0);
  await page.getByLabel('Connection name').fill('Test');
  await page.getByLabel('Account number').fill('123');
  await page.getByLabel('Service user').fill('test');
  await page.getByLabel('Password', { exact: true }).fill('mock-secret');
  await expect(page.locator('.cloud-form .primary')).toBeDisabled();
  await page.getByLabel('Account number').fill('999');
  await page.locator('.cloud-form .primary').click();
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await expect(page.getByLabel('Password', { exact: true })).toHaveValue('mock-secret');
  expect(await page.evaluate(() => JSON.stringify([localStorage, sessionStorage]))).not.toContain('mock-secret');
  await page.goto('/sources/selectel#account-123');
  await page.getByRole('button', { name: 'Connection', exact: true }).click();
  await page.getByText('Access', { exact: true }).click();
  await page.getByText('Edit access', { exact: true }).click();
  await expect(page.getByLabel('Account number')).toHaveAttribute('readonly', '');
  await page.evaluate(() => {
    location.hash = 'account-456';
  });
  await expect(page.locator('.selectel-form')).toHaveCount(0);
  await expect(page.locator('h1')).toContainText('North');
  expect(calls.every((s) => s.startsWith('GET'))).toBe(true);
});
for (const language of ['ru', 'en'])
  for (const theme of ['dark', 'light']) {
    test('desktop matrix ' + language + ' ' + theme, async ({ page }, info) => {
      test.setTimeout(120000);
      const errors: string[] = [];
      page.on('pageerror', (e) => errors.push(e.message));
      const calls = await fixture(page, true);
      await page.addInitScript(
        ({ language, theme }) => {
          localStorage.setItem('netbox-sync.language', language);
          localStorage.setItem('netbox-sync.theme', theme);
        },
        { language, theme },
      );
      for (const [path, selector] of [
        ['/', '.attention-queue button'],
        ['/sources', '.source-list-table tbody tr'],
        ['/runs', '.by-source tbody tr'],
        ['/runs?view=journal', '.run-table tbody tr'],
        ['/sources/pfsense#vm-1', '.provider-overview'],
        ['/sources/add?provider=selectel', '.cloud-form'],
        ['/sources/selectel#account-123', '.selectel-summary'],
        ['/sources/selectel#account-123', '.observations'],
        ['/sources/add', '.wizard-steps'],
        ['/settings', '.settings-workspace'],
        ['/users', '.user-table'],
      ]) {
        await page.goto(path);
        if (selector === '.observations') await page.locator('.provider-tabs button').nth(1).click();
        await expect(page.locator(selector).first()).toBeVisible();
        await expect(page.locator('.nav-count')).toHaveText('11');
        if (selector === '.observations')
          await expect(page.locator(selector)).toContainText(language === 'ru' ? 'Нет доступа' : 'Access denied');
        if (language === 'en') expect.soft(await page.locator('#content').innerText(), path).not.toMatch(/[а-яё]/i);
        for (const [width, height] of [
          [1280, 720],
          [1366, 768],
          [1600, 900],
          [1920, 1080],
          [2560, 1440],
        ]) {
          await page.setViewportSize({ width, height });
          expect
            .soft(await page.evaluate(() => document.documentElement.scrollWidth), path + ' ' + width)
            .toBeLessThanOrEqual(width);
          if (width === 1366)
            await page.screenshot({ path: info.outputPath(selector.split(' ')[0].slice(1) + '.png') });
        }
      }
      expect(errors).toEqual([]);
      expect(calls.every((s) => s.startsWith('GET'))).toBe(true);
    });
  }
