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
    await expect(page.locator('.source-list-table tbody tr')).toHaveCount(50);
    await expect(page.locator('.provider-filters a[href="/sources/selectel"]')).toHaveCount(role==='admin'?1:0);
    await expect(page.locator('.sources-actions a[href="/sources/add"]')).toHaveCount(role==='viewer'?0:1);
    if(role!=='viewer') await page.getByRole('button',{name:'Bulk actions'}).click();
    await expect(page.locator('.bulk-picker input[type=checkbox]').first()).toHaveCount(role==='viewer'?0:1);
    if(role!=='viewer') await page.keyboard.press('Escape');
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

test('The five destinations follow the approved layout, including an empty queue',async ({page})=>{
  const {writes}=await workspace(page,'admin');
  await page.setViewportSize({width:1366,height:768});
  await page.goto('/');
  const nav=page.locator('#primary-nav');
  await expect(nav.getByRole('link')).toHaveCount(5);
  await expect(nav.getByRole('link')).toHaveText([/Problems/, 'Sources', 'Runs', 'Users', 'Settings']);
  await expect(page.locator('.attention-case')).toBeVisible();
  await expect(page.locator('.overview-grid,.overview-providers')).toHaveCount(0);
  await page.locator('.attention-tools input').fill('no-match');
  await expect(page.getByText('No matching sources')).toBeVisible();
  await nav.getByText('Sources',{exact:true}).click();
  await expect(page.locator('.source-list-table tbody tr')).toHaveCount(50);
  await expect(page.locator('.source-list-table input[type=checkbox]')).toHaveCount(0);
  await nav.getByText('Runs',{exact:true}).click();
  await expect(page.getByRole('link',{name:'Journal',exact:true})).toBeVisible();
  await expect(page.locator('.by-source tbody tr')).toHaveCount(125);
  await nav.getByText('Settings',{exact:true}).click();
  await expect(page.locator('.settings-layout')).toContainText('https://netbox.test');
  await expect(nav.locator('a[aria-current=page]')).toHaveCount(1);
  expect(writes).toEqual([]);
});

test('The source overview pages saved inventory without issuing a discovery or write',async({page})=>{
 const {writes}=await workspace(page,'admin');
 const items=Array.from({length:1000},(_,i)=>({object_kind:'qemu',name:'app-'+i,external_id:String(i),classification:'REVIEW_REQUIRED',reason:'Unowned match',reason_code:'OWNERSHIP_REVIEW',future_action:'review',matched_object_id:null,matched_object_name:null,properties:{vcpus:4,addresses:['10.0.0.1'],disks:[{name:'disk-'+i,size_bytes:1024}],interfaces:[{name:'eth-'+i,addresses:['10.0.0.1']}] }}));
 const now=new Date().toISOString();
 const entry=source(1);
 await page.route('**/api/v1/sources/source-1',route=>route.fulfill({json:entry}));
 await page.route('**/api/v1/sources/source-1/operations',route=>{
   expect(route.request().method()).toBe('GET');
   return route.fulfill({json:{operations:[{operation_id:'11111111-1111-4111-8111-111111111111',operation_kind:'DISCOVERY',source_instance:'source-1',status:'SUCCEEDED',started_at:now,updated_at:now,finished_at:now,safe_error_code:null,result:{...entry,source_type:'proxmox',items}}]}});
 });
 await page.goto('/sources/source-1');
 const panel=page.locator('.inventory-overview');
 await expect(panel.locator('.plan-row')).toHaveCount(50);
 await panel.getByRole('button',{name:'Next',exact:true}).click();
 await expect(panel.getByText('app-50',{exact:true})).toBeVisible();
 await panel.getByRole('searchbox').fill('app-999');
 await expect(panel.locator('.plan-row')).toHaveCount(1);
 await expect(panel.getByText('app-999',{exact:true})).toBeVisible();
 for(const [category,term] of [['Disks','disk-999'],['Interfaces','eth-999'],['IP','app-999']]){
   const tab=panel.getByRole('button',{name:new RegExp('^'+category+' .*1000')});
   await tab.click();
   await panel.getByRole('searchbox').fill(term);
   await expect(panel.locator('.plan-row')).toHaveCount(1);
   await expect(panel.locator('.plan-row')).toContainText('app-999');
 }
 expect(writes).toEqual([]);
});
