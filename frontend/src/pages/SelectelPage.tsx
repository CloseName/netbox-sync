import {ProviderTabs,type ProviderTab} from '../ui/ProviderTabs';
import {useLocation} from 'react-router-dom';
import {useEffect, useState, type FormEvent} from 'react';
import {useResource} from '../ui/useResource';
import {RefreshControl} from '../ui/RefreshControl';
import {exactTime} from '../ui/format';
import {ProviderIcon} from '../ui/ProviderIcon';
import {SelectelSchedule, type ProviderSchedule} from './SelectelSchedule';
import {SelectelLifecycle} from './SelectelLifecycle';
import {SelectelBaseline} from './SelectelBaseline';
import {selectelImportReason} from './selectelImportReason';
import {connectionGeneration as prepareConnectionGeneration} from '../lib/selectelConnection';

type Product = {product:string;title:string;state_label:string;observations_by_collection:Record<string,number>};
type Account = {account:string;name:string;username:string;status:string;error?:string;
 import_diagnostic?:{reason?:string;http_status?:number;event_id?:string;validation?:{model:string;object_id?:number;phase:string;issues:{field:string;code:string}[]}};
 enabled?:boolean;schedule?:ProviderSchedule;next_run?:number;deleted?:boolean;needs_credentials?:boolean;connection_generation?:string;
 lifecycle_pending?:{operation:string;key?:string|null;fingerprint:string};
 baseline_history?:{run_id:string;historical_outcome:string;accepted_at:number}[];
 reconciliation?:{outcome:string;checked_at:number;run_id:string};
 url:string;run_id?:string;finished_at?:number;summary?:{projects:number;servers:number;matched:number;unmatched:number;products:Product[];
 placement_pending?:{resource:string;id:number;site_id:number;reason:string}[];
 native_mode?:string;native_created?:number;native_adopted?:number;native_blocked?:number}};
type Accounts = {items:Account[];import_ready:boolean};
const messages:Record<string,string> = {
 ACCOUNT_ALREADY_CONNECTED:'Аккаунт уже подключён. Обновите страницу; для замены пароля используйте «Изменить доступ», для нового сбора — «Собрать и обновить».',
 CONNECTION_REVIEW_STALE:'Аккаунт был удалён или подключён повторно. Обновите страницу и заново откройте форму подключения.',
 ACCOUNT_NOT_DELETED:'Аккаунт не удалён. Обновите страницу и проверьте его состояние.',
 SELECTEL_GUARD_INCOMPATIBLE:'Версия Guard не поддерживает безопасную сверку импорта. Требуется согласованное обновление Sync и Guard. Сбор и импорт не запускались.',
 LIFECYCLE_BUSY:'Сейчас выполняется запись или сбор. Дождитесь завершения и повторите проверку; останавливать планировщик не требуется.',
 BASELINE_RUN_MISMATCH:'Состояние запуска изменилось. Обновите страницу и повторите сверку для актуального запуска.',
 DISABLE_ACCOUNT_FIRST:'Сначала отключите аккаунт, затем проверьте список ресурсов.',
 LIFECYCLE_UNCONFIRMED:'Ответ операции не получен. Аккаунт отключён. В разделе отсоединения и удаления нажмите «Проверить результат операции».',
 PROVIDER_REVIEW_STALE:'Данные изменились после просмотра. Повторите проверку текущего состояния перед подтверждением.',
 PROVIDER_DEPENDENCIES_BLOCKED:'Обнаружены зависимые объекты. Обновите план и проверьте список препятствий.',
 PROVIDER_UNOWNED_CASCADE_BLOCKED:'Удаление затронуло бы другие объекты. Изменения отменены; отсоедините ресурс, чтобы сохранить карточку.',
 PROVIDER_APPLY_REFUSED:'NetBox отклонил операцию; изменения отменены. Проверьте права импортёра и зависимости ресурсов.',
 PROVIDER_REVIEW_REFUSED:'NetBox не смог проверить план. Проверьте версию плагина, права импортёра на просмотр зависимостей и включение режима Selectel v2.',
 ACCOUNT_DELETED:'Аккаунт удалён. Сначала подготовьте повторное подключение в разделе отсоединения и удаления.',
 RUN_ACTIVE:'Сбор уже выполняется.', SETUP_REQUIRED:'Не настроен доступ к Selectel или импорту NetBox. Проверьте сохранённые учётные данные, токен импортёра, права и версию Guard.',
 COLLECTION_FAILED:'Не удалось собрать данные. Проверьте сервисного пользователя и права чтения Selectel.',
 HTTP_401:'Selectel отклонил имя пользователя или пароль.', HTTP_403:'Недостаточно прав чтения Selectel.',
 IMPORT_UNCONFIRMED:'Ответ импорта не получен: часть данных могла сохраниться. Повторный импорт заблокирован. Проверка результата ниже только читает квитанцию Guard.',
 RUN_INTERRUPTED:'Процесс завершился без результата. Перед новым импортом администратору нужно сверить журнал запуска и данные NetBox.', RUN_INTERRUPTED_OR_BUSY:'Сбор не завершён или запись занята другим запуском. Импорт этого запуска не начинался; повторите позже.',
 ACCOUNT_DISABLED:'Аккаунт отключён. Новые сборы запрещены, сохранённые ресурсы остаются в NetBox.',
 NETBOX_IMPORT_SETUP_FAILED:'Не прошла проверка доступа к NetBox. Сбор Selectel и импорт не начинались. Проверьте доступность NetBox, токен импортёра, права и версию плагина.',
 NETBOX_IMPORT_REFUSED:'Импорт не применён: получен подтверждённый отказ Guard или запрос остановлен до отправки. Проверьте права импортёра и настройки подключения к NetBox.',
 COLLECTION_BUSY:'Сейчас собирается другой аккаунт Selectel. Дождитесь его завершения; запуск по расписанию подождёт автоматически.',
 SCHEDULE_INVALID:'Проверьте расписание: интервал от 1 до 366 дней, число месяца от 1 до 31, даты ГГГГ-ММ-ДД и часовой пояс, например Europe/Moscow.',
 SELECTEL_RESULT_TOO_LARGE:'Результат сбора превышает допустимый размер. Импорт не запускался. Передайте администратору номер аккаунта для проверки объёма данных.',
 SELECTEL_COLLECTOR_EXITED:'Процесс сбора завершился с ошибкой. Импорт не запускался. Требуется проверка сборщика администратором.',
 SELECTEL_RESULT_INVALID:'Сборщик вернул некорректный результат. Импорт не запускался. Требуется обновление или проверка сборщика.',
 COLLECTION_TOO_LARGE_OR_FAILED:'Предыдущий сбор завершился с ошибкой процесса или превышением размера результата. Обновите сборщик и выполните новый сбор.',
 RUN_TIMEOUT:'Сбор превысил отведённое время. Последние данные сохранены.',
};
const reconciliationMessages:Record<string,string> = {
 committed:'Guard подтвердил завершение именно этого запроса. Полнота данных Selectel проверяется отдельно.',
 not_found:'Квитанция запуска и следы его этапов не найдены. Это не доказывает отсутствие записей; повторный импорт остаётся заблокирован.',
 partial_evidence:'Найдены следы отдельных этапов без итоговой квитанции. Повторный импорт остаётся заблокирован.',
 intent_unavailable:'Квитанция найдена, но старый запуск не сохранил отпечаток запроса. Автоматически подтвердить соответствие нельзя.',
 conflict:'Данные квитанции не соответствуют сохранённому запуску. Повторный импорт остаётся заблокирован.',
 busy:'Guard ещё обрабатывает аккаунт. Проверку результата можно повторить позже.',
 unavailable:'Проверка недоступна или ответ несовместим. Состояние импорта сохранено.',
};
async function request(path='', body?:unknown, signal?:AbortSignal){
 const response=await fetch('/api/v1/selectel'+path,{method:body===undefined?'GET':'POST',
  signal,cache:'no-store',credentials:'same-origin',headers:body===undefined?undefined:{'Content-Type':'application/json','X-NetBox-Sync-CSRF':'same-origin'},
  body:body===undefined?undefined:JSON.stringify(body)});
 const result=await response.json();
 if(!response.ok)throw new Error(messages[result.error]||'Операция недоступна. Обновите страницу и проверьте подключение.');
 return result;
}
export const fetchAccounts=(signal:AbortSignal):Promise<Accounts>=>request('',undefined,signal);

export function SelectelPage(){
 const resource=useResource(fetchAccounts);
 const {search,hash}=useLocation();
 const [tab,setTab]=useState<ProviderTab>('overview');
 const [selected,setSelected]=useState(''),[form,setForm]=useState(()=>new URLSearchParams(search).get('connect')==='1'),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const [draft,setDraft]=useState({account:'',name:'',username:'',password:''});
 const [connectId,setConnectId]=useState(()=>crypto.randomUUID());
 const [connectionGeneration,setConnectionGeneration]=useState<string|null>(null);
 const draftAccount=resource.data?.items.find(x=>x.account===draft.account);
 const firstConnection=!draftAccount||draftAccount.needs_credentials===true;
 const visibleAccounts=resource.data?.items.filter(x=>!x.deleted)??[];
 useEffect(()=>{
  if(!resource.data||!hash.startsWith('#account-'))return;
  const target=hash.slice(9);
  if(!resource.data.items.some(a=>!a.deleted&&a.account===target))return;
  setSelected(target);

 },[hash,resource.data]);
 const focused=visibleAccounts.find(a=>hash==='#account-'+a.account);
 const account=focused??visibleAccounts.find(x=>x.account===selected);
 const running=resource.data?.items.some(x=>x.status==='running');
 useEffect(()=>{if(!running)return;const timer=setInterval(resource.refresh,5000);return()=>clearInterval(timer);},[running,resource.refresh]);
 async function save(event:FormEvent){event.preventDefault();setBusy(true);setError('');
  try{const generation=firstConnection?await prepareConnectionGeneration(draftAccount,request):connectionGeneration;await request(firstConnection?'/connect':'',firstConnection?{...draft,request_id:connectId,connection_generation:generation}:draft);setSelected(draft.account);setDraft({account:'',name:'',username:'',password:''});setForm(false);resource.refresh();}
  catch(e){setError((e as Error).message);resource.refresh();}finally{setBusy(false);}}
 async function collect(id:string){setBusy(true);setError('');try{await request('/'+id+'/collect',{});resource.refresh();}catch(e){setError((e as Error).message);}finally{setBusy(false);}}
 async function configure(id:string,operation:string,value:unknown){setBusy(true);setError('');try{await request('/'+id+'/'+operation,value);resource.refresh();}catch(e){setError((e as Error).message);}finally{setBusy(false);}}
 return <main className="selectel-workspace">{focused?<><h1 className="provider-name"><ProviderIcon provider="selectel"/>{focused.name} <small>Эксперимент</small></h1>
 <p className="muted">Selectel · № {focused.account} · {focused.username}</p>
 <RefreshControl loading={resource.loading} error={resource.error} received={resource.received} refresh={resource.refresh}/>
 <ProviderTabs key={focused.account} value={tab} change={setTab} busy={busy||form}/></>:<><div className="page-heading"><div><h1><ProviderIcon provider="selectel"/> Selectel</h1><p className="muted">Серверы, DNS и объектное хранилище ваших аккаунтов.</p></div></div>
 <p role="note">Экспериментальная интеграция. Сопоставление ресурсов и подтверждение импорта ещё проходят проверку. При неопределённом результате повторный запуск заблокирован до сверки операции.</p>
 <div className="sources-actions"><button className="primary" onClick={()=>{setConnectId(crypto.randomUUID());setConnectionGeneration(null);setDraft({account:'',name:'',username:'',password:''});setForm(true);}}>Подключить аккаунт</button>
 <RefreshControl loading={resource.loading} error={resource.error} received={resource.received} refresh={resource.refresh}/></div></>}
 {(error||resource.error)&&<p role="alert">{error||'Не удалось загрузить аккаунты.'}</p>}
 {resource.data&&!resource.data.import_ready&&<p role="alert">Не настроен импорт в NetBox. Администратору нужно проверить токен импортёра, права и версию Guard.</p>}
 {form&&<section className="panel selectel-form"><h2>Подключение Selectel</h2><ol className="flow-steps"><li aria-current="step">Доступ</li><li>Первый сбор</li><li>Результат</li></ol><p>Используйте сервисного пользователя с правами чтения нужных проектов и продуктов. Пароль не возвращается в интерфейс.</p>
 <form onSubmit={save}>
 <label>Название подключения<input required maxLength={128} value={draft.name} onChange={e=>setDraft({...draft,name:e.target.value})}/></label>
 <label>Номер аккаунта<input required inputMode="numeric" pattern="[0-9]{1,20}" value={draft.account} onChange={e=>{setDraft({...draft,account:e.target.value});setConnectionGeneration(resource.data?.items.find(a=>a.account===e.target.value)?.connection_generation??null);}}/></label>
 <label>Сервисный пользователь<input required autoComplete="off" maxLength={128} value={draft.username} onChange={e=>setDraft({...draft,username:e.target.value})}/></label>
 <label>Пароль<input type="password" required autoComplete="new-password" maxLength={1024} value={draft.password} onChange={e=>setDraft({...draft,password:e.target.value})}/></label>
 <p>{firstConnection?'Подключение сразу запускает первый сбор и импорт в NetBox. Подтверждённые совпадения связываются автоматически. Неоднозначные совпадения и создание выделенного сервера без аппаратного ID требуют проверки. Расписание останется выключенным.':'Замена доступа сохраняет пароль без запуска сбора и не снимает блокировку неподтверждённого импорта.'}</p>
 <div className="actions"><button className="primary" disabled={busy||!!(draftAccount?.lifecycle_pending&&draftAccount.lifecycle_pending.operation!=='activate')||(firstConnection&&!resource.data?.import_ready)} type="submit">{busy?'Сохраняем…':firstConnection?'Подключить и собрать':'Сохранить доступ'}</button> <button disabled={busy} type="button" onClick={()=>{setDraft({...draft,password:''});setForm(false);}}>Отмена</button></div>
 </form></section>}
 <div className={focused&&tab==='overview'?'provider-overview selectel-focused':''}>
 <div className="account-cards selectel-table" aria-label="Аккаунты Selectel">
 {(focused?[focused]:visibleAccounts).map(a=><section className="panel account-card" id={"account-"+a.account} key={a.account} data-selected={a.account===selected}>
 {focused?<h2>{tab==='overview'?'Управление сбором':tab==='schedule'?'Расписание':'Подключение'}</h2>:<> <h2><ProviderIcon provider="selectel"/> <button className="account-name" aria-expanded={a.account===selected} onClick={()=>setSelected(a.account)}>{a.name}</button></h2><small>№ {a.account} · {a.username}</small></>}
 <p><span className={'badge badge-'+(a.status==='attention'||a.error?'danger':a.status==='running'?'info':'neutral')}>{({baseline_accepted:'Текущее состояние принято; старый результат неизвестен',configured:'Доступ сохранён; ещё не проверен',running:'Сбор и импорт выполняются',completed:'Импорт подтверждён',attention:'Требует внимания',deleted:'Аккаунт удалён; доступ и расписание очищены'} as Record<string,string>)[a.status]||a.status}</span></p>
 {a.error&&<p className="account-error">{messages[a.error]||'Сбор не завершён. Проверьте результат аккаунта.'}</p>}
 {a.error&&a.import_diagnostic&&<p role="status">{selectelImportReason(a.import_diagnostic.reason)}{a.import_diagnostic.http_status?` HTTP ${a.import_diagnostic.http_status}.`:''}{a.import_diagnostic.event_id?` Событие ${a.import_diagnostic.event_id}.`:''} Передайте эти сведения администратору; сначала устраните причину отказа.</p>}
 {a.error&&a.import_diagnostic?.validation&&<details open><summary>Поля, не прошедшие проверку</summary><p>Тип: {a.import_diagnostic.validation.model}{a.import_diagnostic.validation.object_id?` · ID ${a.import_diagnostic.validation.object_id}`:''}. Этап: {a.import_diagnostic.validation.phase}.</p><ul>{a.import_diagnostic.validation.issues.map((v,i)=><li key={i}>Поле: {v.field} · Код: {v.code}</li>)}</ul><p>Значения полей скрыты. ID относится к проверяемому объекту и не подтверждает сохранение записи.</p></details>}
 {a.run_id&&<small>Идентификатор запуска: {a.run_id}</small>}
 {a.reconciliation&&<p role="status">Сверка: {reconciliationMessages[a.reconciliation.outcome]||reconciliationMessages.unavailable} Проверено: {exactTime(new Date(a.reconciliation.checked_at*1000).toISOString())}</p>}
 {(a.error==='IMPORT_UNCONFIRMED'||a.error==='RUN_INTERRUPTED')&&<button disabled={busy||!!a.lifecycle_pending||a.deleted} onClick={()=>void configure(a.account,'reconcile',{})}>Проверить результат импорта</button>}
 {!!a.baseline_history?.length&&<details><summary>История принятия текущего состояния</summary>{a.baseline_history.map((h,i)=><p key={i}>Запуск {h.run_id}: результат остаётся неизвестным. Текущее состояние принято {exactTime(new Date(h.accepted_at*1000).toISOString())}.</p>)}</details>}
 {a.finished_at&&<small>Последняя попытка: <time dateTime={new Date(a.finished_at*1000).toISOString()}>{exactTime(new Date(a.finished_at*1000).toISOString())}</time></small>}
 {(!focused||tab==='overview')&&<>
 <div className="actions"><button disabled={busy||a.enabled===false||a.deleted||!!a.lifecycle_pending||a.error==='IMPORT_UNCONFIRMED'||a.error==='RUN_INTERRUPTED'||a.status==='running'||!resource.data?.import_ready} onClick={()=>{setSelected(a.account);void collect(a.account);}}>{a.status==='running'?'Сбор выполняется…':'Собрать и обновить'}</button><a href={a.url} target="_blank" rel="noreferrer">Ресурсы в NetBox ↗</a></div>
 {focused&&<button type="button" className="plain" disabled={busy||form} onClick={()=>setTab('schedule')}>Расписание ›</button>}
 <p>{a.deleted?'Сохранён только маркер удаления для защиты от повторной записи.':a.enabled===false?'Аккаунт отключён. Ресурсы сохранены.':a.next_run?'Следующий запуск: '+exactTime(new Date(a.next_run*1000).toISOString()):'Автоматический запуск не назначен.'}</p>
 </>}
 {(!focused||tab==='connection')&&<>
 <button disabled={busy||a.deleted||!!a.lifecycle_pending} onClick={()=>void configure(a.account,'enabled',{enabled:a.enabled===false})}>{a.enabled===false?'Включить аккаунт':'Отключить аккаунт'}</button>
 <p className="muted">Отключение запрещает новые запуски. Уже начатая запись в NetBox завершается.</p>
 </>}
 {(!focused||tab==='schedule')&&<div className="account-schedule"> {!a.deleted&&<SelectelSchedule expanded={!!focused} key={a.account+JSON.stringify(a.schedule)} value={a.schedule} disabled={busy||!!a.lifecycle_pending} save={schedule=>configure(a.account,'schedule',{schedule})}/>}</div>}
 {(a.error==='IMPORT_UNCONFIRMED'||a.error==='RUN_INTERRUPTED')&&a.run_id&&<SelectelBaseline account={a.account} runId={a.run_id} disabled={a.enabled===false} pending={!!a.lifecycle_pending} busy={busy} request={request} refresh={resource.refresh}/>}
 {(!focused||tab==='connection')&&<>
 <SelectelLifecycle account={a.account} disabled={a.enabled===false} uncertainRun={a.error==='IMPORT_UNCONFIRMED'||a.error==='RUN_INTERRUPTED'?a.run_id:undefined} pending={a.lifecycle_pending} busy={busy} request={request} refresh={resource.refresh}/>
 <details open={a.needs_credentials&&!a.deleted?true:undefined}><summary>Доступ</summary><p>Сервисный пользователь: {a.username||'Не указан'}</p><button disabled={busy||a.deleted||!!a.lifecycle_pending} onClick={()=>{setConnectId(crypto.randomUUID());setConnectionGeneration(a.connection_generation??null);setDraft({account:a.account,name:a.name,username:a.username||'',password:''});setForm(true);}}>{a.needs_credentials?'Указать доступ и запустить сбор':'Изменить доступ'}</button></details>
 </>}
 </section>)}
 </div>
 {resource.data&&visibleAccounts.length===0&&<p>Подключите аккаунт: первый сбор и импорт начнутся после сохранения доступа.</p>}
 {account&&(!focused||tab==='overview')&&<section className="panel" id="selectel-account-detail"><h2>{account.name} · {account.account}</h2>
 {account.error&&<p role="alert">{messages[account.error]||'Сбор не завершён. Последние успешные данные сохранены.'}</p>}
 {account.summary?<><dl className="selectel-summary"><div><dt>Проектов</dt><dd>{account.summary.projects??'—'}</dd></div><div><dt>Серверов</dt><dd>{account.summary.servers}</dd></div><div><dt>Связано с NetBox</dt><dd>{account.summary.matched}</dd></div><div><dt>Без подтверждённой связи</dt><dd>{account.summary.unmatched}</dd></div></dl>
 {account.summary.native_mode==='registry_only'&&<p role="status">Данные собраны в реестр. Автоматическое создание обычных карточек NetBox не включено на сервере NetBox.</p>}
 {!!account.summary.placement_pending?.length&&<p role="alert">Для {account.summary.placement_pending.length} ресурсов площадка Selectel конфликтует с текущим размещением кластера, стойки или хоста. Сведения провайдера сохранены; размещение связанных объектов нужно проверить в NetBox.</p>}
 {account.summary.native_mode==='automatic'&&<p>Создано карточек: {account.summary.native_created}. Связано с существующими: {account.summary.native_adopted}. Требуют проверки: {account.summary.native_blocked}. <a href={account.url} target="_blank" rel="noreferrer">Проверить ресурсы и кандидатов в NetBox ↗</a></p>}
 <ProductObservations products={account.summary.products??[]} key={account.account}/>
 {account.reconciliation?.outcome==='committed'&&<p>Квитанция подтверждает импорт, но не содержит отчёта о полноте категорий.</p>}
 <p className="muted">Счётчики категорий не складываются в число уникальных ресурсов. Недоступная категория не означает отсутствие ресурсов.</p></>:<p>{account.status==='configured'?'После первого сбора здесь появится результат по категориям.':account.status==='running'?'Ожидаем результат текущего сбора.':'Подробный результат по категориям не получен. Проверьте сохранённые ресурсы в NetBox.'}</p>}
 </section>}
 </div>
 <details className="workspace-note"><summary>Как обновляются данные Selectel</summary><p>Кнопка «Собрать и обновить» запускает сбор и импорт реестра. Если на NetBox включён native-режим, импорт также создаёт или связывает карточки по проверкам Guard. Отдельного просмотра плана перед этой кнопкой пока нет. Адреса управления и сетевые назначения сохраняются. Подтверждение импорта не доказывает полноту аккаунта: проверьте результаты категорий и неподтверждённые связи. Расписание настраивается отдельно для каждого аккаунта, с интервалом от одного дня.</p></details>
 </main>;
}

function ProductObservations({products}:{products:Product[]}) {
 const [selected,setSelected]=useState('');
 const [search,setSearch]=useState('');
 const current=products.find(product=>product.product===selected);
 const query=search.trim().toLowerCase();
 const rows=(current?[current]:products).flatMap(product=>{
   const counts=Object.entries(product.observations_by_collection??{});
   return (counts.length?counts:[['—',null] as const]).map(([collection,count])=>({product,collection,count}));
 }).filter(({product,collection})=>[product.title,product.state_label,collection].join(' ').toLowerCase().includes(query));
 return <>
  <h3>Наблюдения по категориям</h3>
  <div className="green-filters">
   <button aria-pressed={!current} onClick={()=>setSelected('')}>Все</button>
   {products.map(product=><button key={product.product} aria-pressed={current===product}
      onClick={()=>setSelected(product.product)}>{product.title}</button>)}
  </div>
  <input type="search" aria-label="Поиск по категориям" placeholder="Найти категорию или список" value={search} onChange={e=>setSearch(e.target.value)}/>
  <div className="scroll-region observations" tabIndex={0} role="region" aria-label="Результаты по категориям">
   <table><thead><tr><th>Категория</th><th>Результат</th><th>Наблюдений в списках</th></tr></thead>
    <tbody>{rows.map(({product,collection,count})=><tr key={JSON.stringify([product.product,collection])}>
     <th scope="row">{product.title}<small>{collection}</small></th><td>{product.state_label}</td><td>{count??'—'}</td>
    </tr>)}</tbody>
   </table>
   {!rows.length&&<p>{products.length?'Ничего не найдено':'Нет сведений по категориям'}</p>}
  </div>
 </>;
}

export function saveAccountSchedule(account:string,schedule:ProviderSchedule,signal:AbortSignal){return request('/'+account+'/schedule',{schedule},signal)}
