import { isSource } from './sources.ts';
import type { Source } from './sources';

export const hostRegistrationMessages:Record<string,readonly [string,string]>={
  HOST_SOURCE_CLOSED:['This source was removed. Start a new registration.','Этот источник удалён. Начните новое добавление.'],
  HOST_INTEGRATION_UPGRADE_REQUIRED:['The NetBox integration needs an update before adding sources. Contact the NetBox administrator.','Для добавления источников нужно обновить интеграцию NetBox. Обратитесь к администратору NetBox.'],
  HOST_INTEGRATION_UNAVAILABLE:['NetBox integration could not be checked. Nothing was registered; try again when it is available.','Не удалось проверить интеграцию NetBox. Источник не добавлен; повторите после восстановления связи.'],
  HOST_ARCHIVE_RECHECK_REQUIRED:['Recheck the restored archive against NetBox before registering a host.','Перед добавлением хоста сверьте восстановленный архив с NetBox.'],
  HOST_SOURCE_ARCHIVE_REQUIRED:['Close the old registration before adding this host. Review and preserve its historical objects; observation alone does not authorize recovery.','Перед добавлением завершите старую регистрацию. Проверьте и сохраните её исторические объекты; одного наблюдаемого UUID недостаточно для восстановления.'],
 HOST_LEGACY_PLACEMENT_PROTECTED:['Legacy ownership in this placement is unproved. Choose a separate placement; isolation does not authorize adoption.','Принадлежность старых объектов в этом размещении не доказана. Выберите отдельное размещение; изоляция не разрешает присвоение объектов.'],
 HOST_SOURCE_REMOVED:['This host belongs to a removed source. An administrator must review recovery.','Хост связан с удалённым источником. Администратор должен проверить возможность восстановления.'],
 HOST_ALREADY_REGISTERED:['This host already belongs to a source. Open it; a removed source requires administrator recovery.','Этот хост уже связан с источником. Откройте его; удалённый источник должен восстановить администратор.'],
 HOST_IDENTITY_CONFLICT:['Several source records contain the same host identifier. Administrator reconciliation is required.','В нескольких записях источников сохранён один идентификатор хоста. Нужна сверка администратором.'],
 HOST_REGISTRATION_RESERVED:['An earlier registration reserved this host. Reconcile that attempt before adding it again.','Хост зарезервирован предыдущей попыткой добавления. Сначала нужно проверить её результат.'],
 HOST_IDENTITY_UNAVAILABLE:['A reliable host identity could not be verified. Registration is blocked.','Не удалось подтвердить надёжную идентичность хоста. Добавление заблокировано.'],
 HOST_REGISTRY_REVIEW_REQUIRED:['A legacy ESXi record has no UUID. It is not a confirmed duplicate. An administrator must review the old registration and its ownership evidence below.','У старой записи ESXi нет UUID. Это не подтверждённый дубль. Администратор должен проверить старую регистрацию и доказательства принадлежности её объектов ниже.'],
 HOST_REGISTRATION_INVALID:['Reload the registration form to obtain a request ID.','Перезагрузите форму добавления для получения идентификатора запроса.'],
};
export type HostConflict = {source_instance:string;state:'REGISTERED'|'REMOVED'};
export class HostRegistrationFailure extends Error {
 readonly code:string;readonly source:string|null;readonly conflicts:HostConflict[];
 constructor(code:string,source:string|null,conflicts:HostConflict[]=[]){super(code);this.code=code;this.source=source;this.conflicts=conflicts;}
}

export class SourceIdReservedError extends Error {
  constructor() { super('This Source ID was previously used and is reserved by a removed source.'); }
}

export class RegistrationFailure extends Error {
  readonly code:string;readonly uncertain:boolean;
  constructor(code:string,uncertain=false){super(code);this.code=code;this.uncertain=uncertain;}
}

export const connectionMessages = {
  SOURCE_PERMISSION_DENIED: ['Inventory access was denied. Verify host-root read permissions, inheritance and account access under lockdown.', 'Источник запретил чтение инвентаря. Проверьте права чтения корневого объекта хоста, наследование и допуск учётной записи в lockdown.'],
  HOST_IDENTITY_MISSING: ['ESXi returned no hardware UUID in summary or hardware data. Verify SMBIOS system UUID and inventory visibility on ESXi; names and IP addresses cannot replace it.', 'ESXi не вернул аппаратный UUID ни в сводке, ни в данных оборудования. Проверьте SMBIOS UUID системы и доступность инвентаря на ESXi; имя и IP не заменяют идентичность.'],
  HOST_IDENTITY_INVALID: ['ESXi returned an invalid or placeholder hardware UUID. Verify SMBIOS system identity on the host before retrying.', 'ESXi вернул некорректный или шаблонный аппаратный UUID. Проверьте SMBIOS-идентичность системы на хосте перед повтором.'],
  HOST_IDENTITY_INCONSISTENT: ['ESXi summary and hardware return different BIOS UUIDs. Read both properties again under the same service account and investigate the discrepancy before retrying; neither value was selected.', 'Сводка ESXi и данные оборудования возвращают разные BIOS UUID. Повторно прочитайте оба свойства под той же служебной учётной записью и выясните причину расхождения; ни одно значение не выбрано.'],
  HOST_INVENTORY_EMPTY: ['No ESXi host is visible. Verify host-root read permissions and account access under lockdown.', 'Не виден ни один хост ESXi. Проверьте права чтения корневого объекта и допуск учётной записи в lockdown.'],
  SOURCE_ADDRESS_INVALID: ['Use a bare hostname or IPv4 address, without a scheme, path or port.', 'Введите имя узла или IPv4 без схемы, пути и порта.'],
  SOURCE_DNS_FAILED: ['The source hostname could not be resolved. Check its spelling and ask the deployment operator to verify DNS.', 'Не удалось разрешить имя источника. Проверьте написание; оператор установки должен проверить DNS.'],
  SOURCE_CONNECTION_FAILED: ['Could not reach the source. Check hostname, DNS, routing and HTTPS service.', 'Не удалось подключиться к источнику. Проверьте имя, DNS, маршрутизацию и службу HTTPS.'],
  SOURCE_TIMEOUT: ['The source connection timed out. Check reachability and retry.', 'Источник не ответил вовремя. Проверьте доступность и повторите проверку.'],
  SOURCE_TLS_FAILED: ['TLS verification failed. Check certificate, hostname and trusted CA.', 'Ошибка проверки TLS. Проверьте сертификат, имя узла и доверенный центр сертификации.'],
  SOURCE_AUTH_FAILED: ['Authentication was rejected. Check username and password or token.', 'Источник отклонил вход. Проверьте пользователя и пароль или API-токен.'],
  SOURCE_DESTINATION_DENIED: ['The destination is blocked by policy. Review the separate destination permission below.', 'Адрес запрещён политикой доступа. Проверьте отдельное разрешение назначения ниже.'],
} as const;
export class SourceConnectionError extends Error {
  readonly code: keyof typeof connectionMessages;
  constructor(code: keyof typeof connectionMessages) { super(connectionMessages[code][0]); this.code = code; }
}

export interface ConnectionInput {
  source_type: 'proxmox' | 'esxi'; address: string; verify_ssl: boolean; port?: number;
  username: string; secret: string; token_id?: string; admin_mode?: "local"|"domain"; realm?: string; preview?: boolean; recovery_source?:string;
  rotate_source?: string;
  registration_resume?:{source_instance:string;registration_id:string};
}

export interface RegistrationInput {
  retained_digest?:string;automatic_placement?:boolean;create_cluster?:boolean; registration_id?:string;
  onboarding_token: string; source_type: 'proxmox' | 'esxi'; address: string; verify_ssl: boolean; port?: number;
  source_instance: string; name: string; sync_interval_seconds: number;
  site_slug: string; cluster_name: string; platform_slug: string; device_role_slug: string;
  device_type_slug: string; cluster_type_slug: string; confirm_sync_disabled: true;
  references?: Record<string, CatalogItem>; host_types?: Record<string, CatalogItem>;
}

async function post(path: string, payload: ConnectionInput | RegistrationInput | {onboarding_token:string;name:string;site_id?:number} | { onboarding_token: string } | {source_type: 'esxi' | 'proxmox'; address: string; port: number}): Promise<unknown> {
  let response: Response;
  try {
    response = await fetch(path, { method: 'POST', cache: 'no-store',
      headers: { 'Content-Type': 'application/json', 'X-NetBox-Sync-CSRF': 'same-origin' },
      body: JSON.stringify(payload), signal: AbortSignal.timeout(path==='/api/v1/sources'?40000:20000) });
  } catch { if(path==='/api/v1/sources')throw new RegistrationFailure('REGISTRATION_UNCERTAIN',true);throw new Error('Request failed or timed out. Registration outcome may require operator review.'); }
  if (!response.ok) {
    let detail:any;try{detail=(await response.clone().json())?.error;}catch{}
    if(response.status===409 && detail?.code==='COLLECTOR_EXISTS' && typeof detail.source==='string'){
      throw new ExistingCollector(detail.source);
    }
    if(typeof detail?.code==='string'&&Object.hasOwn(hostRegistrationMessages,detail.code)){
      const source=typeof detail.existing_source==='string'&&/^[a-z0-9][a-z0-9._-]{1,62}$/.test(detail.existing_source)?detail.existing_source:null;
      const conflicts:HostConflict[]=Array.isArray(detail.conflicts)?detail.conflicts.slice(0,100).filter((row:any)=>row&&typeof row.source_instance==='string'&&/^[a-z0-9][a-z0-9._-]{1,62}$/.test(row.source_instance)&&['REGISTERED','REMOVED'].includes(row.state)).map((row:any)=>({source_instance:row.source_instance,state:row.state})):[];
      throw new HostRegistrationFailure(detail.code,source,conflicts);
    }
    if (path === '/api/v1/sources/test-connection' || path === '/api/v1/sources/check-destination') {
      let code: unknown;
      try { code = (await response.clone().json())?.error?.code; } catch { /* safe fallback */ }
      if (typeof code === 'string' && Object.hasOwn(connectionMessages, code)) {
        throw new SourceConnectionError(code as keyof typeof connectionMessages);
      }
    }
    if(path==='/api/v1/sources'||path==='/api/v1/sources/review-placement'){
      let code='';try{code=(await response.clone().json()).error.code;}catch{}
      if(code==='REGISTRATION_CLUSTER_RETAINED')throw new RegistrationFailure(code,true);
      if(code.startsWith('CATALOG_'))throw new CatalogFailure(code);
      if(['ONBOARDING_TOKEN_INVALID','PROBE_RECEIPT_INVALID','AUTH_REQUIRED','AUTH_DENIED'].includes(code))throw new RegistrationFailure(code);
      if(response.status>=500)throw new RegistrationFailure('REGISTRATION_UNCERTAIN',true);
    }
    if (response.status === 409) {
      let code='';
      try { const value=await response.json(); if(typeof value?.error?.code==='string') code=value.error.code; } catch { /* safe fallback */ }
      if (code==='SOURCE_ID_RESERVED') throw new SourceIdReservedError();
      throw new Error('Source already exists or onboarding expired. Review before retrying.');
    }
    if (response.status === 403) throw new Error('Write access rejected. Check the configured tunnel origin.');
    throw new Error('Operation failed. Check configuration or ask the operator; credentials are not displayed.');
  }
  try { return await response.json(); }
  catch { if(path==='/api/v1/sources')throw new RegistrationFailure('REGISTRATION_UNCERTAIN',true);throw new Error('Unsupported server response.'); }
}

export async function cancelOnboarding(token: string): Promise<void> {
  const result = await post('/api/v1/sources/cancel-onboarding', { onboarding_token: token });
  if (typeof result !== 'object' || result === null || !('status' in result) || result.status !== 'cancelled') {
    throw new Error('Unsupported cancellation response.');
  }
}

export async function testConnection(input: ConnectionInput): Promise<string> {
  const result = await post('/api/v1/sources/test-connection', input);
  if (typeof result !== 'object' || result === null || !('status' in result) || result.status !== 'success'
    || !('onboarding_token' in result) || typeof result.onboarding_token !== 'string'
    || !/^[A-Za-z0-9_-]{20,128}$/.test(result.onboarding_token)) throw new Error('Unsupported server response.');
  return result.onboarding_token;
}

export async function registerSource(input: RegistrationInput): Promise<Source> {
  if (input.confirm_sync_disabled !== true) throw new Error('Explicit confirmation is required.');
  const result = await post('/api/v1/sources', input);
  if (!isSource(result) || result.source_instance !== input.source_instance || result.sync_enabled
    || !result.enabled || result.legacy_identity_owner) throw new RegistrationFailure('REGISTRATION_UNCERTAIN',true);
  return result;
}

export interface CatalogItem { suggested?:boolean; id:number; name:string; slug:string; fingerprint:string;
 manufacturer:{id:number;name:string}|null; type:{id:number;name:string}|null;
 scope_type:string|null;scope_id:number|null;site:{id:number;name:string}|null;scope:{id:number;name:string}|null; }
export interface HostPreview {id:string;name:string|null;manufacturer:string|null;model:string|null;version:string|null;cpu:string|null;memory_bytes:number;}
export interface SourcePreview {provider:'esxi'|'proxmox';name:string|null;cluster:string|null;hosts:HostPreview[];}
export interface CatalogPage {items:CatalogItem[];count:number;offset:number;more:boolean;url:string;}
const catalogCodes=['CATALOG_CLUSTER_REVIEW_REQUIRED','CATALOG_CHANGED','CATALOG_SELECTION_REQUIRED','CATALOG_HOST_MAPPING_REQUIRED','CATALOG_CLUSTER_SCOPE_MISMATCH','CATALOG_CLUSTER_AMBIGUOUS','CATALOG_PERMISSION_DENIED','CATALOG_AUTH_FAILED','CATALOG_TLS_FAILED','CATALOG_NETWORK_UNREACHABLE','CATALOG_RESPONSE_INVALID','CATALOG_UNAVAILABLE'];
export class CatalogFailure extends Error {readonly code:string;constructor(code:string){const safe=catalogCodes.includes(code)?code:'CATALOG_UNAVAILABLE';super(safe);this.code=safe;}}
let activeCatalog=0;const catalogQueue:Array<()=>void>=[];
export async function catalog(kind:string,search:string,offset:number,signal:AbortSignal):Promise<CatalogPage>{
 if(activeCatalog>=3)await new Promise<void>(resolve=>catalogQueue.push(resolve));
 activeCatalog++;
 try {signal.throwIfAborted();
 const response=await fetch(`/api/v1/catalog/${kind}?${new URLSearchParams({search,offset:String(offset)})}`,{cache:'no-store',signal});
 if(!response.ok){let code='CATALOG_UNAVAILABLE';try{code=(await response.json()).error.code;}catch{}throw new CatalogFailure(code);}
 const value=await response.json();
 if(!Array.isArray(value.items)||value.items.length>20||!Number.isInteger(value.count)||typeof value.more!=='boolean')throw new CatalogFailure('CATALOG_RESPONSE_INVALID');
 return value;
 } finally {activeCatalog--;catalogQueue.shift()?.();}
}
class ExistingCollector extends Error {}

export async function inspectConnection(input:ConnectionInput, confirmRotation?:(source:string)=>boolean):Promise<{onboarding_token:string;preview:SourcePreview;suggested_source_instance:string;expires_in_seconds?:number}>{
 if(input.admin_mode && confirmRotation){
   try {
     return await inspectConnection(input);
   } catch(error) {
     if(!(error instanceof ExistingCollector) || !confirmRotation(error.message)) throw error;
     return inspectConnection({...input,rotate_source:error.message});
   }
 }
 const value=await post('/api/v1/sources/test-connection',{...input,preview:true}) as {onboarding_token:string;preview:SourcePreview;suggested_source_instance:string};
 if(!value||typeof value.onboarding_token!=='string'||!value.preview||!Array.isArray(value.preview.hosts)||!value.preview.hosts.length||value.preview.hosts.length>16)throw new Error('Host information is unavailable; no source was registered.');
 return value;
}

export async function reviewPlacement(onboarding_token:string,references:Record<string,CatalogItem>,host_types:Record<string,CatalogItem>,create_cluster=false){
 const result=await post('/api/v1/sources/review-placement',{onboarding_token,references,host_types,create_cluster});
 if(typeof result!=='object'||result===null||!('valid' in result)||result.valid!==true)throw new CatalogFailure('CATALOG_RESPONSE_INVALID');
}

export async function checkDestination(input:{source_type:'esxi'|'proxmox';address:string;port:number}){
 const result=await post('/api/v1/sources/check-destination',input);if(typeof result!=='object'||result===null||!('allowed' in result)||result.allowed!==true)throw new Error('Destination not confirmed');
}


export async function resolvePlacement(input:{target?:string;prepare?:boolean;onboarding_token:string;name:string;site_id?:number;host_types?:Record<string,CatalogItem>}):Promise<any>{
 return post('/api/v1/sources/resolve-placement',input);
}
