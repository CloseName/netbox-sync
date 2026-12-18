import {useCallback} from 'react';
import {usePermission} from '../AuthGate';
import {fetchPfSense} from '../api/pfsense';
import {fetchAccounts} from '../pages/SelectelPage';
import {useResource} from './useResource';
import {useLanguage} from './language';

export type ProviderRow={
 kind:'pfsense'|'selectel'; id:string; name:string; subtitle:string; to:string;
 state:string;schedule:string; error:boolean;last?:string;next?:string;
};
export function useProviders(){
 const admin=usePermission('bootstrap.manage');
 const [lang]=useLanguage(),t=(en:string,ru:string)=>lang==='ru'?ru:en;
 const pf=useResource(fetchPfSense);
 const cloud=useResource(useCallback((signal:AbortSignal)=>admin?fetchAccounts(signal):Promise.resolve({items:[],import_ready:false}),[admin]));
 const rows:ProviderRow[]=[];
 for(const a of cloud.data?.items??[]){
  if(a.deleted)continue;
  const error=!!a.error||a.status==='attention';
  rows.push({kind:'selectel',id:'account-'+a.account,to:'/sources/selectel#account-'+a.account,
   name:a.name,subtitle:'№ '+a.account,error,
   state:error?t('Review collection','Проверь сбор'):a.enabled===false?t('Disabled','Отключён'):
    a.status==='completed'?t('Import confirmed','Импорт подтверждён'):a.status==='running'?t('Running','В работе'):
    t('Open account','Открыть аккаунт'),
   schedule:!a.schedule||a.schedule.kind==='off'?t('Off','Выкл.'):a.schedule.time||t('Scheduled','Включено'),
   last:a.finished_at?new Date(a.finished_at*1000).toISOString():undefined,
   next:a.next_run?new Date(a.next_run*1000).toISOString():undefined});
 }
 for(const v of pf.data?.items??[])rows.push({kind:'pfsense',id:'vm-'+v.id,to:'/sources/pfsense#vm-'+v.id,
  name:v.name,subtitle:v.cluster,state:t('View in NetBox','Просмотр в NetBox'),schedule:'—',error:false});
 return {rows,admin,pf,cloud,refresh:()=>{pf.refresh();if(admin)cloud.refresh();}};
}
