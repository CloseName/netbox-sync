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
import { interval } from "../ui/format";
import { composeSources, querySources } from "../ui/operations";
import { sourcePath } from "../ui/routes";
export function SourcesListPage() {
  const [selected,setSelected]=useState<Set<string>>(new Set());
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
  const filters=new URLSearchParams(params);
  if(!filters.has('size'))filters.set('size','50');
  // Merge the already sorted hypervisor rows with read-only provider links before paging.
  const all=composeSources(sources.data??[],diagnostics.data);
  const {query}=querySources([],filters);
  const extra=providers.rows.filter(row=>
    !query.provider&&!query.health&&!query.site&&!query.schedule&&
    (!query.attention||query.attention===(row.kind==='pfsense'?'unknown':row.error?'yes':'no'))&&
    [row.name,row.subtitle,row.kind].join(' ').toLowerCase().includes(query.q.toLowerCase().trim()));
  const sorted=querySources(all,filters,true);
  const total=extra.length+sorted.total;
  const page=Math.min(query.page,Math.max(1,Math.ceil(total/query.size)));
  const start=(page-1)*query.size;
  const external=extra.slice(start,start+query.size);
  const result={query,total,page,rows:sorted.rows.slice(Math.max(0,start-extra.length),Math.max(0,start+query.size-extra.length))};
  const counts={esxi:all.filter(r=>r.source.type==='esxi').length,proxmox:all.filter(r=>r.source.type==='proxmox').length};
  const options=[
    {label:t('All','Все'),key:'',count:all.length+providers.rows.length},
    {label:'ESXi',key:'esxi',count:counts.esxi},{label:'Proxmox',key:'proxmox',count:counts.proxmox},
    ...(canSelectel?[{label:'Selectel',key:'selectel',count:providers.cloud.data?providers.rows.filter(row=>row.kind==='selectel').length:undefined}]:[]),
    {label:'pfSense',key:'pfsense',count:providers.pf.data?.count},
  ];

  const {table,remember} = useSourcePosition(location.search, !!sources.data && !diagnostics.loading);
  // Browser history changes before React commits a navigation transition.
  // Read that URL so rapid filter edits cannot resurrect a just-cleared query.
  const change = (key: string, value: string) => {
    setSelected(new Set());
    const next = new URLSearchParams(window.location.search);
    value ? next.set(key, value) : next.delete(key);
    if (key !== "page") next.delete("page");
    if (key === "attention") next.delete("health");
    setParams(next, { replace: key === "q" });
  };
  useEffect(()=>setSelected(new Set()),[location.search]);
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
          {allowBulk&&<button type="button" aria-pressed={bulk} onClick={()=>{setBulk(!bulk);setSelected(new Set())}}>{t('Bulk actions','Массовые действия')}</button>}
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
         {options.map(o=>o.key==='selectel'||o.key==='pfsense'?
           <Link key={o.key} to={'/sources/'+o.key}>{o.label} <small>{o.count??'—'}</small></Link>:
           <button key={o.key} type="button" aria-pressed={query.provider===o.key} onClick={()=>change('provider',o.key)}>
            {o.label} <small>{sources.data?o.count:'…'}</small>
           </button>)}
        </div>
        <Search label={tr('Search sources')} value={query.q} change={v=>change('q',v)}/>
        <div className="mobile-filters">
         <select aria-label={t('Platform','Платформа')} value={query.provider} onChange={event=>{
           const v=event.target.value;
           if(v==='selectel'||v==='pfsense')navigate('/sources/'+v);else change('provider',v);
         }}>{options.map(o=><option key={o.key} value={o.key}>{o.label} · {o.count??'—'}</option>)}</select>
         <SourceFilters value={query.attention} change={change}/>
        </div>
      </div>
      <div className="registry-actions">
<details className="registry-check"><summary>{t('Data status','Состояние данных')}</summary>
        <RefreshControl loading={sources.loading||diagnostics.loading} error={sources.error||diagnostics.error} received={sources.received} refresh={refresh}/>
        <p className="muted evidence">
        {tr("Sources received")}{" "}<Timestamp value={sources.received} /> {tr("· Diagnostics checked")}{" "}<Timestamp value={diagnostics.data?.generated_at} />{tr(". Configuration is not a connectivity check.")}{" "}</p>
      </details>
        {canSelect && <SourcesBulkActions selected={result.rows.map(r=>r.source).filter(s=>selected.has(s.source_instance))} refresh={refresh}/>}
        <Pagination page={result.page} size={result.query.size} total={result.total} change={change}/>
      </div>
      {sources.loading && !sources.data ? (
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
                    {canSelect && <th scope="col"><input type="checkbox" aria-label={t("Select this page","Выбрать эту страницу")} checked={result.rows.length>0&&result.rows.every(r=>selected.has(r.source.source_instance))} onChange={e=>setSelected(new Set(e.target.checked?result.rows.map(r=>r.source.source_instance):[]))}/></th>}
                    {heading("Source", "name")}

                    {heading("Last result", "attention")}
                    <th scope="col">{t("Platform","Платформа")}</th>
                    <th scope="col">{tr("Schedule")}{" "}</th>

                  </tr>
                </thead>
                <tbody>
                  {external.map(row=><tr key={row.id}>
                    {canSelect&&<td/>}
                    <th scope="row"><Link onClick={()=>remember(row.to)} to={row.to}>{row.name}</Link><small>{row.subtitle}</small></th>
                    <td className="registry-result"><Link to={row.to}><span className={'badge badge-'+(row.error?'danger':row.kind==='pfsense'?'neutral':'success')}>{row.state}</span></Link></td>
                    <td className="registry-platform"><span><ProviderIcon provider={row.kind}/>{row.kind==='selectel'?'Selectel':'pfSense'}</span></td>
                    <td>{row.schedule}</td>
                  </tr>)}
                  {result.rows.map(
                    ({ source: s, diagnostic: d }) => (
                      <tr key={s.source_instance}>{canSelect && <td><input type="checkbox" aria-label={t("Select ","Выбрать ")+s.name} checked={selected.has(s.source_instance)} onChange={e=>setSelected(before=>{const next=new Set(before);e.target.checked?next.add(s.source_instance):next.delete(s.source_instance);return next;})}/></td>}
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
                          {!s.enabled && <small>{tr("Source disabled")}{" "}</small>}
                        </th>

                        <td className="registry-result"><SourceResult evidence={d}/></td>
                        <td className="registry-platform"><span><ProviderIcon provider={s.type}/>{s.type==='esxi'?'ESXi':'Proxmox'}</span></td>
                        <td>
                          {s.enabled && s.sync_enabled ? (
                            <>{interval(s.sync_interval_seconds)}</>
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
                    ),
                  )}
                </tbody>
              </table>
            </div>
          </>
        ))
      )}

    </main>
  );
}
