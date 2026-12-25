import {useLanguage} from './language';

export type ProviderTab = 'overview'|'resources'|'schedule'|'connection';
export function ProviderTabs({value,change,busy=false,resources=false}:{resources?:boolean;value:ProviderTab;change:(tab:ProviderTab)=>void;busy?:boolean}){
  const [language]=useLanguage();
  const labels=language==='ru'?['Обзор','Ресурсы','Расписание','Подключение']:['Overview','Resources','Schedule','Connection'];
  return <div className="provider-tabs" role="group" aria-label={language==='ru'?'Разделы источника':'Source sections'}>
    {(['overview','resources','schedule','connection'] as const).map((tab,index)=>
       (tab!=='resources'||resources)&&<button key={tab} type="button" disabled={busy} aria-pressed={tab===value} onClick={()=>change(tab)}>{labels[index]}</button>)}
  </div>;
}
