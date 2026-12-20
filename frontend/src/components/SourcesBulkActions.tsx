import {bulkRows,type BulkRow} from '../ui/bulk';
import type {ProviderRow} from '../ui/Providers';
import {saveExternal} from '../api/providerSchedule';
import {SelectelSchedule,type ProviderSchedule} from '../pages/SelectelSchedule';
import {retirementReason} from '../ui/retirementFeedback';
import {schedulePresets} from '../ui/scheduleForm';
import {interval,exactTime} from '../ui/format';
import {useEffect,useRef,useState} from 'react';
import type {Source} from '../api/sources';
import {fetchSchedule,updateSchedule,type CalendarSchedule} from '../api/schedule';
import {sourceLifecycle} from '../api/lifecycle';
import {retirement,type Retirement} from '../api/retirement';
import {usePermission} from '../AuthGate';
import {useLanguage} from '../ui/language';

type Review={source:Source;plan?:Retirement;error?:string};
export function SourcesBulkActions({available,providers,refresh,close,complete}:{available:Source[];providers:ProviderRow[];close:()=>void;refresh:()=>void;complete:boolean}){
 const [language]=useLanguage(),t=(en:string,ru:string)=>language==='ru'?ru:en;
 const canSchedule=usePermission('source.schedule'),canRemove=usePermission('source.remove');
 const [busy,setBusy]=useState(false),[results,setResults]=useState<string[]>([]),[reviews,setReviews]=useState<Review[]>([]);
 const [mode,setMode]=useState('interval'),[seconds,setSeconds]=useState(600),[time,setTime]=useState('00:00'),[day,setDay]=useState(1);
 const [confirmations,setConfirmations]=useState<Record<string,string>>({});
 const [targets,setTargets]=useState<BulkRow[]>([]),[attempted,setAttempted]=useState(false);
 const [stage,setStage]=useState<'select'|'schedule'|'review'|'confirm'|'result'>('select');
 const [platform,setPlatform]=useState(''),[checked,setChecked]=useState(false),[pfMinutes,setPfMinutes]=useState(60);
 const admin=usePermission('bootstrap.manage'),canPf=usePermission('source.apply');
 const lock=useRef(false);
 const signal=()=>AbortSignal.timeout(175000);
 const report=(name:string,value:string)=>setResults(r=>[...r,`${name}: ${value}`]);
 async function schedules(rows:Source[],enable:boolean){
  let successful=0;
  const calendar:CalendarSchedule|null=mode==='interval'?null:{mode:mode as CalendarSchedule['mode'],time,timezone:'Europe/Moscow',...(mode==='daily'?{}:{day})};
  for(const row of rows){try{
   const before=await fetchSchedule(row.source_instance,signal());
   const after=await updateSchedule(row.source_instance,{sync_enabled:enable,sync_interval_seconds:enable?seconds:before.sync_interval_seconds,
    sync_calendar:enable?calendar:before.sync_calendar??null,expected_sync_enabled:before.sync_enabled,
    expected_sync_interval_seconds:before.sync_interval_seconds,expected_sync_calendar:before.sync_calendar??null},signal());
   successful++;
   report(row.name,enable?t('Schedule saved','Расписание сохранено')+(after.next_expected_at?' · '+exactTime(after.next_expected_at):''):t('Schedule disabled','Расписание отключено'));
  }catch(e){report(row.name,t('Schedule not confirmed. Check source settings.','Расписание не подтверждено. Проверь настройки источника.'));}}
  report(t('Sources total','Итого источников'),`${successful}/${rows.length} ${enable?t('saved','сохранено'):t('disabled','отключено')}; ${rows.length-successful} ${t('failed','ошибок')}`);
 }
 async function run(operation:()=>Promise<void>){if(lock.current)return;lock.current=true;setBusy(true);setResults([]);try{await operation();}catch(e){report(t('Operation','Операция'),e instanceof Error?e.message:t('Failed','Ошибка'));}finally{lock.current=false;setBusy(false);refresh();}}
 async function save(rows:BulkRow[],enable:boolean,cloud:ProviderSchedule={kind:'off'}){
  setStage('result');
  await run(async()=>{
   const hosts=rows.flatMap(row=>row.host?[row.host]:[]);
   if(hosts.length)await schedules(hosts,enable);
   for(const row of rows.filter(r=>!r.host)){
    try{
     const changed=await saveExternal(row,enable?pfMinutes:null,cloud,signal());
     report(row.name,changed?t('Saved','Сохранено'):t('Already off','Уже отключено'));
    }catch{report(row.name,t('Not confirmed. Check source settings.','Не подтверждено. Проверь настройки источника.'))}
   }
  });
 }
 async function reviewDelete(){
  const chosen=selected.flatMap(r=>r.host?[r.host]:[]);
  setTargets(selected);setReviews([]);setAttempted(false);setConfirmations({});setChecked(false);setStage('review');
  await run(async()=>{for(const source of chosen){try{
   const state=await sourceLifecycle(source.source_instance,signal());if(!state.revision||state.removal_blocker)throw Error(state.removal_blocker||'SOURCE_CHANGED');
   const plan=await retirement(source.source_instance,'retirement-review',{operation_id:crypto.randomUUID(),revision:state.revision},signal());
   setReviews(r=>[...r,{source,plan}]);
  }catch(e){setReviews(r=>[...r,{source,error:e instanceof Error?e.message:''}]);}}});
 }
 async function confirmDelete(){if(!checked||!ready.length||attempted||busy||reviews.some(r=>r.plan?.state==='READY'&&confirmations[r.source.source_instance]!==r.source.name))return;setAttempted(true);await run(async()=>{
  for(const row of reviews){if(row.plan?.state!=='READY'){report(row.source.name,reason(row));continue;}
   try{const value=await retirement(row.source.source_instance,'retire',{operation_id:row.plan.operation_id,digest:row.plan.digest,confirmed:true,confirmed_source:row.source.name,remove_credentials:true},signal());
    setReviews(r=>r.map(item=>item.source.source_instance===row.source.source_instance?{...item,plan:value}:item));
    report(row.source.name,value.state==='FINALIZED'?t('Removed','Удалён'):t('Operation accepted; check its progress on the source page.','Операция принята; проверьте ход удаления в карточке источника.'));
   }catch{report(row.source.name,t('Check removal status before retrying.','Проверь результат удаления до повтора.'));}
  }
 });}
 const picker=useRef<HTMLDialogElement>(null);
 const [action,setAction]=useState(canSchedule?'schedule':'remove');
 const [search,setSearch]=useState('');
 const [ids,setIds]=useState(new Set<string>());
 const permitted=providers.filter(r=>r.kind==='selectel'?admin:canPf);
 const all=bulkRows(available,permitted,'','',action);
 const visible=bulkRows(available,permitted,platform,search,action);
 const selected=all.filter(row=>ids.has(row.id));
 const ready=reviews.filter(r=>r.plan?.state==='READY');
 const verified=ready.filter(r=>confirmations[r.source.source_instance]===r.source.name);
 const remove=action==='remove',global=action==='all';
 const disableText=t('Disable schedule','Отключить расписание');
 const allText=t('Disable ALL schedules','Отключить ВСЕ расписания');
 const removeText=t('Delete resources','Удалить ресурсы');
 const scheduleText=t('Set schedule','Настроить расписание');
 function reason(r:Review){
  const code=r.plan?.safe_code||r.error;
  const known=retirementReason(code);
  if(known)return t(...known);
  if(code?.includes('UNCERTAIN'))return t('Reconcile the previous operation first.','Сначала сверь результат предыдущей операции.');
  if(code==='SOURCE_OPERATION_ACTIVE'||code==='SOURCE_APPLY_ACTIVE'||code?.includes('BUSY')||code?.includes('RUNNING'))return t('Operation in progress','Идёт операция');
  return t('Cannot verify removal. Check the source.','Удаление не подтверждено. Проверь источник.');
 }
 useEffect(()=>{
   const dialog=picker.current!;
   dialog.showModal();
   return ()=>dialog.close();
 },[]);
 const names={esxi:'ESXi',proxmox:'Proxmox',selectel:'Selectel',pfsense:'pfSense'};
 const has=(kind:string)=>targets.some(r=>r.kind===kind);
 const targetList=<div className="compact-targets">{targets.map(r=><span key={r.id}>{r.name}</span>)}</div>;
 const cancel=<button type="button" disabled={busy} onClick={close}>{t('Cancel','Отмена')}</button>;
 const title=stage==='select'?t('Bulk actions','Массовые действия'):stage==='schedule'?scheduleText+' · '+targets.length:
  stage==='result'?t('Results','Результаты'):stage==='review'?t('Review changes','Проверить изменения'):t('Confirm changes','Подтвердить изменения');
 return <dialog ref={picker} className="bulk-picker sync-dialog" aria-label={title}
  onCancel={e=>{e.preventDefault();if(!busy)close()}}
  onClick={e=>{if(e.target!==e.currentTarget||busy)return;
   const box=e.currentTarget.getBoundingClientRect();
   if(e.clientX<box.left||e.clientX>box.right||e.clientY<box.top||e.clientY>box.bottom)close();
  }}>
  <header className="dialog-heading"><h2>{title}</h2></header>
  {stage==='select'&&<>
   <label>{t('Action','Действие')}<select value={action} onChange={e=>{setAction(e.target.value);setIds(new Set());setPlatform('');setSearch('')}}>
    {canSchedule&&<><option value="schedule">{scheduleText}</option><option value="disable">{disableText}</option>
    {admin&&canPf&&<option value="all">{allText}</option>}</>}
    {canRemove&&<option value="remove">{removeText}</option>}
   </select></label>
   {global?<p className="bulk-warning">{t('All platforms and pages, including Selectel and pfSense. Active jobs will finish.','Отключатся расписания на всех страницах, включая Selectel и pfSense. Текущие запуски завершатся.')}</p>:<>
    <label>{t('Platform','Платформа')}<select value={platform} onChange={e=>setPlatform(e.target.value)}>
     <option value="">{t('All platforms','Все платформы')}</option>
     {Object.entries(names).map(([id,name])=><option key={id} value={id} disabled={remove&&(id==='selectel'||id==='pfsense')}>{name}</option>)}
    </select></label>
    <input type="search" aria-label={t('Find source','Найти источник')} placeholder={t('Find source','Найти источник')} value={search} onChange={e=>setSearch(e.target.value)}/>
    <div className="bulk-total"><label><input type="checkbox" checked={!!visible.length&&visible.every(r=>ids.has(r.id))}
     onChange={e=>{const next=new Set(ids);for(const r of visible)e.target.checked?next.add(r.id):next.delete(r.id);setIds(next)}}/>{t('All shown','Все видимые')}</label>
     <span>{t('Selected','Выбрано')} · {selected.length}</span></div>
    <div className="bulk-list">{visible.map(r=><label key={r.id}>
     <input type="checkbox" checked={ids.has(r.id)} onChange={e=>{const next=new Set(ids);if(e.target.checked)next.add(r.id);else next.delete(r.id);setIds(next)}}/>
     <span>{r.name}{r.subtitle&&<small>{r.subtitle}</small>}</span><small>{names[r.kind]}</small></label>)}
     {!visible.length&&<p>{t('No matching sources','Нет подходящих источников')}</p>}</div>
   </>}
   {!complete&&<p role="status">{t('Some sources are unavailable.','Не все источники загружены.')}</p>}
   <footer>{cancel}<button className={global||remove?'rc-danger':'primary'} disabled={global?!complete||!all.length:!selected.length}
    onClick={()=>{if(remove){void reviewDelete();return}setTargets(global?all:selected);setStage(action==='schedule'?'schedule':'confirm')}}>
    {global?allText:remove?removeText:action==='disable'?disableText:scheduleText}</button></footer>
  </>}
  {stage==='schedule'&&<>{targetList}
   {targets.some(r=>r.host)&&<fieldset><legend>ESXi / Proxmox</legend>
 <label>{t('Mode','Режим')}<select value={mode} onChange={e=>{setMode(e.target.value);setDay(1);}}>{['interval','daily','weekly','monthly'].map(m=><option key={m} value={m}>{t(m[0].toUpperCase()+m.slice(1),({interval:'Интервал',daily:'Ежедневно',weekly:'Еженедельно',monthly:'Ежемесячно'} as Record<string,string>)[m])}</option>)}</select></label>
 {mode==='interval'?<label>{t('Frequency','Периодичность')}<select value={seconds} onChange={e=>setSeconds(Number(e.target.value))}>{schedulePresets.map(value=><option key={value} value={value}>{t('Every','Каждые')} {interval(value)}</option>)}</select></label>:<><label>MSK<input type="time" required value={time} onChange={e=>setTime(e.target.value)}/></label>{mode!=='daily'&&<label>{mode==='weekly'?t('Weekday (1 = Monday)','День недели (1 = понедельник)'):t('Day of month','Число месяца')}<input type="number" min={1} max={mode==='weekly'?7:31} step={1} required value={day} onChange={e=>setDay(Number(e.target.value))}/></label>}</>}
   </fieldset>}
   {has('pfsense')&&<label>pfSense · {t('Interval (minutes)','Интервал (минуты)')}<input type="number" min={5} max={10080} value={pfMinutes} onChange={e=>setPfMinutes(Number(e.target.value))}/></label>}
   {has('selectel')?<SelectelSchedule expanded disabled={busy} save={schedule=>save(targets,true,schedule)} bulk/>:null}
   <footer>{cancel}<button type="button" className="primary" disabled={busy} onClick={e=>{
    if(!Array.from(picker.current!.querySelectorAll('input,select')).every(field=>(field as HTMLInputElement).reportValidity()))return;
    if(has('selectel'))e.currentTarget.closest('dialog')?.querySelector('form')?.requestSubmit();
    else void save(targets,true);
   }}>{t('Apply to selected','Применить к выбранным')}</button></footer>
  </>}
  {stage==='review'&&<>
   <strong>{removeText}</strong>
   <p role="status">{t('Ready','Готово')} · {ready.length} / {t('Skipped','Пропущено')} · {reviews.length-ready.length}
    {busy&&' · '+t('Checking','Проверяем')+' '+reviews.length+'/'+targets.length}</p>
   <p>{t('Review managed NetBox objects and source history. Real hosts and shared objects are preserved.','Проверь объекты NetBox, настройки и историю источников. Реальные хосты и общие объекты сохранятся.')}</p>
   <div className="review-list">{reviews.map(r=><section key={r.source.source_instance}>
    <strong>{r.source.name}</strong>
    {r.plan?.state==='READY'?<>
      <details><summary>{t('NetBox objects','Объекты NetBox')} · {r.plan.manifest.objects.length}</summary>
       <div className="object-list">{r.plan.manifest.objects.map(([key])=><div key={key}>{key.replace(":"," №")}</div>)}</div></details>
      <label>{t('Enter source name','Введи имя источника')}<input autoComplete="off" value={confirmations[r.source.source_instance]??''}
       onChange={e=>setConfirmations({...confirmations,[r.source.source_instance]:e.target.value})}/></label>
     </>:<span className="bulk-warning">{reason(r)}</span>}
   </section>)}</div>
   <p>{t('Confirmed','Подтверждено')} · {verified.length} / {ready.length}</p>
   <label className="line-check"><input type="checkbox" checked={checked} disabled={busy} onChange={e=>setChecked(e.target.checked)}/>{t('I reviewed the list and consequences','Проверил список и последствия')}</label>
   <footer><button disabled={busy} onClick={()=>setStage('select')}>{t('Back','Назад')}</button>
   <button className="rc-danger" disabled={busy||!checked||!ready.length||verified.length!==ready.length} onClick={()=>setStage('confirm')}>{removeText}</button></footer>
  </>}
  {stage==='confirm'&&<section role="alertdialog" aria-label={title}>
    <h3>{remove?removeText:global?allText:disableText} · {remove?ready.length:targets.length}?</h3>
    {remove?<p className="bulk-warning">{t('This cannot be undone.','Отменить удаление будет невозможно.')}</p>:targetList}
    <footer><button onClick={()=>setStage(remove?'review':'select')}>{t('No','Нет')}</button>
    <button disabled={busy||global&&!complete} className="rc-danger" onClick={()=>{if(remove){setStage('result');void confirmDelete()}else void save(targets,false)}}>{t('Yes','Да')}</button></footer>
  </section>}
  {stage==='result'&&<><div className="review-list" role="status">{results.map((r,i)=><p key={i}>{r}</p>)}{busy&&t('Working…','Выполняется…')}</div>
    <footer><button disabled={busy} onClick={close}>{t('Close','Закрыть')}</button></footer></>}
 </dialog>;
}
