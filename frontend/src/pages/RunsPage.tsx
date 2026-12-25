import { useSourcePosition } from '../ui/useSourcePosition';
import {RefreshControl} from '../ui/RefreshControl';
import {BySource,RunTabs} from '../ui/BySource';
import {MoscowTime,useSnapshot} from '../ui/Workspace';
import {openRow} from '../ui/rowNavigation';
import {publicError,knownPublicError} from '../ui/publicErrors';
import {localize as t} from '../ui/localize';
import {useLanguage} from '../ui/language';
import {SourceNames,SourceName,useSourceNames} from '../ui/SourceNames';
import {tr} from "../ui/i18n";
import { useCallback, useState,useEffect } from "react";
import {
  Link,
  useLocation,
  useParams,
  useSearchParams,
} from "react-router-dom";
import { fetchRun, fetchRunPage } from "../api/runs";
import { fetchDiagnostics } from "../api/diagnostics";
import type { SyncRun } from "../api/runs";
import type { Diagnostics } from "../api/diagnostics";
import { runPath, sourcePath } from "../ui/routes";
import { Badge, EmptyState, PageHeader, Timestamp } from "../ui/primitives";
import { ResourceFeedback } from "../ui/ResourceFeedback";
import { useResource } from "../ui/useResource";
import { runStatus, runStates } from "../ui/status";
import { duration, interval } from "../ui/format";
import {
  unknownCounts, countExplanation,
  actionLabels,
  planActions,
  planExplanation,
  runAttention,
  staleEvidence,
  staleExplanation,
} from "../ui/runEvidence";

export function RunsPage() {
  const { runId } = useParams();
  const [params]=useSearchParams(),[lang]=useLanguage();
  if(runId)return <SourceNames><RunDetail id={runId}/></SourceNames>;
  const journal=params.get("view")==="journal"||["source_instance","source_type","status","trigger","cursor"].some(k=>params.has(k));
  return <main className="operations-workspace runs-workspace">
   <header className="page-heading"><h1>{lang==='ru'?'Запуски':'Runs'}</h1></header>
   {journal?<><RunTabs journal/><SourceNames><RunHistory/></SourceNames></>:<BySource/>}
  </main>;
}
function RunHistory() {
  const sources=useSourceNames();
  const [params, setParams] = useSearchParams();
  const [revision,setRevision]=useState(0),[updating,setUpdating]=useState(false);
  const sourceParam = params.get("source_instance") ?? "";
  const [draft, setDraft] = useState({
    origin: sourceParam,
    value: sourceParam,
  });
  const source = draft.origin === sourceParam ? draft.value : sourceParam;
  const query = new URLSearchParams();
  for (const key of [
    "source_instance",
    "source_type",
    "status",
    "trigger",
    "cursor", "limit",
  ]) {
    const value = params.get(key);
    if (value) query.set(key, value);
  }
  const update = (key: string, value: string) => {
    const next = new URLSearchParams(query);
    next.delete("cursor");
    if (value) next.set(key, value);
    else next.delete(key);
    next.set("view","journal");
    setParams(next);
  };
  const clear = () => {
    setDraft({ origin: "", value: "" });
    setParams({view:"journal"});
  };
  return (
    <>
      <datalist id="run-source-names">{sources.map(s=><option key={s.source_instance} value={s.name+" · "+s.address+" · "+s.source_instance}>{s.address}</option>)}</datalist>
      <form
        className="run-filters"
        onSubmit={(e) => {
          e.preventDefault();
          const matches=sources.filter(row=>[row.name,row.address,row.source_instance,row.name+' · '+row.address+' · '+row.source_instance].includes(source.trim()));
          if(matches.length>1){const input=e.currentTarget.elements.namedItem('source') as HTMLInputElement;input.setCustomValidity(tr('Several sources match. Choose the full name and address from the list.'));input.reportValidity();return;}
          const selected=matches[0];
          update("source_instance", selected?.source_instance??source.trim());
        }}
      >
        <label>
          {tr("Source")}{" "}<input list="run-source-names"
            name="source"
            value={source}
            onChange={(e) => {e.target.setCustomValidity('');setDraft({ origin: sourceParam, value: e.target.value });}}
          />
        </label>
        <button type="submit">{tr("Filter source")}</button>
        <RefreshControl loading={updating} refresh={()=>setRevision(n=>n+1)}/>
        <label>
          {tr("Provider")}{" "}<select
            value={params.get("source_type") ?? ""}
            onChange={(e) => update("source_type", e.target.value)}
          >
            <option value="">{tr("All providers")}{" "}</option>
            <option value="proxmox">{tr("Proxmox VE")}{" "}</option>
            <option value="esxi">{tr("VMware ESXi")}{" "}</option>
          </select>
        </label>
        <label>
          {tr("Outcome")}{" "}<select
            value={params.get("status") ?? ""}
            onChange={(e) => update("status", e.target.value)}
          >
            <option value="">{tr("All outcomes")}{" "}</option>
            {Object.entries(runStates).map(([k, v]) => (
              <option value={k} key={k}>
                {tr(v.label)}
              </option>
            ))}
          </select>
        </label>
        <label>
          {tr("Trigger")}{" "}<select
            value={params.get("trigger") ?? ""}
            onChange={(e) => update("trigger", e.target.value)}
          >
            <option value="">{tr("All triggers")}{" "}</option>
            <option value="manual">{tr("Manual")}{" "}</option>
            <option value="scheduled">{tr("Scheduled")}{" "}</option>
          </select>
        </label>
        <button type="button" onClick={clear}>
          {tr("Clear filters")}{" "}</button>
      </form>
      <RunResults
        key={query.toString()} revision={revision} updateLoading={setUpdating}
        query={query.toString()}
        clear={clear}
      />
    </>
  );
}
function RunResults({query,clear,revision,updateLoading}:{query:string;clear:()=>void;revision:number;updateLoading:(busy:boolean)=>void}) {
  const [lang]=useLanguage();
  const [, setParams] = useSearchParams();
  const runs = useResource(
    useCallback(
      (signal) => fetchRunPage(new URLSearchParams(query), signal),
      [query,revision],
    ),
  );
  const diagnostics=useSnapshot();
  const trigger=diagnostics.refresh;
  useEffect(()=>{if(revision)trigger()},[revision,trigger]);
  useEffect(()=>updateLoading(runs.loading||diagnostics.loading),[runs.loading,diagnostics.loading,updateLoading]);
  const filters = new URLSearchParams(query),
    cursor = filters.get("cursor");
  const filtered = ["source_instance", "source_type", "status", "trigger"].some(
    (k) => filters.has(k),
  );
  const size=Number(filters.get('limit'));
  const pageSize=[10,25,50].includes(size)?size:50;
  // The API is cursor-based. Keep the visited cursors in this history entry.
  const history=useLocation().state?.journal;
  const trail:string[]=cursor&&history?.cursor===cursor&&Array.isArray(history.previous)?history.previous:[];
  const knownStart=!cursor||trail[0]==='';
  const offset=trail.length*pageSize;
  const count=runs.data?.runs.length??0;
  function go(target:string,previous:string[],limit=pageSize){
    const params=new URLSearchParams(filters);
    if(target)params.set('cursor',target);
    else params.delete('cursor');
    params.set('view','journal');
    params.set('limit',String(limit));
    setParams(params,{state:{journal:{cursor:target,previous}}});
    window.scrollTo(0,0);
  }
  const pager=runs.data&&(
    <nav className="pagination rc-pager" aria-label={tr("Run history pages")}>
      {cursor&&<button type="button" onClick={()=>go('',[])}>{tr("Newest runs")}</button>}
      <span>{knownStart&&count?String(offset+1)+'–'+(offset+count):(lang==='ru'?'Показано · ':'Shown · ')+count}</span>
      <label>{lang==='ru'?'По':'Rows'}
       <select value={pageSize} onChange={event=>go('',[],Number(event.target.value))}>
        {[10,25,50].map(n=><option key={n}>{n}</option>)}
       </select>
      </label>
      <button type="button" aria-label={tr('Previous')} disabled={!trail.length||runs.loading}
        onClick={()=>go(trail[trail.length-1],trail.slice(0,-1))}>‹</button>
      {knownStart&&<span>{trail.length+1}</span>}
      <button type="button" aria-label={tr('Older runs')} disabled={!runs.data.next_cursor||runs.loading}
        onClick={()=>{if(runs.data?.next_cursor)go(runs.data.next_cursor,[...trail,cursor??''])}}>›</button>
    </nav>
  );
  return (
    <>
      <div className="list-tools">
       {runs.data&&pager}
      </div>
      <ResourceFeedback resource={runs} label={tr("history")} table />
      <ResourceFeedback
        resource={diagnostics}
        label={tr("diagnostic evidence")}
        evidenceAt={diagnostics.data?.generated_at}
      />
      {diagnostics.data &&
        diagnostics.data.components.run_history.status !== "HEALTHY" && (
          <p className="muted">
            {tr("Stale assessment unavailable: the run history check did not succeed.")}{" "}</p>
        )}
      {diagnostics.error && (
        <p className="muted">
          {tr("Recorded outcomes remain visible; diagnostic attention may be incomplete.")}{" "}</p>
      )}
      {runs.data && (
        <>
          {runs.data.runs.length ? (
            <RunTable
              runs={runs.data.runs}
              diagnostics={diagnostics.data}
              context={query}
            />
          ) : (
            <EmptyState
              title={
                cursor
                  ? tr("No older runs were returned.")
                  : filtered
                    ? tr("No runs match these filters.")
                    : tr("No runs have been recorded yet.")
              }
            >
              {filtered ? (
                <button onClick={clear}>{tr("Clear filters")}{" "}</button>
              ) : (
                !cursor && <Link to="/sources">{tr("Open Sources")}{" "}</Link>
              )}
            </EmptyState>
          )}
          <div className="list-foot">{pager}</div>
        </>
      )}
    </>
  );
}
function RunTable({
  runs,
  diagnostics,
  context,
}: {
  runs: SyncRun[];
  diagnostics: Diagnostics | null;
  context: string;
}) {
  const journal=useLocation().state?.journal;
  const {table,remember}=useSourcePosition(context,true,'journal');
  return (
    <div
      ref={table}
      className="source-table run-table"
      role="region"
      aria-label={tr("Run history table")}
      tabIndex={0}
    >
      <table>
        <thead>
          <tr>
            {["Started","Source","Outcome","Trigger"].map(label=>
              <th scope="col" key={label}>{tr(label)}</th>)}
          </tr>
        </thead>
        <tbody onClick={openRow}>
          {runs.map((run) => {
            const stale = !!staleEvidence(
              run,
              run.source_instance,
              diagnostics,
            );
            return (
              <tr key={run.run_id}>
                <td>
                  <Link to={runPath(run.run_id)} onClick={()=>remember(runPath(run.run_id))} state={{ runsQuery: context,journal }}>
                    <MoscowTime value={run.started_at} />
                  </Link>
                </td>
                <td>
                  <Link to={sourcePath(run.source_instance)} onClick={()=>remember(runPath(run.run_id))}>
                    <SourceName id={run.source_instance}/>
                  </Link>
                  <small>
                    {run.source_type === "proxmox"
                      ? tr("Proxmox VE")
                      : tr("VMware ESXi")}
                  </small>
                </td>
                <td>
                  <Link to={runPath(run.run_id)} onClick={()=>remember(runPath(run.run_id))} state={{ runsQuery: context,journal }}>
                    <Badge value={runStatus(run.status, stale)} />
                  </Link>
                </td>
                <td><details className="run-extra">
                  <summary>{run.trigger === "manual" ? tr("Manual") : tr("Scheduled")}</summary>
                  <dl>
                    <dt>{tr("Duration")}</dt><dd>{duration(run.duration_ms)}</dd>
                    <dt>{tr("Plan actions")}</dt><dd>{planActions(run)}</dd>
                    <dt>{tr("Attention")}</dt><dd>{tr(runAttention(run, stale))}</dd>
                  </dl>
                </details></td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
function RunDetail({ id }: { id: string }) {
  const run = useResource(useCallback((signal) => fetchRun(id, signal), [id]));
  useEffect(()=>{if(run.data?.status!=="RUNNING")return;const timer=setInterval(run.refresh,5000);return()=>clearInterval(timer);},[run.data?.status,run.refresh]);
  const diagnostics = useResource(fetchDiagnostics);
  const location = useLocation();
  const query =
    typeof location.state?.runsQuery === "string"
      ? location.state.runsQuery
      : "";
  const data = run.data;
  const stale =
    data && staleEvidence(data, data.source_instance, diagnostics.data);
  return (
    <main className="operations-workspace">
      <PageHeader
        title={tr("Run details")}
        description={tr("Recorded outcome and supporting evidence.")}
        actions={
          <RefreshControl loading={run.loading||diagnostics.loading} refresh={()=>{run.refresh();diagnostics.refresh()}}/>
        }
      />
      <p>
        <Link state={{journal:location.state?.journal}} to={typeof location.state?.bySource==='string'?'/runs'+location.state.bySource:'/runs?view=journal'+(query?'&'+query:'')}>{tr("Back to runs")}{" "}</Link>
      </p>
      <ResourceFeedback resource={run} label={tr("run")} />
      {data && (
        <>
          <section className="source-panel">
            <h2>{tr("Outcome")}{" "}</h2>
            <dl className="source-facts">
              <div>
                <dt>{tr("Outcome")}{" "}</dt>
                <dd>
                  <Badge value={runStatus(data.status, !!stale)} />
                </dd>
              </div>
              <div>
                <dt>{tr("Source")}{" "}</dt>
                <dd>
                  <Link to={sourcePath(data.source_instance)}>
                    <SourceName id={data.source_instance}/>
                  </Link>
                  <small>
                    {data.source_type === "proxmox"
                      ? tr("Proxmox VE")
                      : tr("VMware ESXi")}
                  </small>
                </dd>
              </div>
              <div>
                <dt>{tr("Trigger")}{" "}</dt>
                <dd>{data.trigger === "manual" ? tr("Manual") : tr("Scheduled")}</dd>
              </div>
              <div>
                <dt>{tr("Started")}{" "}</dt>
                <dd>
                  <Timestamp value={data.started_at} />
                </dd>
              </div>
              <div>
                <dt>{tr("Duration")}{" "}</dt>
                <dd>{duration(data.duration_ms)}</dd>
              </div>
              <div>
                <dt>{tr("Attention")}{" "}</dt>
                <dd>{tr(runAttention(data, !!stale))}</dd>
              </div>
            </dl>
            {['FAILED','FAILED_BEFORE_WRITE','BLOCKED','LOCKED','PARTIALLY_APPLIED','OUTCOME_UNCERTAIN'].includes(data.status)&&<RunFailure run={data}/>}
            {stale && (
              <div className="evidence-note">
                <p>{tr(staleExplanation)}</p>
                {stale.age_seconds !== null && (
                  <p>
                    {tr("Age at diagnostic snapshot:")}{" "}{interval(stale.age_seconds)}.
                  </p>
                )}
                <p>{stale.safe_message}</p>
              </div>
            )}
            {["OUTCOME_UNCERTAIN", "PARTIALLY_APPLIED"].includes(
              data.status,
            ) && (
              <p className="evidence-note">
                {tr("Verify the final state before planning another sync. Recorded plan counts do not confirm what was applied.")}{" "}</p>
            )}
          </section>
          <details className="source-panel">
            <summary>{tr("Plan actions")}</summary>
            <p className="muted">{tr(planExplanation)}</p>{unknownCounts(data)&&<p>{tr(countExplanation(data))}</p>}
            <dl className="source-facts">
              {Object.entries(actionLabels).map(([key, label]) => (
                <div key={key}>
                  <dt>{tr(label)}</dt>
                  <dd>{unknownCounts(data)?tr("Unknown"):data.actions[key as keyof SyncRun["actions"]]}</dd>
                </div>
              ))}
            </dl>
          </details>
          {(data.status!=="SUCCEEDED"||!data.finished_at)&&<section className="source-panel">
            <h2>{tr("Result message")}{" "}</h2>
            <details><summary>{tr("Technical details")}</summary><p>
              {data.error_message_safe ||
                tr("No additional result message was recorded.")}
            </p></details>
            <h3>{tr("Recorded lifecycle")}{" "}</h3>
            <ol className="run-lifecycle">
              <li>
                {tr("Started:")}{" "}<Timestamp value={data.started_at} />
              </li>
              <li>
                {data.finished_at ? (
                  <>
                    {tr("Finished:")}{" "}<Timestamp value={data.finished_at} />
                  </>
                ) : stale ? (
                  tr("Completion unconfirmed")
                ) : (
                  tr("Completion timestamp not recorded")
                )}
              </li>
            </ol>
          </section>}
          <section className="source-panel">
            <h2>{tr("Diagnostic evidence")}{" "}</h2>
            <ResourceFeedback
              resource={diagnostics}
              evidenceAt={diagnostics.data?.generated_at}
              label={tr("diagnostic evidence")}
            />
            {diagnostics.data && (
              <p>
                {tr("Snapshot:")}{" "}<Timestamp value={diagnostics.data.generated_at} />.{" "}
                {stale
                  ? tr("This run appears in the stale evidence.")
                  : data.status!=="RUNNING"?tr("The recorded terminal result is shown above."):tr("No matching stale evidence in this bounded snapshot; this does not establish completion.")}
              </p>
            )}
            <p>
              <Link to={sourcePath(data.source_instance) + "/diagnostics"}>
                {tr("Open source diagnostics")}{" "}</Link>
            </p>
          </section>
          <details className="source-panel">
            <summary>{tr("Technical details")}{" "}</summary>
            <dl className="technical-facts">
              {Object.entries({
                "Run ID": data.run_id,
                "Recorded status": data.status,
                "Plan digest": data.plan_digest,
                "Planner version": data.planner_version,
                "Safe code": data.error_code,
                "Started timestamp": data.started_at,
                "Finished timestamp": data.finished_at,
                "Created by": data.created_by,
              }).map(([label, value]) => (
                <div key={tr(label)}>
                  <dt>{tr(label)}</dt>
                  <dd>{value ?? tr("Not recorded")}</dd>
                </div>
              ))}
            </dl>
          </details>
        </>
      )}
    </main>
  );
}

function RunFailure({run}:{run:SyncRun}){
 const reason=knownPublicError(run.error_code)?publicError(run.error_code):null;
 const prevented=['FAILED_BEFORE_WRITE','BLOCKED','LOCKED'].includes(run.status);
 return <div className="issue-advice" role="status">
  <strong>{reason?.message??(run.status==='LOCKED'?t('Another operation holds the lock','Другая операция заняла блокировку'):
   run.status==='BLOCKED'?t('The plan is blocked','План заблокирован'):t('Cause not confirmed','Причина не подтверждена'))}</strong>
  <p>{prevented?t('No writes to NetBox.','Запись в NetBox не начиналась.'):run.status==='PARTIALLY_APPLIED'?
    t('Some changes were applied.','Часть изменений внесена.'):t('Writes to NetBox cannot be ruled out.','Возможна запись в NetBox.')}</p>
  <p>{!prevented?t('Compare the journal and NetBox before retrying.','До повтора сверь журнал и объекты в NetBox.'):
    reason?.action??t('Check the source diagnostics and rebuild the plan.','Проверь диагностику источника и пересобери план.')}</p>
 </div>;
}
