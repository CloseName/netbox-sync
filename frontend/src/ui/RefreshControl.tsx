import {useLanguage} from './language';
export function RefreshControl({loading,error,refresh,disabled,name}:{name?:string;loading:boolean;disabled?:boolean;error?:boolean;received?:string|null;refresh:()=>void}){
 const [language]=useLanguage();
 const label=name??(language==='ru'?'Обновить':'Refresh');
 return <button type="button" className="rc-icon refresh-control" aria-label={label} title={label} disabled={loading||disabled} aria-busy={loading} onClick={refresh}>
   <svg width="19" height="19" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24" aria-hidden="true">
    <path d="M20.5 10a8.6 8.6 0 0 0-15-4L3 9m0-6v6h6M3.5 14a8.6 8.6 0 0 0 15 4l2.5-3m0 6v-6h-6"/>
   </svg>{error&&<span className="sr-only">{language==='ru'?'Не удалось обновить':'Refresh failed'}</span>}
 </button>;
}
