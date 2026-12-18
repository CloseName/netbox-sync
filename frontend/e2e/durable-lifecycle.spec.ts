import {openUserMenu,setLanguage} from './menu-helper';
import {previewResult,installCatalog,selectPlacement} from './source-placement-fixture';
import {test, expect} from './auth-fixture';
import {randomUUID} from 'node:crypto';
import {source, diagnostics, run} from '../tests/fixtures.mjs';
const url='http://127.0.0.1:5179';
const digest='a'.repeat(64);
const canonical=(id:string)=>({source_instance:id,source_type:'proxmox',source_fingerprint:'s',target_fingerprint:'t',provider_fingerprint:'p',netbox_fingerprint:'n',schema_version:1,planner_version:'web-5a-1',digest,apply_allowed:true,items:[]});
function backend(){
  const sources=[source(),{...source(2),enabled:true}], slots=new Map<string,any>(), removed=new Map<string,any>();
  const calls:string[]=[], retirements=new Map<string,any>();
  const retirementControl={lose:false,undelivered:false,writes:0};
  const lifecycle=(id:string)=>removed.get(id)??{source_instance:id,display_name:sources.find(s=>s.source_instance===id)?.name??id,removed_at:null,credential_state:null,revision:'a'.repeat(64),
    ...(retirements.get(id)?.state==='UNCERTAIN'?{removal_blocker:'SOURCE_RETIREMENT_PENDING',retirement:{operation_id:retirements.get(id).operation_id,state:'UNCERTAIN'}}:{})};
  const complete=(id:string,kind:string,status?:string)=>{const key=id+kind,row=slots.get(key);slots.set(key,{...row,status:status??(kind==='PLAN'?'READY':'SUCCEEDED'),finished_at:new Date().toISOString(),result:status?null:kind==='PLAN'?canonical(id):{source_instance:id,source_type:'proxmox',site_slug:'dc1',cluster_name:'Cluster 1',items:[]},safe_error_code:status==='FAILED'?'OPERATION_INTERRUPTED':null});};
  const attach=async(context:any)=>context.route('**/api/v1/**',async(route:any)=>{
    const request=route.request(),path=new URL(request.url()).pathname,id=path.split('/')[4];
    if(path==='/api/v1/bootstrap')return route.fulfill({json:{revision:1,status:'READY',url:'https://netbox.test',completed:true,read_token_present:true,apply_token_present:true,safe_code:null,checks:[],validated_at:1}});
    if(path.endsWith('/operations')) return route.fulfill({json:{operations:[...slots.values()].filter(r=>r.source_instance===id)}});
    if(/\/operations\/(plan|discovery)$/.test(path)){
      const kind=path.endsWith('/plan')?'PLAN':'DISCOVERY',key=id+kind;
      if(slots.get(key)?.status!=='RUNNING') {const now=new Date().toISOString();slots.set(key,{operation_id:randomUUID(),source_instance:id,operation_kind:kind,status:'RUNNING',started_at:now,updated_at:now,finished_at:null,result:null,safe_error_code:null});calls.push(key);}
      return route.fulfill({status:202,json:slots.get(key)});
    }
    if(path.endsWith('/name')&&request.method()==='PATCH'){const body=request.postDataJSON();expect(Object.keys(body).sort()).toEqual(['name','revision']);sources.find(s=>s.source_instance===id)!.name=body.name;return route.fulfill({json:lifecycle(id)});}
    if(path.endsWith('/lifecycle'))return route.fulfill({json:lifecycle(id)});
    if(path.endsWith('/retirement-review')){
      if([...slots.values()].some(row=>row.source_instance===id&&row.status==='RUNNING'))return route.fulfill({status:409,json:{error:{code:'SOURCE_OPERATION_ACTIVE'}}});
      const body=request.postDataJSON();expect(body.revision).toBe('a'.repeat(64));
      const result={source_instance:id,operation_id:body.operation_id,state:'READY',digest:'b'.repeat(64),revision:'a'.repeat(64),guard_instance:randomUUID(),
        manifest:{format:2,cluster_id:7,objects:[['cluster:7','c'.repeat(64)],['vm:9','d'.repeat(64)]]}};
      retirements.set(id,result);return route.fulfill({json:result});
    }
    if(path.endsWith('/retirement-status')){
      expect(request.postDataJSON().operation_id).toBe(retirements.get(id)?.operation_id);
      return route.fulfill({json:retirements.get(id)});
    }
    if(path.endsWith('/retire')||path.endsWith('/retirement-resume')){
      if([...slots.values()].some(row=>row.source_instance===id&&row.status==='RUNNING'))return route.fulfill({status:409,json:{error:{code:'SOURCE_OPERATION_ACTIVE'}}});
      const body=request.postDataJSON(),record=retirements.get(id);
      expect(body.confirmed).toBe(true);expect(body.confirmed_source).toBe(lifecycle(id).display_name);
      expect(body.operation_id).toBe(record.operation_id);expect(body.digest).toBe(record.digest);expect(body.remove_credentials).toBe(true);
      if(retirementControl.undelivered&&!path.endsWith('/retirement-resume')){
        record.state='UNCERTAIN';return route.fulfill({json:record});
      }
      if(record.state==='READY'||retirementControl.undelivered)retirementControl.writes++;
      retirementControl.undelivered=false;
      if(retirementControl.lose){retirementControl.lose=false;record.state='UNCERTAIN';return route.abort('connectionreset');}
      record.state='FINALIZED';record.remove_credentials=true;
      removed.set(id,{...lifecycle(id),revision:null,removed_at:new Date().toISOString(),credential_state:'REMOVED',archive_mode:'FULL_DELETE',
        retirement:{operation_id:record.operation_id,state:'FINALIZED'}});
      return route.fulfill({json:record});
    }
    if(path==='/api/v1/sources')return route.fulfill({json:{sources:sources.filter(s=>!removed.has(s.source_instance))}});
    if(path==='/api/v1/diagnostics')return route.fulfill({json:diagnostics(sources)});
    if(path==='/api/v1/runs')return route.fulfill({json:{runs:[run()],next_cursor:null}});
    if(path.endsWith('/schedule'))return route.fulfill({json:{source_instance:id,sync_enabled:true,sync_interval_seconds:600,scheduler_state:'WAITING',last_scheduled_run_at:null,next_expected_at:null}});
    const found=sources.find(s=>s.source_instance===id&&!removed.has(id));
    return route.fulfill({status:found?200:404,json:found??{error:{code:'SOURCE_NOT_FOUND'}}});
  });
  const finishRemoval=(id:string)=>{
    const record=retirements.get(id);
    if(retirementControl.undelivered){retirementControl.writes++;retirementControl.undelivered=false;}
    Object.assign(record,{state:'FINALIZED',purged:true,mode:'FULL_DELETE',revision:'',remove_credentials:true});
    removed.set(id,{...lifecycle(id),removed_at:new Date().toISOString()});
  };
  return {attach,slots,complete,calls,removed,retirements,retirementControl,finishRemoval};
}
test('two browsers share Plan and Discovery; close, reopen, deduplicate and isolate sources',async({browser})=>{
  const server=backend(),a=await browser.newContext(),b=await browser.newContext();
  await server.attach(a);await server.attach(b);
  try{
    const first=await a.newPage();await first.goto(url+'/sources/source-1/sync');await first.getByRole('button',{name:'Build plan',exact:true}).click();
    const second=await b.newPage();await second.goto(url+'/sources/source-1/sync');await expect(second.getByText(/Build plan.*Operation in progress/)).toBeVisible();
    await expect(second.getByRole('button',{name:'Build plan',exact:true})).toBeDisabled();
    const original=server.slots.get('source-1PLAN').operation_id;
    const duplicate=await second.evaluate(async()=>{const response=await fetch('/api/v1/sources/source-1/operations/plan',{method:'POST',headers:{'Content-Type':'application/json','X-NetBox-Sync-CSRF':'same-origin'},body:'{}'});return response.json();});
    expect(duplicate.operation_id).toBe(original);expect(server.calls.filter(c=>c==='source-1PLAN')).toHaveLength(1);
    await second.getByRole('button',{name:'Run discovery',exact:true}).click();
    await first.reload();await expect(first.getByText(/Run discovery.*Operation in progress/)).toBeVisible();
    await expect(first.getByRole('button',{name:'Run discovery',exact:true})).toBeDisabled();
    const discoveryId=server.slots.get('source-1DISCOVERY').operation_id;
    const duplicateDiscovery=await first.evaluate(async()=>{const response=await fetch('/api/v1/sources/source-1/operations/discovery',{method:'POST',headers:{'Content-Type':'application/json','X-NetBox-Sync-CSRF':'same-origin'},body:'{}'});return response.json();});
    expect(duplicateDiscovery.operation_id).toBe(discoveryId);expect(server.calls.filter(c=>c==='source-1DISCOVERY')).toHaveLength(1);
    const other=await b.newPage();await other.goto(url+'/sources/source-2/sync');await other.getByRole('button',{name:'Build plan',exact:true}).click();expect(server.calls).toContain('source-2PLAN');
    await first.close();server.complete('source-1','PLAN');server.complete('source-1','DISCOVERY');
    await expect(second.getByText('Plan ready for review.')).toBeVisible();await second.reload();await expect(second.getByText('Plan ready for review.')).toBeVisible();
    expect(server.slots.get('source-1PLAN').operation_id).toBe(original);expect(server.slots.get('source-2PLAN').status).toBe('RUNNING');
  }finally{await a.close();await b.close();}
});
test('failed and stale generations remain visible after reopening',async({page,context})=>{
  const server=backend();await server.attach(context);await page.goto(url+'/sources/source-1/sync');await page.getByRole('button',{name:'Build plan',exact:true}).click();server.complete('source-1','PLAN','FAILED');await page.reload();await expect(page.getByText(/The operation did not complete/)).toBeVisible();server.complete('source-1','PLAN','STALE');await page.reload();await expect(page.getByText('Plan is no longer current. Build a new plan.')).toBeVisible();await expect(page.getByRole('button',{name:'Review and confirm sync'})).toHaveCount(0);
});
for(const width of [1440,1024,768])test(`Remove Source confirmation, active blocker and tombstone at ${width}`,async({page,context},info)=>{
  const server=backend();await server.attach(context);await page.setViewportSize({width,height:900});
  await page.goto(url+'/sources/source-1/sync');await page.getByRole('button',{name:'Build plan',exact:true}).click();
  await page.goto(url+'/sources/source-1/configuration');await page.locator('.setting-remove').click();
  await page.getByRole('button',{name:'Remove Source',exact:true}).click();const dialog=page.getByRole('dialog');
  await expect(dialog.getByText('Wait for the active operation to finish.')).toBeVisible();
  await expect(dialog.getByRole('button',{name:'Confirm removal',exact:true})).toHaveCount(0);
  server.complete('source-1','PLAN');await dialog.getByRole('button',{name:'Review again',exact:true}).click();
  await page.getByRole('button',{name:'Remove Source',exact:true}).click();
  await expect(dialog.getByRole('textbox')).toHaveCount(0);await expect(dialog.getByRole('checkbox')).toHaveCount(0);
  await dialog.getByText('View every object',{exact:true}).click();
  await expect(dialog.getByText('VM · NetBox ID 9',{exact:true})).toBeVisible();
  await dialog.screenshot({path:info.outputPath('remove-confirmation.png')});
  await dialog.getByRole('button',{name:'Confirm removal',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Source and its NetBox objects deleted'})).toBeVisible();await expect(page.getByText(/Local stored credentials removed/)).toBeVisible();
  await page.reload();await expect(page.getByRole('heading',{name:'Source and its NetBox objects deleted'})).toBeVisible();await expect(page.getByRole('button',{name:'Build plan'})).toHaveCount(0);
  await page.screenshot({path:info.outputPath('removed-source.png'),fullPage:true});await page.getByRole('link',{name:'Back to Sources',exact:true}).click();expect(server.removed.has('source-1')).toBe(true);
});

for(const width of [1440,1024,768])test(`Durable operation states at ${width}`,async({page,context},info)=>{
  const server=backend();await server.attach(context);await page.setViewportSize({width,height:900});
  await page.goto(url+'/sources/source-1/sync');await page.getByRole('button',{name:'Build plan',exact:true}).click();
  await page.getByRole('button',{name:'Run discovery',exact:true}).click();await page.reload();
  await expect(page.getByText(/Run discovery.*Operation in progress/)).toBeVisible();await expect(page.getByText(/Build plan.*Operation in progress/)).toBeVisible();
  await page.screenshot({path:info.outputPath('operations-running.png'),fullPage:true});
  server.complete('source-1','PLAN');server.complete('source-1','DISCOVERY');await page.reload();
  await expect(page.getByText('Plan ready for review.')).toBeVisible();await page.screenshot({path:info.outputPath('operations-ready.png'),fullPage:true});
  await page.getByRole('button',{name:'Rebuild plan',exact:true}).click();server.complete('source-1','PLAN','FAILED');await page.reload();
  await expect(page.getByText(/The operation did not complete/)).toBeVisible();await page.screenshot({path:info.outputPath('operations-failed.png'),fullPage:true});
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true);
});

for(const width of [1440,1024,768])test(`Reserved Source ID is explained during registration at ${width}`,async({page,context},info)=>{
  const server=backend();await server.attach(context);await page.setViewportSize({width,height:900});
  await page.route('**/api/v1/sources/test-connection',route=>route.fulfill({json:previewResult}));
  await page.route('**/api/v1/sources',route=>route.request().method()==='POST'?route.fulfill({status:409,json:{error:{code:'SOURCE_ID_RESERVED'}}}):route.fallback());
  await installCatalog(page);
  await page.goto(url+'/sources/add');
  await page.getByRole('textbox',{name:'Hostname or IPv4 address'}).fill('host.example.test');
  await page.getByLabel('Token user (user@realm)').fill('user@realm');
  await page.getByLabel('Token name (without user prefix)').fill('test-token');
  await page.getByLabel('Token secret').fill('FAKE-SECRET');
  await page.getByRole('button',{name:'Continue',exact:true}).click();
  await selectPlacement(page);

  await page.getByRole('button',{name:'Add source',exact:true}).click();
  await expect(page.getByText('This Source ID was previously used and is reserved by a removed source.')).toBeVisible();
  await expect(page.getByRole('heading',{name:'Source registered',exact:true})).toHaveCount(0);
  await page.screenshot({path:info.outputPath('reserved-source-id.png'),fullPage:true});
});

for(const lang of ['en','ru'])for(const scenario of ['denied','server','invalid','transport'])
test(`operation state failure classification ${lang} ${scenario}`,async({page,context})=>{
 const server=backend();await server.attach(context);await page.goto(url+'/sources/source-1/sync');
 await page.getByRole('button',{name:'Build plan',exact:true}).click();
 await expect(page.locator('.operation-feedback')).toContainText('Operation in progress');
 await setLanguage(page,lang);
 await context.route('**/operations',route=>scenario==='transport'?route.abort('failed'):route.fulfill({status:scenario==='denied'?403:scenario==='server'?503:200,body:'REMOTE_SENTINEL'}));
 const reason=lang==='ru'?{denied:'Доступ к состоянию операции отклонён.',server:'Сервер не смог вернуть состояние операции.',invalid:'Не удалось проверить ответ о состоянии операции.',transport:'Ответ не получен.'}:{denied:'Access to operation state was denied.',server:'The server could not return operation state.',invalid:'The operation response could not be validated.',transport:'No response received.'};
 await expect(page.getByText(reason[scenario as keyof typeof reason],{exact:false})).toBeVisible();
 await expect(page.locator('.operation-uncertain')).toContainText(lang==='ru'?'Результат неизвестен':'Outcome unknown');
 await expect(page.locator('main')).not.toContainText('REMOTE_SENTINEL');
 await expect(page.locator('main')).not.toContainText(/Connection lost|Связь потеряна/);
 expect(server.calls).toHaveLength(1);
 await page.screenshot({path:`test-results/review-operation-${lang}-${scenario}.png`,fullPage:true});
 await context.unroute('**/operations');server.complete('source-1','PLAN');await page.reload();
 await expect(page.getByText(lang==='ru'?'План готов к проверке.':'Plan ready for review.')).toBeVisible();
 await expect(page.locator('.operation-uncertain')).toHaveCount(0);expect(server.calls).toHaveLength(1);
});


test('display name edit preserves case and source identity',async({page,context},info)=>{
 const server=backend();await server.attach(context);await page.goto(url+'/sources/source-1');
 await page.getByRole('button',{name:'Edit name',exact:true}).click();const dialog=page.getByRole('dialog',{name:'Edit name'});
 await dialog.getByLabel('Display name',{exact:true}).fill('MiXeD Source');
 await dialog.getByRole('button',{name:'Save',exact:true}).click();
 await expect(page.getByRole('heading',{name:'MiXeD Source',exact:true})).toBeVisible();
 expect(new URL(page.url()).pathname).toBe('/sources/source-1');
 await page.screenshot({path:info.outputPath('source-renamed.png'),fullPage:true});
});
test('name concurrency conflict requires reloading before retry',async({page,context})=>{
 const server=backend();await server.attach(context);
 await page.route('**/api/v1/sources/source-1/name',route=>route.fulfill({status:409,json:{error:{code:'SOURCE_LIFECYCLE_CONFLICT'}}}));
 await page.goto(url+'/sources/source-1');await page.getByRole('button',{name:'Edit name',exact:true}).click();
 const dialog=page.getByRole('dialog',{name:'Edit name'});await dialog.getByLabel('Display name',{exact:true}).fill('New name');
 await dialog.getByRole('button',{name:'Save',exact:true}).click();await expect(dialog.getByRole('alert')).toContainText('reopen');
 await expect(dialog.getByRole('button',{name:'Save',exact:true})).toBeDisabled();
});


for (const locale of ['en','ru']) test(`inventory conflict survives reload and blocks confirmation ${locale}`,async({page,context})=>{
  const server=backend();await server.attach(context);
  const now=new Date().toISOString();
  const participant={name:'VM Alpha',external_id:'shared-uuid',provider_object_id:'vm-1000',host_id:'host-uuid',interface:null,interface_id:null,address:null};
  server.slots.set('source-1PLAN',{operation_id:randomUUID(),source_instance:'source-1',operation_kind:'PLAN',status:'READY',started_at:now,updated_at:now,finished_at:now,safe_error_code:null,result:{...canonical('source-1'),apply_allowed:false,items:[{object_kind:'source',external_id:'shared-uuid',name:'Source 1',action:'BLOCKED',reason_code:'VM_IDENTITY',reason:'Inventory conflict',matched_object_id:null,before:[],after:[]}],conflicts:[{kind:'VM_IDENTITY',value:'shared-uuid',participants:[participant,{...participant,name:'VM Beta',provider_object_id:'vm-2000'}]}]}});
  await page.goto(url+'/sources/source-1/sync');
  if(locale==='ru') await setLanguage(page,'ru');
  const title=locale==='ru'?'План заблокирован: обнаружены конфликты':'Plan blocked: conflicts detected';
  await expect(page.getByRole('heading',{name:title})).toBeVisible();
  await page.locator('.conflict-summary summary').click();
  await expect(page.locator('.conflict-summary li').filter({hasText:'vm-1000'})).toBeVisible();
  await expect(page.locator('.conflict-summary li').filter({hasText:'vm-2000'})).toBeVisible();
  await expect(page.getByRole('button',{name:/Review and confirm sync|Проверить и подтвердить/})).toBeDisabled();
  await page.reload();await expect(page.getByRole('heading',{name:title})).toBeVisible();
  await page.goto(url+'/sources/source-1');await expect(page.getByText(title).first()).toBeVisible();
});

for(const locale of ['en','ru'])for(const sameInterface of [true,false])test(`compact IP conflict ${locale} same interface ${sameInterface}`,async({page,context},info)=>{
 const server=backend();await server.attach(context);await page.setViewportSize({width:390,height:844});
 await page.addInitScript(({locale})=>{localStorage.setItem('netbox-sync.language',locale);localStorage.setItem('netbox-sync.theme','dark');},{locale});
 const now=new Date().toISOString();const participant={name:'IY-RED_LL',external_id:'vm-identity',provider_object_id:'417',host_id:'host-proof',interface:'Network adapter 1',interface_id:'4000',address:'172.16.5.78/16'};
 const other=sameInterface?{...participant,address:'172.16.5.78/24'}:{...participant,name:'Other VM',external_id:'other-id',provider_object_id:'418'};
 server.slots.set('source-1PLAN',{operation_id:randomUUID(),source_instance:'source-1',operation_kind:'PLAN',status:'READY',started_at:now,updated_at:now,finished_at:now,safe_error_code:null,result:{...canonical('source-1'),apply_allowed:false,items:[{object_kind:'source',external_id:'IP',name:'Source 1',action:'BLOCKED',reason_code:'IP_ASSIGNMENT',reason:'Inventory conflict',matched_object_id:null,before:[],after:[]}],conflicts:[{kind:'IP_ASSIGNMENT',value:'172.16.5.78',participants:[participant,other]}]}});
 await page.goto(url+'/sources/source-1/sync');
 await expect(page.locator('.conflict-summary')).toHaveCount(1);
 await expect(page.locator('.conflict-summary h4')).toContainText(sameInterface?(locale==='ru'?'Разные маски одного IP':'Different masks for one IP'):(locale==='ru'?'Неоднозначное сопоставление IP':'Ambiguous IP mapping'));
 await expect(page.getByText(locale==='ru'?'План готов к проверке.':'Plan ready for review.',{exact:true})).toHaveCount(0);
 await expect(page.locator('.sync-filters')).toHaveCount(0);
 await expect(page.getByRole('button',{name:/Review and confirm sync|Проверить и подтвердить/})).toBeDisabled();
 await page.locator('.conflict-summary').screenshot({path:info.outputPath('ip-conflict.png')});
});


test('removal response loss and reload keep the original operation',async({page,context},info)=>{
  const server=backend();await server.attach(context);server.retirementControl.lose=true;
  let statusReads=0;await context.route('**/retirement-status',async route=>{statusReads++;await route.fallback();});
  await page.goto(url+'/sources/source-1/configuration');await page.locator('.setting-remove').click();
  await page.getByRole('button',{name:'Remove Source',exact:true}).click();
  const dialog=page.getByRole('dialog');await dialog.getByRole('button',{name:'Confirm removal',exact:true}).click();
  await expect(dialog.getByText(/The outcome is not confirmed|Removal is in progress/)).toBeVisible();
  await expect.poll(()=>statusReads,{timeout:12000}).toBeGreaterThan(0);
  const original=server.retirements.get('source-1').operation_id;
  expect(server.retirementControl.writes).toBe(1);
  await page.reload();await page.getByRole('button',{name:'Removal progress',exact:true}).click();
  await expect(dialog.getByText(/Removal is in progress/)).toBeVisible();
  expect(server.retirements.get('source-1').operation_id).toBe(original);
  expect(server.retirementControl.writes).toBe(1);
  await page.screenshot({path:info.outputPath('retirement-uncertain.png'),fullPage:true});
  server.finishRemoval('source-1');
  await expect(page).toHaveURL(url+'/sources',{timeout:12000});
  await expect(page.getByText(/Its Sync data is cleared/)).toBeVisible();
  expect(server.retirementControl.writes).toBe(1);
});


for(const language of ['en','ru'] as const)test(`automatic removal continuation ${language}`,async({page,context},info)=>{
  const server=backend();await server.attach(context);server.retirementControl.undelivered=true;
  await page.setViewportSize({width:390,height:844});
  await page.goto(url+'/sources/source-1/configuration');await page.locator('.setting-remove').click();await setLanguage(page,language);
  await page.getByRole('button',{name:language==='ru'?'Удалить источник':'Remove Source',exact:true}).click();
  const dialog=page.getByRole('dialog');
  await dialog.getByRole('button',{name:language==='ru'?'Подтвердить удаление':'Confirm removal',exact:true}).click();
  await expect(dialog.getByText(language==='ru'?/Сервер проверяет результат/:/The server checks its result/)).toBeVisible();
  expect(server.retirementControl.writes).toBe(0);
  const operation=server.retirements.get('source-1').operation_id;
  await dialog.getByRole('button',{name:language==='ru'?'Закрыть':'Close',exact:true}).click();
  await page.reload();
  await expect(page.getByText(language==='ru'?'Результат ещё не подтверждён. Сервер проверяет исходную квитанцию; не повторяйте удаление.':'The outcome is not confirmed. The server is checking the original receipt; do not repeat removal.',{exact:true})).toBeVisible();
  await page.screenshot({path:info.outputPath('automatic-continuation.png'),fullPage:true});
  // The real worker's receipt-driven continuation is tested in PostgreSQL/Compose.
  // This fixture publishes completion without any second browser mutation.
  server.finishRemoval('source-1');
  await expect(page).toHaveURL(url+'/sources',{timeout:12000});
  await expect(page.getByText(language==='ru'?/Его данные в Sync очищены/:/Its Sync data is cleared/)).toBeVisible();
  expect(server.retirementControl.writes).toBe(1);
  expect(server.retirements.get('source-1').operation_id).toBe(operation);
});


for(const language of ['en','ru'])test(`legacy credential consent is explicit ${language}`,async({page,context})=>{
 const server=backend();await server.attach(context);
 await page.goto(url+'/sources/source-1/configuration');await page.locator('.setting-remove').click();await setLanguage(page,language);
 await page.getByRole('button',{name:language==='ru'?'Удалить источник':'Remove Source',exact:true}).click();
 const dialog=page.getByRole('dialog'),record=server.retirements.get('source-1');
 record.state='SUCCEEDED';record.remove_credentials=false;record.safe_code='SOURCE_CREDENTIAL_CLEANUP_PENDING';server.retirementControl.writes=1;
 await dialog.getByRole('button',{name:language==='ru'?'Закрыть':'Close',exact:true}).click();
 await page.getByRole('button',{name:language==='ru'?'Ход удаления':'Removal progress',exact:true}).click();
 const confirm=dialog.getByRole('button',{name:language==='ru'?'Подтвердить очистку данных доступа':'Confirm credential cleanup',exact:true});
 await expect(confirm).toBeVisible();expect(record.remove_credentials).toBe(false);
 await confirm.click();
 await expect(page.getByRole('heading',{name:language==='ru'?'Источник и его объекты NetBox удалены':'Source and its NetBox objects deleted'})).toBeVisible();
 expect(record.remove_credentials).toBe(true);expect(server.retirementControl.writes).toBe(1);
});

for(const language of ['en','ru'])test(`visible dependency references ${language}`,async({page,context},info)=>{
 const server=backend();await server.attach(context);
 await context.route('**/inventory-review',route=>route.fulfill({json:{source_instance:'source-1',objects:[{kind:'vm',id:9,present:true,claimed:true}],dependencies:[{reason:'EXTERNAL_FIELD_UPDATE',model:'virtualization.virtualmachine',id:87,field:'primary_ip4'}]}}));
 await page.setViewportSize({width:768,height:900});await page.goto(url+'/sources/source-1/configuration');await page.locator('.setting-remove').click();await setLanguage(page,language);
 await page.getByText(language==='ru'?'Сведения о принадлежности':'Ownership details',{exact:true}).click();
 await page.getByRole('button',{name:language==='ru'?'Проверить объекты источника':'Inspect source objects',exact:true}).click();
 await expect(page.getByText(/virtualization.virtualmachine #87/)).toBeVisible();
 await expect(page.getByText(language==='ru'?'Зависимости, мешающие удалению':'Dependencies preventing removal',{exact:true})).toBeVisible();
 await page.screenshot({path:info.outputPath('dependency-details.png'),fullPage:true});
 expect(server.retirementControl.writes).toBe(0);
});

for (const language of ['en','ru']) test(`missing cluster explanation and automatic reconciliation ${language}`,async({page,context})=>{
 const server=backend();server.retirementControl.undelivered=true;
 await page.addInitScript(language=>localStorage.setItem('netbox-sync.language',language),language);
 await server.attach(context);
 await context.route('**/retirement-review',async route=>{
  const nonce=route.request().postDataJSON().operation_id;
  const result={source_instance:'source-1',operation_id:nonce,state:'READY',digest:'b'.repeat(64),revision:'a'.repeat(64),guard_instance:randomUUID(),manifest:{format:2,cluster_id:7,cluster_missing:true,retained_cluster:false,objects:[]}};
  server.retirements.set('source-1',result);await route.fulfill({json:result});
 });
 await page.goto(url+'/sources/source-1/configuration');await page.locator('.setting-remove').click();
 await page.getByRole('button',{name:language==='ru'?'Удалить источник':'Remove Source',exact:true}).click();
 await expect(page.getByText(language==='ru'?/Кластер уже отсутствует/:/The cluster is already absent/)).toBeVisible();
 await page.getByRole('button',{name:language==='ru'?'Подтвердить удаление':'Confirm removal',exact:true}).click();
 await page.reload();
 await expect(page.getByText(language==='ru'?'Результат ещё не подтверждён. Сервер проверяет исходную квитанцию; не повторяйте удаление.':'The outcome is not confirmed. The server is checking the original receipt; do not repeat removal.',{exact:true})).toBeVisible();
 server.finishRemoval('source-1');
 await expect(page).toHaveURL(/\/sources$/,{timeout:12000});expect(server.retirementControl.writes).toBe(1);
});

for (const language of ['en','ru']) test(`detached source objects explain removal refusal ${language}`,async({page,context})=>{
 const server=backend();await server.attach(context);
 await page.addInitScript(language=>localStorage.setItem('netbox-sync.language',language),language);
 await context.route('**/retirement-review',route=>route.fulfill({status:409,json:{error:{code:'RETIREMENT_SOURCE_OBJECTS_REMAIN'}}}));
 await page.goto(url+'/sources/source-1/configuration');await page.locator('.setting-remove').click();
 await page.getByRole('button',{name:language==='ru'?'Удалить источник':'Remove Source',exact:true}).click();
 await expect(page.getByRole('dialog').getByText(language==='ru'?/в NetBox остались связанные/:/source-related objects remain in NetBox/)).toBeVisible();
 await expect(page.getByRole('button',{name:language==='ru'?'Подтвердить удаление':'Confirm removal',exact:true})).toHaveCount(0);
 expect(server.retirementControl.writes).toBe(0);
});
