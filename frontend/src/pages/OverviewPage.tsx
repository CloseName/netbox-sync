import {Link} from 'react-router-dom';
import {usePermission} from '../AuthGate';
import {fetchSources} from '../api/sources';
import {useResource} from '../ui/useResource';
import {ResourceNotice} from '../ui/ResourceNotice';
import {composeSources,diagnosticsUsable,completedWithLimitations} from '../ui/operations';
import {tr} from '../ui/i18n';
import {useLanguage} from '../ui/language';
import {SelectelAttention} from '../ui/SelectelAttention';
import {AttentionQueue} from '../ui/AttentionQueue';
import {MoscowTime,PageClock,useSnapshot} from '../ui/Workspace';

export function OverviewPage(){
 const [lang]=useLanguage();
 const sources=useResource(fetchSources),diagnostics=useSnapshot(),selectel=usePermission('bootstrap.manage');
 const data=diagnostics.data,usable=diagnosticsUsable(data),rows=composeSources(sources.data??[],data);
 const concerns=rows.filter(r=>r.attention).sort((a,b)=>a.attention!.priority-b.attention!.priority);
 const componentIssue=data&&Object.values(data.components).some(c=>['DEGRADED','UNAVAILABLE'].includes(c.status));
 const limited=rows.filter(r=>completedWithLimitations(r.diagnostic)).length;
 const refresh=()=>{sources.refresh();diagnostics.refresh();};
 return <main className="overview-workspace">
  <header className="page-heading"><h1>{tr('Problems')}</h1><PageClock/></header>
  <ResourceNotice resource={sources} name="Sources" retry={sources.refresh}/>
  <ResourceNotice resource={diagnostics} name="Diagnostics" retry={diagnostics.refresh}/>
  <section className="attention-panel">
   {componentIssue&&<p role="status">{tr('Some application services need checking.')}</p>}
   {!!data?.stale_runs.length&&<p role="status">{tr('Earlier unfinished runs also need checking.')}</p>}
   <AttentionQueue rows={concerns} available={usable&&!!sources.data} toolbar={<div className="snapshot-tools">
    <span>{lang==='ru'?'Данные на':'Checked'} <MoscowTime value={data?.generated_at} date={false}/></span>
    <button className="plain" disabled={sources.loading||diagnostics.loading} onClick={refresh}>{tr('Refresh')}</button>
    <Link to="/diagnostics">{lang==='ru'?'Службы':'Services'}</Link>
   </div>}/>
   {limited>0&&<Link className="limitations-link" to="/diagnostics">{lang==='ru'?'Ограничения сбора':'Collection limitations'} · {limited}</Link>}
  </section>
  {selectel&&<SelectelAttention/>}
 </main>;
}
