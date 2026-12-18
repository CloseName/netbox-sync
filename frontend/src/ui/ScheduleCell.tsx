import {useEffect, useRef, useState} from 'react';
import {fetchSchedule, type Schedule} from '../api/schedule';
import {interval} from './format';
import {tr} from './i18n';
import {useLanguage} from './language';

// The list DTO omits sync_calendar. Resolve only rows in view, sharing a
// bounded queue between all cells. Never derive calendar cadence from seconds.
const waiting = new Set<() => void>();
let active = 0;
function pump() {
  while (active < 4 && waiting.size) {
    const next = waiting.values().next().value!;
    waiting.delete(next);
    active++;
    next();
  }
}

export function frequency(schedule: Schedule) {
  const calendar=schedule.sync_calendar;
  if (!calendar) return interval(schedule.sync_interval_seconds);
  const label=calendar.mode==='weekly'
    ? tr(['Monday','Tuesday','Wednesday','Thursday','Friday','Saturday','Sunday'][calendar.day!-1])
    : calendar.mode==='daily' ? tr('Daily') : tr('Monthly')+' '+calendar.day;
  return label+' · '+calendar.time+' MSK';
}

type Summary = {schedule: Schedule} | {minutes: number} | 'unknown' | 'off';
async function summary(id:string, pf:boolean, signal:AbortSignal):Promise<Summary>{
  if (!pf) {
    const schedule=await fetchSchedule(id,signal);
    return schedule.sync_enabled ? {schedule} : 'off';
  }
  const response=await fetch('/api/v1/pfsense/'+encodeURIComponent(id)+'/status',{cache:'no-store',signal});
  if(!response.ok) return 'unknown';
  const state=await response.json();
  if(!state.ssh_port || typeof state.sync_enabled!=='boolean') return 'unknown';
  if(!state.sync_enabled) return 'off';
  return Number.isSafeInteger(state.interval_minutes)&&state.interval_minutes>0 ? {minutes:state.interval_minutes} : 'unknown';
}

export function ScheduleCell({id,pf=false,revision}:{id:string;pf?:boolean;revision:string|null}){
  const element=useRef<HTMLSpanElement>(null);
  const [language]=useLanguage();
  const [value,setValue]=useState<Summary>();
  useEffect(()=>{
    let disposed=false;
    const controller=new AbortController();
    setValue(undefined);
    const start=()=>{
      observer.disconnect();
      const timer=setTimeout(()=>controller.abort(),15000);
      summary(id,pf,controller.signal).then(result=>{
        if(!controller.signal.aborted) setValue(result);
      }).catch(()=>{if(!disposed)setValue('unknown')}).finally(()=>{
        clearTimeout(timer);
        active--;
        pump();
      });
    };
    const observer=new IntersectionObserver(([entry])=>{
      if(disposed || !entry.isIntersecting) {waiting.delete(start);return;}
      waiting.add(start);
      pump();
    });
    observer.observe(element.current!);
    return ()=>{disposed=true;observer.disconnect();waiting.delete(start);controller.abort();};
  },[id,pf,revision]);
  return <span ref={element}>{!value?'…':value==='unknown'?tr('Unavailable'):
    value==='off'?(language==='ru'?'Выкл.':'Off'):'minutes' in value?interval(value.minutes*60):frequency(value.schedule)}</span>;
}
