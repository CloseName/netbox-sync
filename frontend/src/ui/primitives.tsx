import {language} from './language';
import {tr} from "./i18n";
import {useId,useState,useSyncExternalStore,type ReactNode} from "react";
import type { Status } from "./status";
import { exactTime, relativeTime } from "./format";
export function Badge({ value, code }: { value: Status; code?: string }) {
  return (
    <span className={`badge badge-${value.tone}`} title={code}>
      <span aria-hidden="true">{value.icon}</span> {tr(value.label)}
    </span>
  );
}
let clockNow=Date.now();const clockListeners=new Set<()=>void>();let clockTimer:ReturnType<typeof setInterval>|undefined;
function subscribeClock(listener:()=>void){clockListeners.add(listener);if(!clockTimer){clockNow=Date.now();clockTimer=setInterval(()=>{clockNow=Date.now();clockListeners.forEach(fn=>fn());},10000);}return()=>{clockListeners.delete(listener);if(!clockListeners.size){clearInterval(clockTimer);clockTimer=undefined;}};}
export function Timestamp({ value, occurred = false }: { value: string | null | undefined; occurred?: boolean }) {
  const now=useSyncExternalStore(subscribeClock,()=>clockNow);
  const current=Math.max(now,Date.now());
  return value ? (
    <time dateTime={value} title={exactTime(value)}>
      {occurred&&Date.parse(value)>current?exactTime(value):relativeTime(value,current)}
      <span className="sr-only"> ({exactTime(value)})</span>
    </time>
  ) : (
    <>{tr("Not recorded")}{" "}</>
  );
}
export function PageHeader({
  title,
  titleAction,
  description,
  actions,
}: {
  title: string;
  titleAction?: ReactNode;
  description?: string;
  actions?: ReactNode;
}) {
  return (
    <div className="page-heading">
      <div>
        {titleAction?<div className="source-title-row"><h1>{title}</h1>{titleAction}</div>:<h1>{title}</h1>}
        {description && <p className="muted">{description}</p>}
      </div>
      <div className="page-actions">{actions}</div>
    </div>
  );
}
export function EmptyState({
  title,
  children,
}: {
  title: string;
  children?: ReactNode;
}) {
  return (
    <div className="empty-state">
      <p>{title}</p>
      {children}
    </div>
  );
}
export function LoadingState({
  label = "Loading data…",
  table = false,
}: {
  label?: string;
  table?: boolean;
}) {
  return (
    <div role="status">
      <span>{tr(label)}</span>
      {table && (
        <div aria-hidden="true" className="skeleton">
          {[1, 2, 3, 4, 5].map((n) => (
            <div key={n} />
          ))}
        </div>
      )}
    </div>
  );
}
export function Alert({
  children,
  retry,
  tone = "danger",
}: {
  children: ReactNode;
  retry?: () => void;
  tone?: "danger" | "warning";
}) {
  return (
    <div className={`alert alert-${tone}`} role="alert">
      <div>{children}</div>
      {retry && <button onClick={retry}>{tr("Retry")}{" "}</button>}
    </div>
  );
}
export function Pagination({page,size,total,change}:{
 page:number;size:number;total:number;change:(key:string,value:string)=>void
}){
 const id=useId(),pages=Math.max(1,Math.ceil(total/size));
 return <div className="pagination rc-pager">
  <span>{total?(page-1)*size+1:0}–{Math.min(page*size,total)} {tr('of')} {total}</span>
  <label htmlFor={id}>{language()==='ru'?'По':'Show'}</label>
  <select id={id} aria-label={tr('Rows per page')} value={size} onChange={e=>change('size',e.target.value)}>
   {[25,50,100].map(n=><option key={n}>{n}</option>)}
  </select>
  <button type="button" aria-label={tr('Previous')} disabled={page<=1} onClick={()=>change('page',String(page-1))}>‹</button>
  <PageField key={page+':'+pages} page={page} pages={pages} go={value=>change('page',String(value))}/>
  <span>{tr('of')} {pages}</span>
  <button type="button" aria-label={tr('Next')} disabled={page>=pages} onClick={()=>change('page',String(page+1))}>›</button>
 </div>;
}
function PageField({page,pages,go}:{page:number;pages:number;go:(value:number)=>void}){
 const [draft,setDraft]=useState(String(page));
 function commit(){
  const target=Math.min(pages,Math.max(1,Math.floor(Number(draft)||page)));
  setDraft(String(target));
  if(target!==page)go(target);
 }
 return <input aria-label={tr('Page')} inputMode="numeric" value={draft} maxLength={7}
  onChange={e=>setDraft(e.target.value.replace(/\D/g,''))}
  onKeyDown={e=>{if(e.key==='Enter'){e.preventDefault();e.currentTarget.blur();}}} onBlur={commit}/>;
}
