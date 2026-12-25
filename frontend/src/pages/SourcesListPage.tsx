import {ProviderIcon} from '../ui/ProviderIcon';
import {useSourcePosition} from '../ui/useSourcePosition';
import {SourceResult} from '../ui/SourceResult';
import {SourcesBulkActions} from '../components/SourcesBulkActions';
import {RefreshControl} from '../ui/RefreshControl';
import {useEffect,useState} from 'react';
import {useLanguage} from '../ui/language';
import {usePermission} from '../AuthGate';
import {tr} from "../ui/i18n";
import { SourceFilters } from "../ui/SourceFilters";
import { Link, useLocation, useSearchParams, useNavigate } from "react-router-dom";
import { fetchSources } from "../api/sources";
import {Search,useSnapshot} from '../ui/Workspace';
import {useProviders} from '../ui/Providers';
import { useResource } from "../ui/useResource";
import { ResourceNotice } from "../ui/ResourceNotice";
import {
  EmptyState,
  LoadingState,
  PageHeader,
  Pagination,
  Timestamp,
} from "../ui/primitives";
import {ScheduleCell} from "../ui/ScheduleCell";
import {openRow} from "../ui/rowNavigation";
import { composeSources, querySources } from "../ui/operations";
import { sourcePath } from "../ui/routes";
export function SourcesListPage() {
  const [language]=useLanguage(),t=(en:string,ru:string)=>language==='ru'?ru:en;
  const canSchedule = usePermission('source.schedule');
  const canRemove = usePermission('source.remove');
  const [bulk,setBulk]=useState(false);
  const allowBulk=canSchedule || canRemove;
  const canSelect = allowBulk && bulk;
  const providers=useProviders();
  const canSelectel = usePermission('bootstrap.manage');
  const canRegister = usePermission('source.register');
  const sources = useResource(fetchSources),
    diagnostics = useSnapshot();
  const [params, setParams] = useSearchParams();
  const location = useLocation(), navigate = useNavigate();
  const [teamWarning,setTeamWarning]=useState(!!location.state?.addedSource?.teamUnconfirmed);
  const [added,setAdded]=useState<{name:string;id:string;teamUnconfirmed?:boolean}|null>(location.state?.addedSource??null);
  useEffect(()=>{if(!added)return;const timer=setTimeout(()=>setAdded(null),10000);return()=>clearTimeout(timer);},[added]);
  useEffect(()=>{if(location.state?.addedSource)navigate(location.pathname+location.search,{replace:true,state:null});},[location,navigate]);
  const pending=providers.loading||sources.loading||diagnostics.loading;
  const filters=new URLSearchParams(params);
  if(!filters.has('size'))filters.set('size','50');
  const vendor=['pfsense','selectel'].includes(params.get('provider')||'')?params.get('provider'):null;
  if(vendor)filters.delete('provider');
  const all=composeSources(sources.data??[],diagnostics.data);
  const {query}=querySources([],filters);
  const extra=providers.rows.filter(row=>
    (!vendor||row.kind===vendor)&&!query.provider&&!query.health&&!query.site&&!query.schedule&&
    (!query.attention||query.attention===(row.unknown?'unknown':row.error?'yes':'no'))&&
    [row.name,row.subtitle,row.kind,row.search].join(' ').toLowerCase().includes(query.q.toLowerCase().trim()));
  const sorted=querySources(vendor?[]:all,filters,true);
  const total=extra.length+sorted.total;
  const page=Math.min(query.page,Math.max(1,Math.ceil(total/query.size)));
  const start=(page-1)*query.size;
  // Sort the combined collection before paging, including cloud and VM rows.
  const combined=[...sorted.rows.map(host=>({host,name:host.source.name,
   priority:host.attention?.priority,last:host.diagnostic?.latest_run?.started_at,next:host.diagnostic?.next_expected_at})),
   ...extra.map(provider=>({provider,name:provider.name,priority:provider.error?(provider.level==='danger'?2:6):undefined,last:provider.last,next:provider.next}))];
  const direction=query.direction==='desc'?-1:1;
  combined.sort((a,b)=>{
    const key=query.sort==='attention'?'priority':query.sort==='last'||query.sort==='next'?query.sort:'name';
    const av=a[key],bv=b[key];
    if(av==null||bv==null)return av==null&&bv==null?a.name.localeCompare(b.name):av==null?1:-1;
    return direction*(typeof av==='number'&&typeof bv==='number'?av-bv:String(av).localeCompare(String(bv)));
  });
  const result={query,total,page,rows:combined.slice(start,start+query.size)};
  const counts={esxi:all.filter(r=>r.source.type==='esxi').length,proxmox:all.filter(r=>r.source.type==='proxmox').length};
  const options=[
    {label:t('All','Все'),key:'',count:all.length+providers.rows.length},
    {label:'ESXi',key:'esxi',count:counts.esxi},{label:'Proxmox',key:'proxmox',count:counts.proxmox},
    ...(canSelectel?[{label:'Selectel',key:'selectel',count:providers.cloud.data?providers.rows.filter(row=>row.kind==='selectel').length:undefined}]:[]),
    {label:'pfSense',key:'pfsense',count:providers.pf.data?.count},
  ];

  const {table,remember} = useSourcePosition(location.search, !!sources.data && !pending);
  // Browser history changes before React commits a navigation transition.
  // Read that URL so rapid filter edits cannot resurrect a just-cleared query.
  const change = (key: string, value: string) => {
    const next = new URLSearchParams(window.location.search);
    value ? next.set(key, value) : next.delete(key);
    if (key !== "page") next.delete("page");
    if (key === "attention") next.delete("health");
    if(key!=="q")window.scrollTo(0,0);
    setParams(next, { replace: key === "q" });
  };
  const refresh = () => {
    providers.refresh();
    sources.refresh();
    diagnostics.refresh();
  };
  const sort = (key: string) => {
    const next = new URLSearchParams(window.location.search);
    next.set("sort", key);
    next.set(
      "direction",
      result.query.sort === key && result.query.direction === "asc"
        ? "desc"
        : "asc",
    );
    next.delete("page");
    setParams(next);
  };
  const heading = (label: string, key: string) => (
    <th
      scope="col"
      aria-sort={
        result.query.sort === key
          ? result.query.direction === "asc"
            ? "ascending"
            : "descending"
          : "none"
      }
    >
      <button className="sort-button" onClick={() => sort(key)}>
        {key==='attention'?t('State','Состояние'):tr(label)}{" "}
        {result.query.sort === key
          ? result.query.direction === "asc"
            ? "↑"
            : "↓"
          : "↕"}
      </button>
      {key==='attention'&&<SourceFilters value={query.attention} change={change}/>}
    </th>
  );
  return (
    <main className="source-registry">
      {typeof location.state?.removedSource==='string'&&<p role="status">{language==='ru'?'Источник удалён. Его данные в Sync очищены; общие и чужие объекты сохранены.':'Source removed. Its Sync data is cleared; shared and foreign objects are preserved.'} <strong>{location.state.removedSource}</strong></p>}
      <PageHeader
        title={tr("Sources")}
        actions={<div className="sources-actions">
          {allowBulk&&<button type="button" aria-pressed={bulk} onClick={()=>{setBulk(true)}}>{t('Bulk actions','Массовые действия')}</button>}
          {canRegister&&<Link className="button primary" to="/sources/add"><span aria-hidden="true">＋ </span>{tr("Add Source")}</Link>}
        </div>}
      />
      {teamWarning&&<p role="alert" className="source-error">{t('Source added, but team assignment is unconfirmed. Check the source team before retrying assignment.','Источник добавлен, но назначение команды не подтверждено. Проверьте команду источника перед повторным назначением.')} <button type="button" onClick={()=>setTeamWarning(false)}>{t('Dismiss','Закрыть')}</button></p>}
      {added&&<div className="source-added-notice" role="status" aria-live="polite"><span>{t('Source ','Источник ')}<strong>{added.name}</strong>{t(' added',' добавлен')}</span><button type="button" aria-label={t('Dismiss notification','Закрыть уведомление')} onClick={()=>setAdded(null)}>×</button></div>}
      <ResourceNotice
        resource={sources}
        name="Sources"
        retry={sources.refresh}
      />
      <ResourceNotice
        resource={diagnostics}
        name="Diagnostics"
        retry={diagnostics.refresh}
      />
      {(providers.pf.error||providers.cloud.error)&&<p role="status">{t('Some providers are unavailable','Часть источников недоступна')} <button className="plain" onClick={providers.refresh}>{tr('Retry')}</button></p>}
      <div className="registry-tools">
        <div className="green-filters provider-filters" role="group" aria-label={t('Platform','Платформа')}>
          {options.map(o=><button key={o.key} type="button" aria-pressed={(vendor||query.provider)===o.key} onClick={()=>change('provider',o.key)}>
            {o.label} <small>{!pending?o.count:'…'}</small>
           </button>)}
        </div>
      </div>
      <div className="list-tools">
        <Search label={tr('Search sources')} value={query.q} change={v=>change('q',v)}/>
        <RefreshControl loading={sources.loading||diagnostics.loading||providers.pf.loading||providers.cloud.loading} refresh={refresh}/>
        {canSelect && <SourcesBulkActions available={sources.data??[]} providers={providers.rows} complete={!!sources.data&&!sources.error&&!sources.loading&&!!providers.pf.data&&providers.pf.data.items.length===providers.pf.data.count&&!providers.pf.loading&&!providers.pf.error&&!!providers.cloud.data&&!providers.cloud.error&&!providers.cloud.loading} close={()=>setBulk(false)} refresh={refresh}/>}
        {!pending&&<Pagination page={result.page} size={result.query.size} total={result.total} change={change}/>}
      </div>
      {pending ? (
        <LoadingState table label={tr("Loading sources…")} />
      ) : (
        sources.data &&
        (sources.data.length === 0 && !providers.rows.length ? (
          <EmptyState title={tr("No sources have been registered.")}>
            {canRegister && <Link to="/sources/add">{tr("Add Source")}{" "}</Link>}
          </EmptyState>
        ) : result.total === 0 ? (
          <EmptyState title={tr("No sources match these filters.")}>
            <p>{t("Change the search or sync status.","Измените поиск или статус синхронизации.")}</p>
          </EmptyState>
        ) : (
          <>
            <div ref={table} key={location.search}
              className="source-table source-list-table scroll-region"
              tabIndex={0}
              role="region"
              aria-label={tr("Sources table")}
            >
              <table>
                <caption className="sr-only">
                  {tr("Registered sources with configuration and diagnostic evidence")}{" "}</caption>
                <thead>
                  <tr>
                    {heading("Source", "name")}
                    <th scope="col">{t("Platform","Платформа")}</th>
                    {heading("Last result", "attention")}
                    <th scope="col">{tr("Schedule")}{" "}</th>

                  </tr>
                </thead>
                <tbody onClick={openRow}>
                   {result.rows.map(item=>{
                    if('provider' in item){
                     const row=item.provider;
                     return <tr key={row.id}>
                    <th scope="row"><Link onClick={()=>remember(row.to)} to={row.to} state={{from:location.pathname+location.search}}>{row.name}</Link><small>{row.subtitle}</small></th>
                    <td className="registry-platform"><span><ProviderIcon provider={row.kind}/>{row.kind==='selectel'?'Selectel':'pfSense'}</span></td>
                    <td className="registry-result"><Link to={row.to} onClick={()=>remember(row.to)} state={{from:location.pathname+location.search}}><span className={'badge badge-'+(row.level)}>{row.state}</span></Link>{row.reason&&<small>{row.reason}</small>}</td>
                    <td>{row.schedule}</td>
                  </tr>;
                    }
                    const {source:s,diagnostic:d}=item.host;
                    return (
                      <tr key={s.source_instance}>
                        <th scope="row">
                          <Link
                            title={[s.address,s.site_slug,s.cluster_name].filter(Boolean).join(" · ")} to={sourcePath(s.source_instance)}
                            onClick={()=>remember(sourcePath(s.source_instance))}
                            state={{
                              from: location.pathname + location.search,
                            }}
                          >
                            {s.name}
                          </Link>
                          <small className="sr-only" title={s.address}>{[s.site_slug,s.cluster_name].filter(x=>x&&x!==s.name).join(' · ')}</small>

                        </th>

                        <td className="registry-platform"><span><ProviderIcon provider={s.type}/>{s.type==='esxi'?'ESXi':'Proxmox'}</span></td>
                        <td className="registry-result">{s.enabled?<SourceResult evidence={d}/>:<span className="muted">{tr("Source disabled")}</span>}</td>
                        <td>
                          {s.enabled && s.sync_enabled ? (
                            <><ScheduleCell id={s.source_instance} revision={sources.received}/></>
                          ) : (
                            <span title={tr("Automatic sync off")}>{t('Off','Выкл.')}</span>
                          )}
                          {!s.enabled && s.sync_enabled && (
                            <small>{tr("Configured on; source disabled")}{" "}</small>
                          )}
                          {d?.next_expected_at &&
                            s.enabled &&
                            s.sync_enabled && (
                              <small className="sr-only">
                                {tr("Expected")}{" "}{" "}
                                <Timestamp value={d.next_expected_at} />
                              </small>
                            )}
                        </td>

                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </>
        ))
      )}

      <div className="list-foot">        {!pending&&<Pagination page={result.page} size={result.query.size} total={result.total} change={change}/>}</div>
    </main>
  );
}
