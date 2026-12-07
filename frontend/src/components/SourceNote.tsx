import {useCallback, useState} from 'react';
import {usePermission, usePrincipal} from '../AuthGate';
import {sourceLifecycle} from '../api/lifecycle';
import {useLanguage} from '../ui/language';
import {useResource} from '../ui/useResource';

export function SourceNote({source}: {source:string}) {
  const [language]=useLanguage();
  const t=(en:string,ru:string)=>language==='ru'?ru:en;
  const canEdit=usePermission('source.note');
  const admin=usePrincipal()?.role==='admin';
  const state=useResource(useCallback(signal=>sourceLifecycle(source,signal),[source]));
  const [draft,setDraft]=useState<{text:string;revision:string}|null>(null);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState(false);
  const value=state.data?.note??'';
  const revision=state.data?.revision;
  async function save(){
    if(!draft||!canEdit||busy)return;
    setBusy(true);
    setError(false);
    try {
      const response=await fetch('/api/v1/sources/'+encodeURIComponent(source)+'/note',{
        method:'PATCH',credentials:'same-origin',signal:AbortSignal.timeout(15000),
        headers:{'Content-Type':'application/json','X-NetBox-Sync-CSRF':'same-origin'},
        body:JSON.stringify({note:draft.text,revision:draft.revision})
      });
      if(!response.ok)throw new Error();
      setDraft(null);
      state.refresh();
    } catch {setError(true);}
    finally {setBusy(false);}
  }
  if(state.error)return <button onClick={state.refresh}>{t('Retry loading note','Загрузить заметку повторно')}</button>;
  if(!revision||(!value&&!admin&&!canEdit))return null;
  return <section className="source-panel">
    {(value||admin||draft)&&<h3>{t('Note','Заметка')}</h3>}
    {draft&&canEdit?<div>
      <textarea aria-label={t('Note','Заметка')} disabled={busy} rows={4} maxLength={1000}
        value={draft.text} onChange={e=>setDraft({...draft,text:e.target.value})}/>
      {error&&<p role="alert">{t('Save unconfirmed. Cancel and reload before retrying.',
        'Сохранение не подтверждено. Отмени редактирование и обнови данные перед повтором.')}</p>}
      <div className="page-actions">
        <button disabled={busy} onClick={save}>{t('Save','Сохранить')}</button>
        <button disabled={busy} onClick={()=>{setDraft(null);setError(false);state.refresh();}}>{t('Cancel','Отмена')}</button>
      </div>
    </div>:<>
      {value&&<p style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere'}}>{value}</p>}
      {canEdit&&<button onClick={()=>setDraft({text:value,revision})}>
        {value?t('Edit note','Изменить заметку'):t('Add note','Добавить заметку')}
      </button>}
    </>}
  </section>;
}
