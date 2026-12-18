import {tr} from "./i18n";
import {useLanguage} from './language';
export function SourceFilters({value,change}:{value:string;change:(key:string,value:string)=>void}){
 const [lang]=useLanguage();
 return <select className={'state-filter'+(value?' filtered':'')} aria-label={tr('Sync status')} title={tr('Sync status')}
   value={value} onChange={e=>change('attention',e.target.value)}>
   <option value="">{lang==='ru'?'Состояние':'All states'}</option>
   <option value="yes">{tr("Needs attention")}</option>
   <option value="no">{tr("None reported")}</option>
   <option value="unknown">{tr("Status unavailable")}</option>
 </select>;
}
