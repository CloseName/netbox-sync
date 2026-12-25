import {RefreshControl} from '../ui/RefreshControl';
import {usePermission} from '../AuthGate';
import {fetchSources} from '../api/sources';
import {useResource} from '../ui/useResource';
import {ResourceNotice} from '../ui/ResourceNotice';
import {composeSources,diagnosticsUsable} from '../ui/operations';
import {tr} from '../ui/i18n';
import {useProviders} from '../ui/Providers';
import {useCloud} from '../ui/Workspace';
import {AttentionQueue} from '../ui/AttentionQueue';
import {useSnapshot} from '../ui/Workspace';

export function OverviewPage(){
 const sources=useResource(fetchSources),diagnostics=useSnapshot(),selectel=usePermission('bootstrap.manage');
 const cloud=useCloud(),providers=useProviders();
 const incomplete=providers.pf.error||providers.rows.some(r=>r.unknown);
 const data=diagnostics.data,usable=diagnosticsUsable(data),rows=composeSources(sources.data??[],data);
 const concerns=rows.filter(r=>r.attention).sort((a,b)=>a.attention!.priority-b.attention!.priority);
 const refresh=()=>{sources.refresh();diagnostics.refresh();providers.refresh();};
 return <main className="overview-workspace">
  <header className="page-heading"><h1>{tr('Problems')}</h1></header>
  <ResourceNotice resource={sources} name="Sources" retry={sources.refresh}/>
  <ResourceNotice resource={diagnostics} name="Diagnostics" retry={diagnostics.refresh}/>
  <section className="attention-panel">
   {!!data?.stale_runs.length&&<p role="status">{tr('Earlier unfinished runs also need checking.')}</p>}
    {incomplete&&<p role="status">pfSense · {tr('Status unavailable')}</p>}
   {providers.loading||sources.loading||diagnostics.loading?<p role="status">{tr('Loading diagnostic summary…')}</p>:<AttentionQueue accounts={providers.rows.filter(row=>row.kind==='selectel'?!cloud.error:!providers.pf.error)} rows={concerns} available={usable&&!!sources.data&&!incomplete&&!cloud.error&&!sources.error&&!diagnostics.error} toolbar={<div className="snapshot-tools">
    <RefreshControl loading={sources.loading||diagnostics.loading||selectel&&cloud.loading} refresh={refresh}/>
   </div>}/> }
  </section>
  {selectel&&cloud.error&&<p role="status">{tr('Selectel status unavailable.')}</p>}
 </main>;
}
