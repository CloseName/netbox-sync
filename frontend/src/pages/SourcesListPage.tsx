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
import { fetchDiagnostics } from "../api/diagnostics";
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
  const canSelect = canSchedule || canRemove;
  const canSelectel = usePermission('bootstrap.manage');
  const canRegister = usePermission('source.register');
  const sources = useResource(fetchSources),
    diagnostics = useResource(fetchDiagnostics);
  const [params, setParams] = useSearchParams();
  const location = useLocation(), navigate = useNavigate();
  const [teamWarning,setTeamWarning]=useState(!!location.state?.addedSource?.teamUnconfirmed);
  const [added,setAdded]=useState<{name:string;id:string;teamUnconfirmed?:boolean}|null>(location.state?.addedSource??null);
  useEffect(()=>{if(!added)return;const timer=setTimeout(()=>setAdded(null),10000);return()=>clearTimeout(timer);},[added]);
  useEffect(()=>{if(location.state?.addedSource)navigate(location.pathname+location.search,{replace:true,state:null});},[location,navigate]);
  const result = querySources(
    composeSources(sources.data ?? [], diagnostics.data),
    params,
  );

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
        {tr(label)}{" "}
        {result.query.sort === key
          ? result.query.direction === "asc"
            ? "↑"
            : "↓"
          : "↕"}
      </button>
    </th>
  );
  return (
    <main className="source-registry">
      {typeof location.state?.removedSource==='string'&&<p role="status">{language==='ru'?'Источник удалён. Его данные в Sync очищены; общие и чужие объекты сохранены.':'Source removed. Its Sync data is cleared; shared and foreign objects are preserved.'} <strong>{location.state.removedSource}</strong></p>}
      <PageHeader
        title={tr("Sources")}
        actions={<div className="sources-actions">
          <RefreshControl loading={sources.loading||diagnostics.loading} error={sources.error||diagnostics.error} received={sources.received} refresh={refresh}/>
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
      <div className="registry-tools">
        <div className="green-filters provider-filters" role="group" aria-label={t('Platform','Платформа')}>
          {(['','esxi','proxmox'] as const).map(provider=>
            <button type="button" key={provider} aria-pressed={result.query.provider===provider} onClick={()=>change('provider',provider)}>
              {provider===''?t('Hypervisors','Гипервизоры'):provider==='esxi'?'ESXi':'Proxmox'}
              <small>{sources.data?.filter(s=>!provider||s.type===provider).length??'…'}</small>
            </button>)}
          {canSelectel&&<Link to="/sources/selectel">Selectel</Link>}
          <Link to="/sources/pfsense">pfSense</Link>
        </div>
        <SourceFilters query={result.query} change={change}/>
      </div>
      <div className="registry-actions">
        {canSelect && <SourcesBulkActions selected={result.rows.map(r=>r.source).filter(s=>selected.has(s.source_instance))} refresh={refresh}/>}
        <Pagination page={result.page} size={result.query.size} total={result.total} change={change}/>
      </div>
      {sources.loading && !sources.data ? (
        <LoadingState table label={tr("Loading sources…")} />
      ) : (
        sources.data &&
        (sources.data.length === 0 ? (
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
                  {result.rows.map(
                    ({ source: s, diagnostic: d }) => (
                      <tr key={s.source_instance}>{canSelect && <td><input type="checkbox" aria-label={t("Select ","Выбрать ")+s.name} checked={selected.has(s.source_instance)} onChange={e=>setSelected(before=>{const next=new Set(before);e.target.checked?next.add(s.source_instance):next.delete(s.source_instance);return next;})}/></td>}
                        <th scope="row">
                          <Link
                            to={sourcePath(s.source_instance)}
                            onClick={()=>remember(sourcePath(s.source_instance))}
                            state={{
                              from: location.pathname + location.search,
                            }}
                          >
                            {s.name}
                          </Link>
                          <small>{s.site_slug} · {s.cluster_name}</small>
                          {!s.enabled && <small>{tr("Source disabled")}{" "}</small>}
                        </th>

                        <td className="registry-result"><SourceResult evidence={d}/></td>
                        <td className="registry-platform"><span><ProviderIcon provider={s.type}/>{s.type==='esxi'?'ESXi':'Proxmox'}</span></td>
                        <td>
                          {s.enabled && s.sync_enabled ? (
                            <>{tr("Every")}{" "}{interval(s.sync_interval_seconds)}</>
                          ) : (
                            tr("Automatic sync off")
                          )}
                          {!s.enabled && s.sync_enabled && (
                            <small>{tr("Configured on; source disabled")}{" "}</small>
                          )}
                          {d?.next_expected_at &&
                            s.enabled &&
                            s.sync_enabled && (
                              <small className="secondary-cell">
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
      <p className="muted evidence">
        {tr("Sources received")}{" "}<Timestamp value={sources.received} /> {tr("· Diagnostics checked")}{" "}<Timestamp value={diagnostics.data?.generated_at} />{tr(". Configuration is not a connectivity check.")}{" "}</p>
    </main>
  );
}
