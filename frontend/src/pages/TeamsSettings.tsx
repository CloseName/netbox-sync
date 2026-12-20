import {useEffect,useRef,useState} from 'react';
import {authRequest,usePermission} from '../AuthGate';
import {useTeams} from '../components/SourceTeams';
import {fetchSources} from '../api/sources';
import {useResource} from '../ui/useResource';
import {useLanguage} from '../ui/language';
import {RefreshControl} from '../ui/RefreshControl';
import {Search} from '../ui/Workspace';
import {closeOnBackdrop} from '../ui/dialog';

export function TeamsSettings(){
 const teams=useTeams(),sources=useResource(fetchSources),edit=usePermission('source.configure');
 const [lang]=useLanguage(),t=(en:string,ru:string)=>lang==='ru'?ru:en;
 const [name,setName]=useState(''),[draft,setDraft]=useState(''),[editing,setEditing]=useState('');
 const [active,setActive]=useState(''),[tab,setTab]=useState(0),[search,setSearch]=useState('');
 const [confirm,setConfirm]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const dialog=useRef<HTMLDialogElement>(null);
 useEffect(()=>{if(active)dialog.current?.showModal()},[active]);
 const data=teams.data,loading=teams.loading||sources.loading,failed=teams.error||sources.error;
 const disabled=busy||loading||failed||!!error||!edit;
 const rows=sources.data??[], assigned=data?.assignments??{};
 const names=Object.values(data?.teams??{}).sort((a,b)=>a.name.localeCompare(b.name));
 const counts=new Map<string,number>();
 for(const s of rows){const id=assigned[s.source_instance];if(id)counts.set(id,(counts.get(id)??0)+1)}
 const matches=rows.filter(s=>{
  const id=assigned[s.source_instance];
  return (tab===2||(tab===0?id===active:!id))&&[s.name,s.address].join(' ').toLowerCase().includes(search.trim().toLowerCase());
 });
 async function save(operation:string,values:Record<string,unknown>){
  if(disabled||!data)return;
  setBusy(true);
  try{
   await authRequest('teams',{operation,revision:data.revision,...values});
   setConfirm('');setEditing('');if(operation==='create')setName('');teams.refresh();
  }catch{setError(t('Change not confirmed. Refresh the list.','Изменение не подтверждено. Обнови список.'))}
  finally{setBusy(false)}
 }
 const retry=<RefreshControl loading={busy||loading} refresh={()=>{setConfirm('');setError('');setEditing('');teams.refresh();sources.refresh()}}/>;
 const warning=(failed||error)&&<p role="alert">{error||t('Could not load teams or sources','Не удалось загрузить команды или источники')}</p>;
 return <main className="rc-settings">
  <header><h2>{t('Teams','Команды')}</h2>{retry}</header>{warning}
  {edit&&<form className="inline-edit" onSubmit={e=>{e.preventDefault();void save('create',{name:name.trim()})}}>
   <label>{t('Team name','Название команды')}<input maxLength={80} required value={name} onChange={e=>setName(e.target.value)}/></label>
   <button className="primary" disabled={disabled||!name.trim()}>{t('Add','Добавить')}</button>
  </form>}
  <table><thead><tr><th>{t('Name','Наименование')}</th><th>{t('Source count','Кол-во источников')}</th><th/></tr></thead>
  <tbody>{names.map(row=><tr key={row.id}><td>{editing===row.id?
   <input autoFocus aria-label={t('Team name','Название команды')} maxLength={80} value={draft} onChange={e=>setDraft(e.target.value)} onKeyDown={e=>{if(e.key==='Escape')setEditing('')}}/>:
   <button className="plain" onClick={()=>{setActive(row.id);setTab(0);setSearch('');setConfirm('')}}>{row.name}</button>}</td>
   <td>{sources.data&&!sources.error?counts.get(row.id)??0:'—'}</td>
   <td>{edit&&(editing===row.id?<><button aria-label={t('Save','Сохранить')} className="rc-icon" disabled={disabled||!draft.trim()} onClick={()=>void save('rename',{team_id:row.id,name:draft.trim()})}>✓</button>
    <button className="rc-icon cancel-edit" aria-label={t('Cancel','Отмена')} onClick={()=>setEditing('')}>×</button></>:
    <button className="rc-icon" aria-label={t('Rename ','Переименовать ')+row.name} onClick={()=>{setEditing(row.id);setDraft(row.name)}}>
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"><path d="m4 16 12-12a2.8 2.8 0 0 1 4 4L8 20l-5 1zM14 6l4 4"/></svg></button>)}</td></tr>)}</tbody></table>
  <dialog ref={dialog} className="bulk-picker sync-dialog team-members" onClose={()=>setActive('')} onClick={e=>{if(!busy)closeOnBackdrop(e)}} onCancel={e=>{if(busy)e.preventDefault()}}>
   <header><h2>{data?.teams[active]?.name}</h2>{retry}</header>{warning}
   <nav className="green-filters">{[t('In team','В команде'),t('Free','Свободные'),t('All','Все')].map((s,i)=><button key={i} aria-pressed={i===tab} onClick={()=>{setTab(i);setConfirm('')}}>{s}</button>)}</nav>
   <Search label={t('Find source','Найти источник')} value={search} change={v=>{setSearch(v);setConfirm('')}}/>
   <div className="review-list">{matches.map(s=>{
     const id=s.source_instance,owner=assigned[id],mine=owner===active;
     const assign=()=>void save('assign',{source_instance:id,team_id:mine?null:active});
     return <section key={id}><div><strong>{s.name}</strong><small>{data?.teams[owner]?.name??t('No team','Без команды')}</small></div>
      {edit&&(confirm===id?<div>{t('Reassign source to this team?','Переназначить команду ресурса?')} <button disabled={disabled} onClick={assign}>{t('Yes','Да')}</button> <button onClick={()=>setConfirm('')}>{t('No','Нет')}</button></div>:
       <button className="plain" disabled={disabled} onClick={()=>owner&&!mine?setConfirm(id):assign()}>{mine?t('Unassign','Убрать из команды'):t('Assign','Назначить')}</button>)}</section>
   })}{!matches.length&&!loading&&<p>{t('No sources','Нет источников')}</p>}</div>
   <footer><button disabled={busy} onClick={()=>dialog.current?.close()}>{t('Close','Закрыть')}</button></footer>
  </dialog>
 </main>
}
