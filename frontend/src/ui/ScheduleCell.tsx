import {useEffect, useRef, useState} from 'react';
import {fetchSchedule, type Schedule} from '../api/schedule';
import {interval} from './format';
import {tr} from './i18n';
import {language,useLanguage} from './language';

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
  return label+' · '+calendar.time+(language()==='ru'?' МСК':' MSK');
}

type Summary = {schedule: Schedule} | 'unknown' | 'off';
async function summary(id:string, signal:AbortSignal):Promise<Summary>{
    const schedule=await fetchSchedule(id,signal);
    return schedule.sync_enabled ? {schedule} : 'off';
}

export function ScheduleCell({id,revision}:{id:string;revision:string|null}){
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
      summary(id,controller.signal).then(result=>{
        if(!disposed) setValue(controller.signal.aborted?'unknown':result);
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
  },[id,revision]);
  return <span ref={element}>{!value?'…':value==='unknown'?tr('Unavailable'):
    value==='off'?(language==='ru'?'Выкл.':'Off'):frequency(value.schedule)}</span>;
}
