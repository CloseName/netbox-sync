import {Search} from '../ui/Workspace';
import {RefreshControl} from '../ui/RefreshControl';
import {useEffect,useState} from 'react';
import {useLanguage} from '../ui/language';
import {authRequest} from '../AuthGate';
export function DestinationPolicyPage(){
 const [lang]=useLanguage(),t=(en:string,ru:string)=>lang==='ru'?ru:en;
 const [policy,setPolicy]=useState<any>(null),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const [host,setHost]=useState(''),[query,setQuery]=useState(''),[confirm,setConfirm]=useState('');
 async function load(){
  setError('');setBusy(true);
  try{setPolicy(await authRequest('policy'))}
  catch{setPolicy(null);setError(t('Policy unavailable.','Не удалось получить правила.'))}
  finally{setBusy(false)}
 }
 useEffect(()=>{void load()},[]);
 const editable=policy?.mode==='managed'&&policy?.ceiling==='public-ipv4';
 async function apply(address:string,revoke=false){
  if(busy||!editable)return;
  setBusy(true);setError('');
  try{
   await authRequest('policy',{host:address,...(revoke?{operation:'revoke'}:{}),expected_revision:policy.revision,request_id:crypto.randomUUID()});
   if(!revoke)setHost('');
   setConfirm('');await load()
  }catch{setError(t('Check the address and refresh the list before trying again.','Проверь адрес и обнови список перед повтором.'))}
  finally{setBusy(false)}
 }
 const rows:string[]=(policy?.allowed_hosts??[]).filter((h:string)=>h.toLowerCase().includes(query.trim().toLowerCase()));
 return <main className="rc-settings">
 <header><h2>{t('Allowed addresses','Допустимые адреса')}</h2><RefreshControl loading={busy} refresh={()=>{setConfirm('');void load()}}/></header>
 {error&&<p role="alert">{error}</p>}
 {policy&&<>
  {editable?<form className="inline-edit" onSubmit={e=>{e.preventDefault();void apply(host.trim())}}>
   <label>{t('Server name or IPv4','Имя узла или IPv4')}<input value={host} required maxLength={253} onChange={e=>setHost(e.target.value)}/></label>
   <button className="primary" disabled={busy||!host.trim()}>{t('Allow','Разрешить')}</button>
  </form>:<p>{t('Managed on the server','Правила задаются на сервере')}</p>}
  <Search label={t('Find address','Найти адрес')} value={query} change={setQuery}/>
  <table><thead><tr><th>{t('Address','Адрес')}</th><th/></tr></thead><tbody>
  {rows.map(h=><tr key={h}><td>{h}</td><td>{editable&&(confirm===h?<>{t('Revoke access?','Отозвать разрешение?')} <button disabled={busy} className="rc-danger" onClick={()=>void apply(h,true)}>{t('Yes','Да')}</button> <button disabled={busy} onClick={()=>setConfirm('')}>{t('No','Нет')}</button></>:<button disabled={busy} className="plain" onClick={()=>setConfirm(h)}>{t('Revoke','Отозвать')}</button>)}</td></tr>)}
  </tbody></table>
  {!rows.length&&<p>{t('No addresses','Нет адресов')}</p>}
 </>}
 </main>;
}
