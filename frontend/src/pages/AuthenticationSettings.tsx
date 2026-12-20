import {useEffect,useState} from 'react';
import {authRequest,usePrincipal} from '../AuthGate';
import {useLanguage} from '../ui/language';
type Role='viewer'|'operator'|'admin';
type Config={enabled:boolean;host:string;port:number;bind_dn:string;user_base:string;group_base:string;user_attribute:string;user_object_class:string;group_object_class:string;member_attribute:string;identity_attribute:string;account_control_attribute:string;ca_pem:string;group_dn:string};
type Settings={revision:number;config:Config;bind_secret_present:boolean;roles:Record<Role,string[]>};
const drafts=new Map<string,Config>();
export function AuthenticationSettings(){
 const actor=usePrincipal()?.principal_id??'';
 const [lang]=useLanguage(),t=(en:string,ru:string)=>lang==='ru'?ru:en;
 const [state,setState]=useState<Settings|null>(null),[config,setConfig]=useState<Config|null>(null),[password,setPassword]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState(''),[checked,setChecked]=useState(false),[notice,setNotice]=useState(''),[tab,setTab]=useState<'ldap'|'roles'>('ldap'),[action,setAction]=useState(''),[invalid,setInvalid]=useState<Record<string,string>>({});
 const dirty=!!config&&!!state&&JSON.stringify(config)!==JSON.stringify(state.config);
 useEffect(()=>{if(config&&actor){if(dirty)drafts.set(actor,structuredClone(config));else drafts.delete(actor);}},[config,dirty,actor]);
 const errors:Record<string,string>={API_VALIDATION_FAILED:t('Review the highlighted fields. The server did not accept the form.','Проверьте отмеченные поля. Сервер не принял форму.'),AUTH_UNAVAILABLE:t('Authentication service is temporarily unavailable. Your draft is retained.','Служба входа временно недоступна. Черновик сохранён.'),AUTH_DENIED:t('You do not have permission to change these settings.','У вас нет прав на изменение этих настроек.'),LDAP_INVALID:t('Review all fields. Check the exact configuration before enabling. Re-enter the bind password when changing the server, bind DN or CA.','Проверьте поля и точную конфигурацию перед включением. При изменении сервера, DN или CA введите пароль привязки заново.'),LDAP_CONFLICT:t('Settings changed in another session. Reload and review before saving.','Настройки изменены в другой сессии. Загрузите и проверьте актуальные данные.'),LDAP_TLS_FAILED:t('CA or hostname verification failed. Keep certificate verification enabled.','Не пройдена проверка CA или имени сервера. Проверку сертификатов отключать нельзя.'),LDAP_BIND_FAILED:t('The directory rejected the service account credential.','Каталог отклонил учётные данные служебной записи.'),LDAP_ACCESS_DENIED:t('The search bases or mapped groups could not be verified. Check read permissions and DNs.','Не удалось проверить области поиска или группы. Проверьте DN и права чтения.'),LDAP_UNAVAILABLE:t('The directory is unavailable or the check timed out.','Каталог недоступен или истёк срок проверки.'),AUTH_REQUIRED:t('Sign in again before changing authentication settings.','Войдите заново перед изменением настроек входа.')};
 async function reload(initial=false){setBusy(true);setAction('reload');setError('');setNotice('');try{const next=await authRequest('settings/ldap');setState(next);setConfig(initial&&drafts.has(actor)?structuredClone(drafts.get(actor)!):next.config);setPassword('');setChecked(false);setInvalid({});setNotice(initial&&drafts.has(actor)?t('Unsaved draft restored. Check it again before saving.','Восстановлен несохранённый черновик. Проверьте его перед сохранением.'):'');}catch(e){setError(e instanceof Error?e.message:'AUTH_UNAVAILABLE');}finally{setBusy(false);setAction('');}}
 useEffect(()=>{void reload(true);},[actor]);
 function update<K extends keyof Config>(key:K,value:Config[K]){setConfig(c=>c?{...c,[key]:value}:c);setChecked(false);setNotice('');setInvalid({});}
 async function send(test:boolean){if(!config||!state)return;
 const issues:Record<string,string>={};
 for(const key of ['host','bind_dn','user_base','group_base','user_attribute','user_object_class','group_object_class','member_attribute','identity_attribute','account_control_attribute'] as const){if(!config[key].trim())issues[key]=t('Required field','Обязательное поле');}
 if(!config.group_dn?.trim())issues.group_dn=t('Enter the permitted Group DN.','Введите DN разрешённой группы.');
 if(config.ca_pem.trim()&&!/^(?:\s*-----BEGIN CERTIFICATE-----[A-Za-z0-9+/=\s]+-----END CERTIFICATE-----\s*)+$/.test(config.ca_pem))issues.ca_pem=t('Provide PEM certificates only.','Введите сертификаты в формате PEM.');
 if(!Number.isInteger(config.port)||config.port<1||config.port>65535)issues.port=t('Use a port from 1 to 65535.','Порт должен быть от 1 до 65535.');
 setInvalid(issues);if(Object.keys(issues).length){setError('API_VALIDATION_FAILED');return;}setAction(test?'check':'save');setBusy(true);setError('');setNotice('');try{const next=await authRequest('settings/ldap'+(test?'/test':''),{expected_revision:state.revision,config,bind_password:password});if(test){setChecked(true);setNotice(t('Checked, not saved. The check is valid for five minutes; user login is tested separately.','Проверено, ещё не сохранено. Проверка действует пять минут; вход пользователя проверяется отдельно.'));}else{setState(next);setConfig(next.config);setPassword('');setChecked(false);drafts.delete(actor);setNotice(next.config.enabled?t('Saved. Corporate sign-in is enabled.','Сохранено. Корпоративный вход включён.'):t('Saved. Corporate sign-in is disabled.','Сохранено. Корпоративный вход выключен.'));}}catch(e){const code=e instanceof Error?e.message:'AUTH_UNAVAILABLE';setError(code);if(code==='LDAP_TLS_FAILED')setInvalid({ca_pem:errors.LDAP_TLS_FAILED});if(code==='LDAP_BIND_FAILED')setInvalid({password:errors.LDAP_BIND_FAILED});}finally{setBusy(false);setAction('');}}
 function field(key:keyof Config,en:string,ru:string){return <label key={key}>{t(en,ru)}<input aria-label={t(en,ru)} value={String(config?.[key]??"")} onChange={e=>update(key,e.target.value as never)} autoComplete="off" maxLength={key==='host'?253:1024} aria-invalid={!!invalid[key]}/>{invalid[key]&&<span className="field-error">{invalid[key]}</span>}</label>}
 async function synchronize(){
  if(busy)return;
  setBusy(true);setAction('sync');setError('');setNotice('');
  try{const result=await authRequest('users/sync',{});setNotice(t('Members synchronized','Участники синхронизированы')+' · '+result.count)}
  catch(e){setError(e instanceof Error?e.message:'AUTH_UNAVAILABLE')}
  finally{setAction('');setBusy(false)}
 }
 return <main className="ldap-settings">
 <nav className="source-tabs" aria-label={t('Settings sections','Разделы настроек')}><button aria-current={tab==='ldap'?'page':undefined} onClick={()=>setTab('ldap')}>LDAP</button><button aria-current={tab==='roles'?'page':undefined} onClick={()=>setTab('roles')}>{t('Access / Roles','Доступ / Роли')}</button></nav>
 {error&&(!config||tab==='roles')&&<p role="alert">{errors[error]??t('Request not confirmed. Reload current state before repeating a change.','Запрос не подтверждён. Загрузите актуальное состояние перед повторным изменением.')}</p>}{notice&&tab==='roles'&&<p role="status">{notice}</p>}
 {!config||!state?<p>{t('Loading settings…','Загружаем настройки…')}</p>:tab==='roles'?<section className="panel"><h2>{t('Built-in roles','Встроенные роли')}</h2>{(['viewer','operator','admin'] as Role[]).map(role=><article key={role}><h3>{t({viewer:'Viewer',operator:'Operator',admin:'Admin'}[role],{viewer:'Наблюдатель',operator:'Оператор',admin:'Администратор'}[role])}</h3><p>{role==='viewer'?t('Read sources, discovery, plans, history and diagnostics. No operations or changes.','Просмотр источников, обнаружения, планов, истории и диагностики. Без запуска операций и изменений.'):role==='operator'?t('Viewer access plus adding sources, schedules, Discovery, Build Plan and reviewed Sync Now.','Права наблюдателя, добавление источников, расписания, обнаружение, план и синхронизация подтверждённого плана.'):t('Operator access plus onboarding, sources, credentials, schedules, destination policy and authentication settings.','Права оператора, настройка NetBox, источников, учётных данных, расписаний, разрешённых адресов и входа.')}</p></article>)}<p>{t('Roles are assigned individually in Users. Group membership permits access but never grants an elevated role.','Роли назначаются индивидуально в разделе «Пользователи». Членство в группе разрешает вход, но не повышает роль.')}</p></section>:<section className="panel">
 <form onSubmit={e=>{e.preventDefault();void send(false);}}><fieldset disabled={busy}>
 <label className="ldap-enable"><input type="checkbox" checked={config.enabled} onChange={e=>update('enabled',e.target.checked)}/>{t('Enable corporate sign-in','Вход через LDAPS')}</label>
 <div className="ldap-fields endpoint-grid">{field('host','Directory server','Сервер каталога')}
  <label>{t('LDAPS port','Порт')}<input type="number" min={1} max={65535} value={config.port} onChange={e=>update('port',Number(e.target.value))}/></label></div>
 {field('group_dn','Allowed group DN','Разрешённая группа · DN')}
 <p className="muted">{t('Direct members only. New users start as viewers.','Только прямые участники. Новые пользователи получают роль «Наблюдатель».')}</p>
 <h3>{t('Connection and search','Подключение и поиск')}</h3>
 <div className="ldap-fields">{field('bind_dn','Reader account DN','Учётная запись для чтения · DN')}
  <label>{t('Bind account password','Пароль для чтения')}<input type="password" value={password} onChange={e=>{setPassword(e.target.value);setChecked(false);}} autoComplete="new-password" maxLength={4096}/></label></div>
 {state.bind_secret_present&&<small>{t('Leave empty to keep. Enter again after changing server, DN or CA.','Оставь пустым, чтобы сохранить пароль. После смены сервера, DN или CA введи его заново.')}</small>}
  <label>{t('Trusted CA certificates (PEM)','Доверенный центр · CA (PEM)')}<textarea aria-label={t('Trusted CA certificates (PEM)','Доверенный центр · CA (PEM)')} aria-invalid={!!invalid.ca_pem} rows={3} value={config.ca_pem} onChange={e=>update('ca_pem',e.target.value)} maxLength={8192}/>{invalid.ca_pem&&<span className="field-error">{invalid.ca_pem}</span>}</label><p className="muted">{t('Blank uses system trust. Certificates only, never a private key.','Пустое поле использует системное доверие. Только сертификаты, без закрытого ключа.')}</p>
 <div className="ldap-fields">
 {field('user_base','User search base','Область поиска пользователей')}{field('group_base','Group search base','Область поиска групп')}
 {field('user_attribute','Login','Логин')}{field('identity_attribute','Identifier','Идентификатор')}
 {field('user_object_class','User class','Класс пользователя')}{field('group_object_class','Group class','Класс группы')}
 {field('member_attribute','Members','Участники')}{field('account_control_attribute','Account state','Состояние записи')}
 </div>
 {invalid.password&&<p role="alert">{invalid.password}</p>}{invalid.port&&<p role="alert">{invalid.port}</p>}
 <div className="actions"><button type="button" onClick={()=>void send(true)}>{action==='check'?t('Checking…','Проверяем…'):t('Check configuration','Проверить конфигурацию')}</button><button className="primary" type="submit" disabled={config.enabled&&!checked}>{action==='save'?t('Saving…','Сохраняем…'):t('Save settings','Сохранить настройки')}</button></div></fieldset>{error&&<p className="auth-error" role="alert">{errors[error]??t('Request not confirmed. Your draft is retained.','Запрос не подтверждён. Черновик сохранён.')}</p>}{notice&&<p role="status">{notice}</p>}</form>
 <p className="muted">{t('Saving ends active LDAP sessions.','Сохранение завершит активные сеансы LDAP.')}</p>
 <button type="button" disabled={busy||!state.config.enabled||dirty||!!password} onClick={()=>void synchronize()}>{action==='sync'?t('Synchronizing…','Синхронизация…'):t('Sync with AD','Синхронизация с AD')}</button>

 </section>}</main>;
}
