import {test, expect, type Page} from '@playwright/test';
import {source, diagnostics, runId} from '../tests/fixtures.mjs';

async function workspace(page: Page, role: 'viewer' | 'operator' | 'admin') {
  const sources = Array.from({length: 125}, (_, i) => source(i + 1));
  const evidence = diagnostics(sources);
  evidence.sources[0].outcome_unconfirmed = true;
  evidence.sources[2].plan_blocked = true;
  evidence.sources[2].latest_run.run_id = '22222222-2222-4222-8222-222222222222';
  const permissions = ['source.read','diagnostics.read','run.read'];
  if (role !== 'viewer') permissions.push('source.register','source.schedule','source.note','source.apply','source.plan');
  if (role === 'admin') permissions.push('bootstrap.manage','identity.manage','source.configure','source.remove');
  const writes: string[] = [];
  const calls: string[] = [];
  await page.route('**/api/v1/**', route => {
    const path = new URL(route.request().url()).pathname.slice(8);
    calls.push(path);
    if (route.request().method() !== 'GET') writes.push(path);
    const data: Record<string,unknown> = {
      'auth/me': {principal_id:'user',username:'reader',role,permissions,provider:'ldap'},
      bootstrap: {revision:1,status:'READY',completed:true,url:'https://netbox.test',read_token_present:true,apply_token_present:true,checks:[]},
      sources: {sources}, diagnostics: evidence, runs: {runs:[],next_cursor:null},
      pfsense: {items:[],count:0}, selectel: {items:[],import_ready:true},
    };
    return path in data ? route.fulfill({json:data[path]}) : route.fulfill({status:404,json:{}});
  });
  return {writes,calls};
}

for (const role of ['viewer','operator','admin'] as const) {
  test('Green workspace respects server permissions · '+role, async ({page}) => {
    const {writes,calls}=await workspace(page,role);
    await page.goto('/sources');
    await expect(page.locator('.source-list-table tbody tr')).toHaveCount(25);
    await expect(page.locator('.provider-filters a[href="/sources/selectel"]')).toHaveCount(role==='admin'?1:0);
    await expect(page.locator('.sources-actions a[href="/sources/add"]')).toHaveCount(role==='viewer'?0:1);
    await expect(page.locator('.source-list-table input[type=checkbox]').first()).toHaveCount(role==='viewer'?0:1);
    await page.getByRole('button',{name:'User menu'}).click();
    await expect(page.locator('.user-options')).toContainText(role);
    await expect(page.locator('.user-options select')).toHaveCount(1); // Language only
    await expect(page.getByRole('button',{name:'Sign out'})).toBeVisible();
    if(role!=='admin') expect(calls).not.toContain('selectel');
    expect(writes).toEqual([]);
  });
}

test('Review issues by run ID without starting any operation',async ({page})=>{
  const {writes}=await workspace(page,'viewer');
  await page.goto('/');
  const list=page.locator('.attention-queue');
  await expect(list.locator('button')).toHaveCount(2);
  await list.locator('button').last().click();
  const detail = page.locator('.attention-case');
  for (const name of ['Source 003', 'Review plan']) {
    const link = detail.getByRole('link',{name,exact:true});
    await expect(link).toBeVisible();
    await expect(link).toHaveAttribute('href','/sources/source-3/sync');
  }
  await page.locator('.attention-tools input').fill('№ '+runId);
  await expect(list.locator('button')).toHaveCount(1);
  await expect(page.locator('.attention-case a[href="/runs/'+runId+'"]')).toBeVisible();
  expect(writes).toEqual([]);
});

test('Source filters, scroll position and keyboard focus survive return',async ({page})=>{
  await workspace(page,'operator');
  await page.setViewportSize({width:1366,height:768});
  await page.goto('/sources?size=50');
  await page.locator('.provider-filters button').filter({hasText:'Proxmox'}).click();
  await expect(page).toHaveURL(/provider=proxmox/);
  const pane=page.locator('.source-list-table');
  const link=pane.locator('tbody th a').last();
  await expect(link).toHaveText('Source 099');
  await link.scrollIntoViewIfNeeded();
  const offset=await pane.evaluate(el=>el.scrollTop);
  expect(offset).toBeGreaterThan(0);
  await link.click();
  await expect(page).toHaveURL(/sources\/source-99/);
  await page.goBack();
  await expect(link).toBeFocused();
  await expect.poll(()=>pane.evaluate(el=>el.scrollTop)).toBeGreaterThan(0);
  for (const width of [320,390,768,1024,1366,1920,2560]) {
    await page.setViewportSize({width,height:800});
    await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)).toBeLessThanOrEqual(1);
  }
});
