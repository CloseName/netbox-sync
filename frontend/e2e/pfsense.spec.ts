import {test,expect} from './auth-fixture';
import {source} from '../tests/fixtures.mjs';
test('source categories and pfSense setup keep credentials out of repeated collection',async({page})=>{
 const calls:any[]=[];
 await page.route('**/api/v1/**',route=>{
 const path=new URL(route.request().url()).pathname;
 if(path==='/api/v1/bootstrap')return route.fulfill({json:{status:'READY',completed:true,revision:1,url:'https://nb.test',read_token_present:true,apply_token_present:true,safe_code:null,checks:[],validated_at:1}});
 if(path==='/api/v1/sources')return route.fulfill({json:{sources:[{...source(),type:'esxi'},{...source(2),type:'proxmox'}]}});
 if(path==='/api/v1/pfsense')return route.fulfill({json:{count:1,items:[{id:2609,name:'Service-pfSense',cluster:'PVE-INFRA-TEST',site:'Selectel',address:'10.24.0.1',url:'https://nb.test/virtualization/virtual-machines/2609/'}]}});
 if(path==='/api/v1/policy')return route.fulfill({json:{revision:1}});
 if(path.startsWith('/api/v1/pfsense/')&&path.endsWith('/status'))return route.fulfill({json:calls.length?{status:'CONNECTED',ssh_port:2233}:{status:'NOT_CONNECTED'}});
 if(path.startsWith('/api/v1/pfsense/')&&path.endsWith('/connect')||path.endsWith('/collect')||path.startsWith('/api/v1/pfsense/')&&path.endsWith('/schedule')){calls.push(route.request().postDataJSON());return route.fulfill({json:{status:'CONNECTED',ssh_port:2233,collected_at:'2026-10-04T00:00:00Z'}});}
 return route.fulfill({json:{}});
 });
 await page.setViewportSize({width:1920,height:1080});
 await page.goto('/sources');
 const filters=page.locator('.provider-filters');
 for(const provider of ['ESXi','Proxmox','pfSense'])await expect(filters.getByText(new RegExp(provider+'\\s*1'))).toBeVisible();
 await filters.getByRole('button',{name:/pfSense/}).click();
 const selected=page.locator('.sidebar [aria-current="page"]');
 await expect(selected).toHaveCount(1);
 await expect(selected).toHaveText('Sources');
 const sourceIcon=await selected.locator('svg').boundingBox();
 const overviewIcon=await page.getByRole('link',{name:'Problems',exact:true}).locator('svg').boundingBox();
 expect(sourceIcon!.x).toBe(overviewIcon!.x);
 await page.screenshot({path:'test-results/aligned-pfsense-1920.png'});
 await page.getByRole('link',{name:'Service-pfSense'}).click();
 await page.getByRole('button',{name:'Connection',exact:true}).click();
 await expect(page.locator('.provider-form')).toContainText('pfSense CE 2.6.0+');
 await page.screenshot({path:'test-results/pfsense-connection.png'});
 await page.getByLabel('Administrator (LDAP or local)',{exact:true}).fill('admin@example.test');
 await page.getByLabel('Password',{exact:true}).fill('not-a-real-password');
 await page.getByRole('button',{name:'Set up and collect',exact:true}).click();
 await expect(page.getByRole('dialog')).not.toBeVisible();
 await expect(page.getByRole('status').filter({hasText:'Collection completed'})).toBeVisible();
 await page.getByRole('button',{name:'Connection',exact:true}).click();
 await page.getByRole('button',{name:'Edit connection'}).click();
 await expect(page.getByLabel('Password',{exact:true})).toHaveValue('');
 await page.getByRole('button',{name:'Overview'}).click();
 await page.getByRole('button',{name:'Collect now',exact:true}).click();
 await expect.poll(()=>calls.length).toBe(2);
 expect(calls[0].username).toBe('admin@example.test');expect(calls[0].verify_tls).toBe(true);
 expect(calls[1]).toEqual({policy_revision:1});
 await page.getByRole('button',{name:'Schedule',exact:true}).click();
 await page.getByLabel('Collect automatically',{exact:true}).uncheck();
 await page.getByRole('button',{name:'Save schedule',exact:true}).click();
 await expect.poll(()=>calls.length).toBe(3);
 expect(calls[2]).toEqual({sync_enabled:false,interval_minutes:60,policy_revision:1});
 await expect(page.getByRole('dialog')).not.toBeVisible();
 await selected.click();
 for(const provider of ['Proxmox','ESXi']){
  await filters.getByRole('button',{name:new RegExp(provider)}).click();
  await expect(page).toHaveURL(new RegExp('provider='+provider.toLowerCase()));
  await expect(filters.locator('[aria-pressed=true]')).toContainText(provider);
 }
 await page.getByRole('link',{name:'Problems',exact:true}).click();
 await expect(selected).toHaveCount(1);
 await expect(selected).toContainText('Problems');
});

test('can leave card while status request is pending',async({page})=>{
 await page.route('**/api/v1/**',route=>{
  const path=new URL(route.request().url()).pathname;
  if(path==='/api/v1/bootstrap')return route.fulfill({json:{status:'READY',completed:true,revision:1,url:'https://nb.test',read_token_present:true,apply_token_present:true,safe_code:null,checks:[],validated_at:1}});
  if(path==='/api/v1/sources')return route.fulfill({json:{sources:[]}});
  if(path==='/api/v1/pfsense')return route.fulfill({json:{count:1,items:[{id:2609,name:'Service-pfSense',cluster:'PVE-INFRA-TEST',site:'Selectel',address:'10.24.0.1',url:'https://nb.test/virtualization/virtual-machines/2609/'}]}});
  if(path.startsWith('/api/v1/pfsense/')&&path.endsWith('/status'))return; // Intentionally pending; no server mutation.
  return route.fulfill({json:{}});
 });
 await page.goto('/sources/pfsense#vm-2609');
 await expect(page.locator('.pf-workspace .refresh-control')).toBeDisabled();
 await page.getByRole('link',{name:/← pfSense/}).click();
 await expect(page).toHaveURL(/sources[?]provider=pfsense/);
 await expect(page.locator('.pf-workspace')).toHaveCount(0);
});
