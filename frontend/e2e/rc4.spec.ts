import {test,expect,type Page} from '@playwright/test';
import {source,diagnostics,run} from '../tests/fixtures.mjs';

async function workspace(page:Page){
 const sources=Array.from({length:53},(_,i)=>source(i+1));
 const writes:{path:string;body:any}[]=[];
 const data:Record<string,unknown>={
  'auth/me':{principal_id:'1',username:'operator-test',role:'admin',provider:'local',permissions:['source.read','source.schedule','source.register','source.apply','source.remove','source.configure','bootstrap.manage','identity.manage','policy.write','run.read','diagnostics.read']},
  bootstrap:{revision:1,status:'READY',completed:true,url:'https://netbox.example.invalid',read_token_present:true,apply_token_present:true,checks:[]},
  sources:{sources},diagnostics:diagnostics(sources),policy:{revision:2},teams:{version:1,revision:1,teams:{},assignments:{}},
  pfsense:{items:[{id:21,name:'edge',address:'192.0.2.1',site:'MSK',cluster:'cluster',url:'#'}],count:1},
  'pfsense/21/status':{ssh_port:22,sync_enabled:true,interval_minutes:60},
  selectel:{items:[{account:'700001',name:'Cloud',enabled:true}],import_ready:true},
 };
 await page.route('**/api/v1/**',async route=>{
  const req=route.request(),path=new URL(req.url()).pathname.slice(8);
  const post=req.method()!=='GET',body=post?req.postDataJSON():null;
  const [family,id,action]=path.split('/');
  if(post){
   expect(req.headers()['x-netbox-sync-csrf']).toBe('same-origin');
   writes.push({path,body});
  }
  if(family==='sources'){
   const src=sources.find(s=>s.source_instance===id)!;
   if(action==='schedule')return route.fulfill({json:{source_instance:id,sync_enabled:body?.sync_enabled??true,sync_interval_seconds:600,sync_calendar:null,scheduler_state:'WAITING',last_scheduled_run_at:null,next_expected_at:null}});
   if(action==='lifecycle')return route.fulfill({json:{source_instance:id,display_name:src.name,revision:'a'.repeat(64),removed_at:null,credential_state:null}});
   if(action==='retirement-review'||action==='retire'){
    if(id==='source-2')return route.fulfill({status:409,json:{error:{code:'RETIREMENT_UNCERTAIN'}}});
    return route.fulfill({json:{source_instance:id,operation_id:body.operation_id,state:action==='retire'?'FINALIZED':'READY',revision:'a'.repeat(64),digest:'b'.repeat(64),manifest:{format:2,cluster_id:1,objects:[['vm:88','c'.repeat(64)]]}}});
   }
  }
  if(post&&action==='schedule')return route.fulfill({json:{ok:true}});
  return Object.hasOwn(data,path)?route.fulfill({json:data[path]}):route.fulfill({status:503,json:{error:{code:'UNAVAILABLE'}}});
 });
 await page.goto('/sources?provider=esxi');
 await page.getByLabel('Language / Язык').selectOption('ru');
 await expect(page.locator('.source-list-table tbody tr')).toHaveCount(26);
 const picker=page.locator('dialog.bulk-picker');
 await page.locator('.sources-actions button').first().click();
 await expect(picker.locator('.bulk-list label')).toHaveCount(55);
 return {writes,picker};
}
test('bulk schedules are independent of provider, paging and search',async({page})=>{
 const {writes,picker}=await workspace(page);
 await picker.locator('select').nth(1).selectOption('selectel');
 await expect(picker.locator('.bulk-list label')).toHaveCount(1);
 await picker.locator('select').first().selectOption('all');
 await picker.locator('footer .rc-danger').click();
 await expect(picker.locator('.compact-targets span')).toHaveCount(55);
 await picker.getByText('Нет',{exact:true}).click();
 expect(writes).toHaveLength(0);
 await picker.locator('footer .rc-danger').click();
 await picker.getByText('Да',{exact:true}).click();
 await expect(picker.locator('footer button')).toBeEnabled({timeout:15000});
 expect(writes).toHaveLength(55);
 expect(writes.find(w=>w.path==='selectel/700001/schedule')?.body).toEqual({schedule:{kind:'off'}});
 expect(writes.find(w=>w.path==='pfsense/21/schedule')?.body).toEqual({sync_enabled:false,interval_minutes:60,policy_revision:2});
 expect(writes.filter(w=>w.body.sync_enabled===false)).toHaveLength(54);
});
test('review excludes blocked hosts and requires typed name, checkbox and explicit confirmation',async({page})=>{
 const {writes,picker}=await workspace(page);
 await picker.locator('select').first().selectOption('remove');
 const checks=picker.locator('.bulk-list input');
 await expect(checks).toHaveCount(53);
 await checks.nth(0).check();await checks.nth(1).check();
 await picker.locator('footer .rc-danger').click();
 await expect(picker.locator('.bulk-warning')).toContainText('Сначала сверь');
 await picker.locator('summary').click();
 await expect(picker.locator('.object-list')).toContainText('88');
 const next=picker.locator('footer .rc-danger');
 await expect(next).toBeDisabled();
 await picker.locator('section input').fill('Source 001');
 await expect(next).toBeDisabled();
 await picker.locator('.line-check input').check();await next.click();
 expect(writes.every(w=>w.path.endsWith('retirement-review'))).toBeTruthy();
 await picker.getByText('Да',{exact:true}).click();
 await expect(picker.locator('footer button')).toBeEnabled();
 expect(writes.filter(w=>w.path.endsWith('/retire')).map(w=>w.path)).toEqual(['sources/source-1/retire']);
});


test('cloud failures use the same issue list and details panel',async({page})=>{
 await workspace(page);
 await page.keyboard.press('Escape');
 await page.route('**/api/v1/selectel',route=>route.fulfill({json:{items:[{account:'700001',name:'Cloud',status:'attention'}]}}));
 await page.goto('/');
 await page.locator('.attention-tools input').fill('700001');
 await page.locator('.attention-queue button').click();
 await expect(page.locator('#issue-panel h2')).toContainText('Selectel');
 await expect(page.locator('#issue-panel .primary')).toHaveAttribute('href','/sources/selectel#account-700001');
 await page.locator('.attention-tools .refresh-control').click();
 await expect(page.locator('#issue-panel')).toContainText('Cloud');
});


test('directory role update uses the active session and the directory revision',async({page})=>{
 await workspace(page);
 const calls:string[]=[];
 await page.route('**/api/v1/users**',async route=>{
  const req=route.request();
  if(req.method()==='POST'){
   expect(req.postDataJSON()).toEqual({id:'member',role:'operator',revision:2});
   expect(req.headers()['x-netbox-sync-csrf']).toBe('same-origin');
   calls.push(new URL(req.url()).pathname);
   return route.fulfill({json:{updated:true}});
  }
  return route.fulfill({json:{enabled:true,revision:2+calls.length,offset:0,total:1,sync:{},users:[
    {id:'member',username:'ad.user',display_name:'Member',active:false,access_state:'disabled',role:calls.length?'operator':'viewer'}
  ]}});
 });
 await page.goto('/users');
 await page.locator('.user-table tbody button').click();
 await page.locator('.user-table tbody select').selectOption('operator');
 await page.locator('.user-table .primary').click();
 await expect(page.locator('.user-table tbody')).toContainText(/Operator|Оператор/);
 expect(calls).toEqual(['/api/v1/users/role']);
 await expect(page.locator('input[type=password]')).toHaveCount(0);
});
test('team reassignment requires consent and uses the reviewed revision',async({page})=>{
 await workspace(page);
 let assigned='b';
 await page.route('**/api/v1/teams',route=>{
  if(route.request().method()==='POST'){
   expect(route.request().postDataJSON()).toEqual({operation:'assign',source_instance:'source-1',team_id:'a',revision:5});
   assigned='a';
  }
  return route.fulfill({json:{version:1,revision:5,teams:{a:{id:'a',name:'A'},b:{id:'b',name:'B'}},assignments:{'source-1':assigned}}});
 });
 await page.goto('/settings?section=teams');
 await page.locator('.rc-settings tbody .plain').first().click();
 const pane=page.locator('dialog[open]');
 await pane.locator('nav button').last().click();
 const row=pane.locator('section').first();
 await row.locator('button').click();await row.locator('button').last().click();
 expect(assigned).toBe('b');
 await row.locator('button').click();await row.locator('button').first().click();
 await expect(row.locator('small')).toHaveText('A');
 expect(assigned).toBe('a');
});

test('journal paging keeps the selected size and supports returning from the bottom',async({page})=>{
 await workspace(page);
 const cursors=['','11111111-1111-4111-8111-111111111111','22222222-2222-4222-8222-222222222222'];
 await page.route('**/api/v1/runs?**',route=>{
  const params=new URL(route.request().url()).searchParams;
  const i=cursors.indexOf(params.get('cursor')||'');
  const runs=Array.from({length:Number(params.get('limit'))},(_,n)=>({...run(),run_id:'11111111-1111-4111-8111-'+String(100*i+n+1).padStart(12,'0')}));
  return route.fulfill({json:{runs,next_cursor:cursors[i+1]??null}});
 });
 await page.goto('/runs?view=journal');
 const pager=page.locator('.runs-workspace .rc-pager');
 await pager.first().locator('select').selectOption('10');
 await expect(pager.last()).toContainText('1–10');
 await pager.last().locator('button').last().click();
 await expect(pager.first()).toContainText('11–20');
 await pager.last().locator('button').last().click();
 await expect(pager.first()).toContainText('21–30');
 await pager.last().locator('button').nth(1).click();
 await expect(pager.first()).toContainText('11–20');
 await expect(pager.first().locator('select')).toHaveValue('10');
 await page.locator('.run-table tbody tr a').first().click();
 await page.getByRole('link',{name:'К запускам'}).click();
 await expect(pager.first()).toContainText('11–20');
});
