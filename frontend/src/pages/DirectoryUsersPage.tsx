import {useEffect,useState} from 'react';
import {Link} from 'react-router-dom';
import {authRequest} from '../AuthGate';
import {useLanguage} from '../ui/language';
import {Pagination} from '../ui/primitives';
import {MoscowTime,Search} from '../ui/Workspace';
type Role='viewer'|'operator'|'admin';
type User={id:string;username:string;display_name:string;role:Role;active:boolean;access_state:'allowed'|'disabled'|'not_member'};
type Result={users:User[];total:number;offset:number;revision:number;enabled:boolean;sync_interval_seconds:number;sync:{success_at?:number;error?:string|null}};
export function DirectoryUsersPage(){
 const [lang]=useLanguage(),t=(en:string,ru:string)=>lang==='ru'?ru:en;
 const [data,setData]=useState<Result|null>(null),[query,setQuery]=useState(''),[revision,setRevision]=useState(0),[busy,setBusy]=useState(false),[loading,setLoading]=useState(true),[error,setError]=useState(''),[actionError,setActionError]=useState(''),[notice,setNotice]=useState(''),[draft,setDraft]=useState<{id:string;role:Role;revision:number}|null>(null);
 const [role,setRole]=useState(''),[access,setAccess]=useState(''),[size,setSize]=useState(50);
 const [page,setPage]=useState(1);
 useEffect(()=>{
  let current=true;
  setLoading(true);setDraft(null);
  async function load(){
   // The directory endpoint returns ten entries at a time. Never combine revisions.
   const users:User[]=[];
   let first:Result|undefined;
   const filtered=!!(role||access),start=filtered?0:(page-1)*size;
   let next=start;
   do {
    const part:Result=await authRequest(`users?q=${encodeURIComponent(query)}&offset=${next}`);
    if(!current)return;
    if(!first)first=part;
    if(part.offset!==next||part.revision!==first.revision||part.total!==first.total||(!part.users.length&&next<part.total))throw Error();
    users.push(...part.users);next+=part.users.length;
   }while(next<first.total&&(filtered||users.length<size));
   const matches=users.filter(u=>(!role||u.role===role)&&(!access||u.access_state===access));
   const total=filtered?matches.length:first.total;
   if(page>1&&(page-1)*size>=total){setPage(1);return;}
   const skip=filtered?(page-1)*size:0;
   setData({...first,total,offset:(page-1)*size,users:matches.slice(skip,skip+size)});setError('');
  }
  const timer=setTimeout(()=>void load().catch(()=>{if(current)setError(t('Users could not be loaded. Refresh.','Не удалось получить актуальный каталог. Обнови список.'));}).finally(()=>{if(current)setLoading(false)}),250);
  return()=>{current=false;clearTimeout(timer);};
 },[query,page,role,access,size,revision,lang]);
 async function change(path:string,payload:object){if(busy)return;setBusy(true);setActionError('');setNotice('');try{await authRequest(path,payload);setNotice(t('Saved.','Сохранено.'));setDraft(null);}catch(e){setActionError(e instanceof Error&&e.message==='LDAP_CONFLICT'?t('The list changed. Review the refreshed list before retrying.','Список изменился. Проверьте обновлённые данные перед повтором.'):t('The action was not confirmed. Review current state before retrying.','Действие не подтверждено. Проверьте актуальное состояние перед повтором.'));}finally{setBusy(false);setRevision(n=>n+1);}}
 const roles:Record<Role,string>={viewer:t('Viewer — read only','Наблюдатель — только просмотр'),operator:t('Operator','Оператор'),admin:t('Admin','Администратор')};
 return <main className="users-workspace">
  <header className="page-heading"><h1>{t('Users','Пользователи')}</h1>
   <button className="primary" disabled={busy||loading||!!error||!data?.enabled} onClick={()=>void change('users/sync',{})}>{busy?t('Working…','Выполняется…'):t('Synchronize users','Обновить из LDAP')}</button>
  </header>
  <div className="users-updated"><span>{t('Directory updated','Последнее обновление')} · <MoscowTime date={false} value={data?.sync.success_at?new Date(data.sync.success_at*1000).toISOString():null}/></span>
   <Link to="/settings?section=directory">{t('Directory settings','Настройки каталога')}</Link>
  </div>
 {data&&!data.enabled&&<p role="status">{t('Directory sign-in is disabled.','Вход через каталог выключен.')} <Link to="/settings?section=directory">{t('Configure access','Настроить доступ')}</Link></p>}
 {data?.sync.error&&<p role="alert">{t('Directory synchronization failed; showing the last successful membership snapshot.','Синхронизация каталога не выполнена; показан последний успешный состав группы.')}</p>}
 <div className="users-tools">
  <Search label={t('Search users','Найти пользователя')} value={query} change={q=>{setQuery(q.slice(0,128));setPage(1)}}/>
  <select value={role} aria-label={t('All roles','Все роли')} onChange={e=>{setRole(e.target.value);setPage(1)}}>
    <option value="">{t('All roles','Все роли')}</option>
    {Object.entries(roles).map(([v,label])=><option key={v} value={v}>{label.split(' —')[0]}</option>)}
  </select>
  <select value={access} aria-label={t('All access','Весь доступ')} onChange={e=>{setAccess(e.target.value);setPage(1)}}>
   <option value="">{t('All access','Весь доступ')}</option><option value="allowed">{t('Permitted','Разрешён')}</option>
   <option value="disabled">{t('Disabled','Отключён')}</option><option value="not_member">{t('Not a member','Нет в группе')}</option>
  </select>
  <Pagination total={data?.total??0} size={size} page={page} change={(k,v)=>{if(k==='size'){setSize(Number(v));setPage(1)}else setPage(Number(v))}}/>
 </div>
 {loading&&<p role="status">{t('Loading users…','Загружаем пользователей…')}</p>}{error&&<p role="alert">{error} <button onClick={()=>setRevision(n=>n+1)}>{t('Reload','Обновить')}</button></p>}{actionError&&<p role="alert">{actionError}</p>}{notice&&<p role="status">{notice}</p>}
 {!loading&&data&&!data.users.length&&<p>{t('No users found. Synchronize the configured group or change the search.','Пользователи не найдены. Синхронизируйте указанную группу или измените поиск.')}</p>}
 {!!data?.users.length&&<div className="scroll-region user-table"><table><thead><tr><th>{t('User','Пользователь')}</th><th>{t('Role','Роль')}</th><th>{t('Access','Доступ')}</th><th aria-label={t('Actions','Действия')}/></tr></thead><tbody>{data.users.map(user=><tr key={user.id}><th scope="row">{user.display_name||user.username}<small>{user.username}</small></th><td>{draft?.id===user.id?<select aria-label={t('Role for ','Роль для ')+user.username} disabled={busy||loading||!!error} value={draft.role} onChange={e=>setDraft({...draft,role:e.target.value as Role})}>{Object.entries(roles).map(([key,label])=><option key={key} value={key}>{label}</option>)}</select>:<span title={roles[user.role]}>{roles[user.role].split(' —')[0]}</span>}</td><td className={user.access_state!=='allowed'?'restricted':''}>{user.access_state==='allowed'?t('Access permitted','Разрешён'):user.access_state==='disabled'?t('Account disabled or restricted','Учётная запись отключена или ограничена'):t('Not in the permitted group','Нет в группе')}</td><td>{draft?.id===user.id?<><button className="primary" disabled={busy||loading||!!error} onClick={()=>void change('users/role',draft)}>{t('Save role','Сохранить роль')}</button> <button disabled={busy} onClick={()=>setDraft(null)}>{t('Cancel','Отмена')}</button></>:<button className="plain" disabled={busy||loading||!!error} onClick={()=>{setDraft({id:user.id,role:user.role,revision:data.revision});setNotice('');}}>{t('Change role','Изменить роль')}</button>}</td></tr>)}</tbody></table></div>}
 <details className="quiet-detail"><summary>{t('Access rules','Правила доступа')}</summary><p>{t('Group membership permits sign-in. Roles are assigned individually; new users receive Viewer. The local emergency administrator is managed separately.','Членство в группе разрешает вход. Роли назначаются индивидуально; новые пользователи получают роль Наблюдатель. Аварийный локальный администратор управляется отдельно.')}</p><Link to="/settings?section=directory">{t('Directory settings','Настройки каталога')}</Link></details></main>;
}
