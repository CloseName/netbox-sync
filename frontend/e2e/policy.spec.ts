import {setLanguage} from './menu-helper';
import {previewResult} from './source-placement-fixture';
import {test,expect} from '@playwright/test';
for(const lang of ['en','ru'])for(const theme of ['light','dark'] as const)for(const width of [1440,1920])
test(`explicit destination permission ${lang} ${theme} ${width}`,async({page})=>{
 await page.setViewportSize({width,height:900});await page.emulateMedia({colorScheme:theme});
 let allowed=false,revision=1,policyWrites=0,probes=0,conflict=true;
 await page.route('**/api/v1/**',async route=>{
  const path=new URL(route.request().url()).pathname,method=route.request().method();
  if(path.endsWith('/auth/me'))return route.fulfill({json:{principal_id:'admin-fixture',username:'admin',role:'admin',provider:'local',permissions:['identity.manage','source.register','bootstrap.manage','policy.read','policy.write','source.probe']}});
  if(path.endsWith('/bootstrap'))return route.fulfill({json:{revision:1,status:'READY',completed:true,url:'https://netbox.test',read_token_present:true,apply_token_present:true,safe_code:null,validated_at:1,checks:[]}});
  if(path.endsWith('/policy')){
   if(method==='POST'){
    policyWrites++;const body=route.request().postDataJSON();
    expect(body.host).toBe('esxi.public.example');expect(body.expected_revision).toBe(revision);
    if(conflict){conflict=false;revision++;return route.fulfill({status:409,json:{error:{code:'POLICY_CONFLICT'}}});}
    allowed=body.operation!=='revoke';revision++;return route.fulfill({json:{revision}});
   }
   return route.fulfill({json:{revision,mode:'managed',ceiling:'public-ipv4',allowed_hosts:allowed?['esxi.public.example']:[],denied_cidrs:[],effective:{allowed_cidrs:['10.0.0.0/8'],allowed_hosts:allowed?['esxi.public.example']:[],denied_cidrs:[],allowed_suffixes:[]}}});
  }
  if(path.endsWith('/sources/test-connection')){probes++;return route.fulfill(allowed?{json:previewResult}:{status:422,json:{error:{code:'SOURCE_DESTINATION_DENIED'}}});}
  return route.fulfill({status:503,json:{error:{code:'UNAVAILABLE'}}});
 });
 await page.goto('/sources/add');await setLanguage(page,lang);
 await page.getByRole('combobox',{name:/Source type|Тип источника/}).selectOption('esxi');
 await page.locator('form input[pattern]').fill('esxi.public.example');
 async function probe(){await page.locator('input[name=username]').fill('netbox-sync');await page.locator('input[name=secret]').fill('fixture-only-password');await page.locator('form button.primary').click();}
 await probe();
 const settings=page.locator('.connection-notice a');
 await expect(settings).toBeVisible();expect(policyWrites).toBe(0);
 await expect(page.locator('.connection-step input[pattern]')).toHaveValue('esxi.public.example');
 await expect(page.locator('.connection-step input[name=secret]')).toHaveValue('fixture-only-password');
 await page.goto('/settings?section=destinations');
 const address=page.locator('.rc-settings form input');
 await address.fill('esxi.public.example');
 const allow=page.locator('.rc-settings form button.primary');
 await allow.click();
 await expect(page.locator('.rc-settings [role=alert]')).toBeVisible();
 expect(probes).toBe(1);
 await page.locator('.rc-settings .refresh-control').click();
 await expect(allow).toBeEnabled();await allow.click();
 await expect(page.getByText('esxi.public.example',{exact:true})).toBeVisible();
 expect(policyWrites).toBe(2);expect(probes).toBe(1);
 await expect(page.locator('input[type=password]')).toHaveCount(0);
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
 await page.locator('.rc-settings tbody button').click();
 await page.locator('.rc-settings tbody .rc-danger').click();
 await expect(page.locator('.rc-settings tbody tr')).toHaveCount(0);
 expect(policyWrites).toBe(3);
 expect(await page.evaluate(()=>JSON.stringify([localStorage,sessionStorage]).includes('fixture-only-password'))).toBe(false);
});
