import {createContext,useCallback,useContext,useEffect,useState,type ReactNode} from 'react';
import {useLocation} from 'react-router-dom';
import {fetchDiagnostics} from '../api/diagnostics';
import {useResource} from './useResource';
import {useLanguage} from './language';
import {exactTime} from './format';
import {attention,diagnosticsUsable} from './operations';

type DiagnosticResource = ReturnType<typeof useResource<Awaited<ReturnType<typeof fetchDiagnostics>>>>;
const Snapshot = createContext<DiagnosticResource | null>(null);
export function useSnapshot() {
  const snapshot = useContext(Snapshot);
  if (!snapshot) throw new Error('Missing workspace');
  return snapshot;
}
export function Workspace({children}:{children:ReactNode}) {
  const {pathname} = useLocation();
  const load = useCallback((signal:AbortSignal)=>fetchDiagnostics(signal),[pathname]);
  const diagnostics = useResource(load);
  return <Snapshot.Provider value={diagnostics}>{children}</Snapshot.Provider>;
}
export function ProblemCount(){
  const {data,error} = useSnapshot();
  const count = !error && diagnosticsUsable(data) ? data!.sources.filter(row=>attention(row)).length : null;
  return count ? <b className="nav-count" aria-hidden="true">{count}</b> : null;
}
export function MoscowTime({value,date=true}:{value?:string|null;date?:boolean}){
  const [language]=useLanguage();
  if(!value||!Number.isFinite(Date.parse(value)))return <>—</>;
  const d=new Date(value),zone='Europe/Moscow';
  return <time dateTime={value} title={exactTime(value)}>
    {date&&d.toLocaleDateString(language,{timeZone:zone,day:'2-digit',month:'2-digit',year:'numeric'})+' · '}
    {d.toLocaleTimeString(language,{timeZone:zone,hour:'2-digit',minute:'2-digit',hour12:false})} {language==='ru'?'МСК':'MSK'}
  </time>;
}
export function PageClock(){
  const [now,setNow]=useState(()=>new Date().toISOString());
  useEffect(()=>{const timer=setInterval(()=>setNow(new Date().toISOString()),15000);return()=>clearInterval(timer)},[]);
  return <span className="page-clock"><MoscowTime value={now}/></span>;
}
export function Search({label,placeholder,value,change}:{label:string;placeholder?:string;value:string;change:(v:string)=>void}){
  return <label className="rc-search">
    <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.7"><circle cx="10" cy="10" r="7.5"/><path d="m16 16 6 6"/></svg>
    <input type="search" aria-label={label} placeholder={placeholder||label} value={value} onChange={event=>change(event.target.value)}/>
  </label>;
}
