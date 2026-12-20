import {openUserMenu,setLanguage} from './menu-helper';
import {test,expect} from '@playwright/test';
const read=['source.read','run.read','diagnostics.read'];
const operate=[...read,'source.plan','source.apply'];
const admin=[...operate,'identity.manage','bootstrap.manage','policy.read','policy.write','source.register','source.configure','source.schedule','source.remove'];
const config={enabled:false,host:'directory.example.test',port:636,bind_dn:'cn=reader,dc=example,dc=test',user_base:'ou=people,dc=example,dc=test',group_base:'ou=groups,dc=example,dc=test',user_attribute:'sAMAccountName',user_object_class:'user',group_object_class:'group',member_attribute:'member',identity_attribute:'objectGUID',account_control_attribute:'userAccountControl',ca_pem:'',group_dn:'cn=operators,ou=groups,dc=example,dc=test'};
for(const lang of ['en','ru'])for(const theme of ['light','dark'] as const)for(const width of [1440,390])
test(`LDAP settings test save and roles ${lang} ${theme} ${width}`,async({page})=>{
 await page.setViewportSize({width,height:900});await page.emulateMedia({colorScheme:theme});
 let saved=structuredClone(config),revision=1,tests=0,writes=0;
 await page.route('**/api/v1/**',async route=>{
  const path=new URL(route.request().url()).pathname;
  if(path.endsWith('/auth/me'))return route.fulfill({json:{principal_id:'admin',username:'admin',role:'admin',provider:'local',permissions:admin}});
  if(path.endsWith('/bootstrap'))return route.fulfill({json:{revision:1,status:'READY',completed:true,url:'https://netbox.example.test',read_token_present:true,apply_token_present:true,safe_code:null,checks:[],validated_at:1}});
  if(path.endsWith('/settings/ldap/test')){tests++;return route.fulfill({json:{ok:true,expires_in:300}});}
  if(path.endsWith('/settings/ldap')){
   if(route.request().method()==='POST'){writes++;const body=route.request().postDataJSON();expect(body.expected_revision).toBe(revision);expect(body.bind_password).toBe('');saved=body.config;revision++;}
   return route.fulfill({json:{revision,config:saved,bind_secret_present:true,roles:{viewer:read,operator:operate,admin}}});
  }
  return route.fulfill({status:503,json:{error:{code:'UNAVAILABLE'}}});
 });
 await page.goto('/settings?section=directory');await setLanguage(page,lang);
 const t=(en:string,ru:string)=>lang==='ru'?ru:en;
 const password=page.getByLabel(t('Bind account password','Пароль служебной записи'),{exact:true});
 await expect(password).toHaveValue('');
 await page.getByLabel(t('Enable corporate sign-in','Включить корпоративный вход')).check();
 const save=page.getByRole('button',{name:t('Save settings','Сохранить настройки'),exact:true});
 await expect(save).toBeDisabled();
 await page.getByRole('button',{name:t('Check configuration','Проверить конфигурацию'),exact:true}).click();
 await expect(save).toBeEnabled();await save.click();
 await expect(page.getByRole('status')).toContainText(t('Saved.','Сохранено.'));
 await expect(password).toHaveValue('');expect(tests).toBe(1);expect(writes).toBe(1);
 await page.screenshot({path:`test-results/ldap-saved-${lang}-${theme}-${width}.png`,fullPage:true});
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
 await page.getByRole('button',{name:t('Access / Roles','Доступ / Роли'),exact:true}).click();
 await expect(page.getByRole('heading',{name:t('Built-in roles','Встроенные роли')})).toBeVisible();
 await expect(page.locator('article')).toHaveCount(3);
 await page.screenshot({path:`test-results/ldap-roles-${lang}-${theme}-${width}.png`,fullPage:true});
});
for(const role of ['viewer','operator'])test(`restricted navigation ${role}`,async({page})=>{
 let privilegedReads=0;
 await page.route('**/api/v1/**',route=>{
  const path=new URL(route.request().url()).pathname;
  if(path.endsWith('/auth/me'))return route.fulfill({json:{principal_id:'person',username:'person',role,provider:'ldap',permissions:role==='viewer'?read:operate}});
  if(path.includes('/settings/')||path.endsWith('/bootstrap'))privilegedReads++;
  if(path.endsWith('/sources'))return route.fulfill({json:[]});
  return route.fulfill({status:503,json:{error:{code:'UNAVAILABLE'}}});
 });
 await page.goto('/settings?section=directory');await setLanguage(page,'en');
 await expect(page.getByText('You do not have permission to open this section.')).toBeVisible();
 await expect(page.getByRole('link',{name:'Settings',exact:true})).toHaveCount(0);
 await page.goto('/sources/add');await expect(page.getByText('You do not have permission to open this section.')).toBeVisible();
 expect(privilegedReads).toBe(0);
});

for(const failure of ['AUTH_UNAVAILABLE','LDAP_TLS_FAILED','API_VALIDATION_FAILED','AUTH_DENIED','timeout'])test(`LDAP draft survives ${failure}`,async({page})=>{
 let requests=0,code=failure;
 await page.route('**/api/v1/**',async route=>{
  const path=new URL(route.request().url()).pathname;
  if(path.endsWith('/auth/me'))return route.fulfill({json:{principal_id:'draft-owner',username:'admin',role:'admin',permissions:admin}});
  if(path.endsWith('/bootstrap'))return route.fulfill({json:{revision:1,status:'ATTENTION',completed:true,url:'https://netbox.example.test',read_token_present:true,apply_token_present:true,safe_code:'NETWORK_UNREACHABLE',checks:[]}});
  if(path.endsWith('/settings/ldap/test')){requests++;if(code==='timeout')return route.abort('timedout');if(code==='OK')return route.fulfill({json:{ok:true}});return route.fulfill({status:code==='AUTH_DENIED'?403:code==='API_VALIDATION_FAILED'?422:503,json:{error:{code}}});}
  if(path.endsWith('/settings/ldap'))return route.fulfill({json:{revision:1,config,bind_secret_present:true,roles:{viewer:read,operator:operate,admin}}});
  return route.fulfill({status:503,json:{error:{code:'AUTH_UNAVAILABLE'}}});
 });
 await page.goto('/settings?section=directory');await expect(page.getByRole('heading',{name:'Corporate directory'})).toBeVisible();
 await page.getByLabel('Directory hostname',{exact:true}).fill('edited.example.test');
 await page.getByLabel('Bind account password',{exact:true}).fill('transient-secret');
 await page.getByLabel('Group DN',{exact:true}).fill('');
 await page.getByRole('button',{name:'Check configuration',exact:true}).click();
 expect(requests).toBe(0);await expect(page.getByText('Enter the permitted Group DN.')).toBeVisible();
 await page.getByLabel('Group DN',{exact:true}).fill(config.group_dn);
 await page.getByLabel('Trusted CA certificates (PEM)',{exact:true}).fill('not a certificate');
 await page.getByRole('button',{name:'Check configuration',exact:true}).click();expect(requests).toBe(0);
 await page.getByLabel('Trusted CA certificates (PEM)',{exact:true}).fill('');
 await page.getByRole('button',{name:'Check configuration',exact:true}).click();
 await expect(page.getByRole('button',{name:'Check configuration',exact:true})).toBeEnabled();expect(requests).toBe(1);
 await expect(page.getByLabel('Directory hostname',{exact:true})).toHaveValue('edited.example.test');
 await expect(page.getByRole('heading',{name:'Sign in',exact:true})).toHaveCount(0);
 await page.getByRole('button',{name:'Reload settings'}).click();await expect(page.getByRole('button',{name:'Keep editing'})).toBeVisible();await page.getByRole('button',{name:'Keep editing'}).click();
 code='OK';await page.getByRole('button',{name:'Check configuration',exact:true}).click();
 await expect(page.getByRole('status')).toContainText('Checked, not saved.');
 expect(await page.evaluate(()=>JSON.stringify([localStorage,sessionStorage]).includes('transient-secret'))).toBe(false);
});

test('expired session restores only the same principal non-secret draft',async({page})=>{
 let actor='first',signed=true;
 await page.route('**/api/v1/**',r=>{
  const path=new URL(r.request().url()).pathname;
  if(path.endsWith('/auth/status'))return r.fulfill({json:{enrollment_available:false}});
  if(path.endsWith('/auth/me'))return r.fulfill({status:signed?200:401,json:signed?{principal_id:actor,username:actor,role:'admin',permissions:admin}:{error:{code:'AUTH_REQUIRED'}}});
  if(path.endsWith('/auth/login')){signed=true;actor=r.request().postDataJSON().username;return r.fulfill({json:{authenticated:true}});}
  if(path.endsWith('/bootstrap'))return r.fulfill({json:{revision:1,status:'READY',completed:true,url:'https://netbox.example.test',read_token_present:true,apply_token_present:true,safe_code:null,checks:[]}});
  if(signed&&path.endsWith('/diagnostics'))return r.fulfill({status:503,json:{}});
  if(signed&&path.endsWith('/sources'))return r.fulfill({json:{sources:[]}});
  if(signed&&path.endsWith('/pfsense'))return r.fulfill({json:{count:0,items:[]}});
  if(path.endsWith('/settings/ldap'))return r.fulfill({json:{revision:1,config,bind_secret_present:true,roles:{viewer:read,operator:operate,admin}}});
  return r.fulfill({status:401,json:{error:{code:'AUTH_REQUIRED'}}});
 });
 await page.goto('/settings?section=directory');await page.getByLabel('Directory hostname',{exact:true}).fill('retained.example.test');await page.getByLabel('Bind account password',{exact:true}).fill('memory-only-value');
 for(const name of ['first','second']){
  signed=false;await page.evaluate(()=>fetch('/api/v1/policy'));
  await page.locator('[name=username]').fill(name);await page.locator('[name=password]').fill('temporary-login');await page.getByRole('button',{name:'Sign in',exact:true}).click();
  await expect(page.getByLabel('Directory hostname',{exact:true})).toHaveValue(name==='first'?'retained.example.test':config.host);
  await expect(page.getByLabel('Bind account password',{exact:true})).toHaveValue('');
 }
});
