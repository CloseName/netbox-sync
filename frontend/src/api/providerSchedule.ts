import {saveAccountSchedule} from '../pages/SelectelPage';
import type {ProviderSchedule} from '../pages/SelectelSchedule';
import type {BulkRow} from '../ui/bulk';

export async function saveExternal(row:BulkRow,minutes:number|null,schedule:ProviderSchedule,signal:AbortSignal){
 if(row.kind==='selectel'){
  await saveAccountSchedule(row.id.slice(8),schedule,signal);
  return true;
 }
 if(row.kind!=='pfsense')throw Error();
 const url='/api/v1/pfsense/'+encodeURIComponent(row.id.slice(3));
 const response=await fetch(url+'/status',{cache:'no-store',signal});
 if(!response.ok)throw Error();
 const current=await response.json();
 if(!current.ssh_port){
  if(minutes!==null||current.sync_enabled)throw Error();
  return false;
 }
 if(minutes===null&&current.sync_enabled===false)return false;
 const policy=await fetch('/api/v1/policy',{cache:'no-store',signal});
 if(!policy.ok)throw Error();
 const {revision}=await policy.json();
 if(!Number.isInteger(revision))throw Error();
 const result=await fetch(url+'/schedule',{method:'POST',signal,headers:{'Content-Type':'application/json','X-NetBox-Sync-CSRF':'same-origin'},
  body:JSON.stringify({sync_enabled:minutes!==null,interval_minutes:minutes??current.interval_minutes,policy_revision:revision})});
 if(!result.ok||(await result.json()).error)throw Error();
 return true;
}
