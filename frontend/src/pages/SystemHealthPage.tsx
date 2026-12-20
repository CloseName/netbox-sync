import {useEffect,useState} from 'react';
import {fetchHealth} from '../api/health';
import {fetchDiagnostics} from '../api/diagnostics';
import {useLanguage} from '../ui/language';
import {RefreshControl} from '../ui/RefreshControl';

type Result={status:string;note?:string};
export function SystemHealthPage(){
 const [lang]=useLanguage(),t=(en:string,ru:string)=>lang==='ru'?ru:en;
 const [revision,setRevision]=useState(0),[states,setStates]=useState<Record<string,Result>>({});
 const labels:Record<string,string>={api:'API',application:t('Application','Приложение'),database:'PostgreSQL',registry:t('Source registry','Реестр источников'),netbox:t('NetBox configuration','Настройки NetBox'),run_history:t('Run history','История запусков'),discovery_worker:t('Inventory collection','Сбор инвентаря'),apply_worker:t('Apply plan','Применение плана'),scheduler:t('Scheduler','Планировщик')};
 useEffect(()=>{
  let active=true;
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),15000);
  const signal=controller.signal;
  function show(key:string,status:string,note?:string){
   if(active)setStates(old=>({...old,[key]:{status:status.toLowerCase(),note}}));
  }
  async function check(keys:string[],read:()=>Promise<void>){
   try{await read()}catch{keys.forEach(k=>show(k,'unavailable','failed'))}
  }
  const workers=['run_history','discovery_worker','apply_worker','scheduler'] as const;
  const core=['application','database','registry','netbox'] as const;
  void Promise.all([
   check(['api'],async()=>{
    const r=await fetch('/api/v1/health',{cache:'no-store',signal});
    if(!r.ok||!((await r.json()).status==='healthy'))throw Error();
    show('api','healthy');
   }),
   check([...core],async()=>{
    const {components}=await fetchHealth(signal);
    for(const k of core){
     const result=components[k];
     show(k,result.status,k==='netbox'&&result.status==='unknown'?
      (result.message.startsWith('Configuration present')?'configured':result.message.startsWith('Configuration incomplete')?'missing':undefined):undefined);
    }
   }),
   check([...workers],async()=>{
    const {components}=await fetchDiagnostics(signal);
    for(const k of workers)show(k,components[k].status);
   })
  ]).finally(()=>clearTimeout(timer));
  return ()=>{active=false;controller.abort();clearTimeout(timer)};
 },[revision]);
 const loading=Object.keys(labels).some(k=>!states[k]);
 return <section className="rc-settings">
  <header><h2>{t('System health','Состояние системы')}</h2><RefreshControl loading={loading} refresh={()=>{setStates({});setRevision(v=>v+1)}}/></header>
  <div aria-live="polite">{Object.entries(labels).map(([key,label])=>{
   const result=states[key],status=result?.status;
   const description=!result?t('Checking','Проверяем'):result.note==='failed'?t('Check failed','Нет ответа'):
    result.note==='configured'?t('Configured','Заданы'):result.note==='missing'?t('Incomplete','Не заполнены'):
    status==='healthy'?t('Available','Доступно'):status==='unavailable'?t('Unavailable','Недоступно'):
    status==='degraded'?t('Limited','Ограничено'):t('Unknown','Нет данных');
   return <div key={key} className="health-line"><span>{label}</span>
    <span>{description}</span><b aria-hidden="true" className={'health-dot '+(status??'loading')}>{status==='healthy'?'✓':status==='unavailable'?'×':status==='degraded'?'!':status?'–':''}</b>
   </div>
  })}</div>
 </section>;
}
