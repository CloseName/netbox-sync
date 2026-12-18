import {Link} from 'react-router-dom';
import {ProviderIcon} from '../ui/ProviderIcon';
import {useLocation} from 'react-router-dom';
import {Search} from '../ui/Workspace';
import {RefreshControl} from '../ui/RefreshControl';
import {useEffect,useState} from 'react';
import {fetchPfSense} from '../api/pfsense';
import {useResource} from '../ui/useResource';
import {useLanguage} from '../ui/language';
export function PfSensePage(){
 const resource=useResource(fetchPfSense),[revision,setRevision]=useState(0),[q,setQ]=useState(''),[language]=useLanguage();
 const t=(en:string,ru:string)=>language==='ru'?ru:en;
 const {hash}=useLocation();
 useEffect(()=>{
  if(resource.data&&/^#vm-\d+$/.test(hash))document.getElementById(hash.slice(1))?.scrollIntoView({block:'center'});
 },[hash,resource.data]);
 const selected=resource.data?.items.find(vm=>hash==='#vm-'+vm.id);
 if(selected)return <main className="pf-workspace">
  <Link to="/sources/pfsense">← pfSense</Link>
  <h1 className="provider-name"><ProviderIcon provider="pfsense"/>{selected.name}</h1>
  <p className="muted">{[selected.cluster,selected.site,selected.address].filter(Boolean).join(" · ")}</p>
  <PfSenseConnect key={selected.id} vm={selected} standalone/>
 </main>;
 return <main className="pf-workspace"><h1>pfSense ({resource.data?.count??'…'})</h1><p>{t('Virtual machines whose name contains pfsense, regardless of letter case. Select the correct cluster before connecting.','Виртуальные машины, имя которых содержит pfsense без учёта регистра. Перед подключением проверьте кластер.')}</p>
 <div className="registry-tools"><Search label={t("Search","Поиск")} value={q} change={setQ}/><div className="sources-actions"><RefreshControl loading={resource.loading} error={resource.error} received={resource.received} refresh={()=>{resource.refresh();setRevision(n=>n+1);}}/></div>
 </div>
 {resource.error&&<p role="alert">{t('List unavailable. Retry refresh.','Список недоступен. Повторите обновление.')}</p>}
 <div className="scroll-region pfsense-list-table"><table><thead><tr><th>{t('VM','ВМ')}</th><th>{t('Cluster','Кластер')}</th><th>{t('Site','Площадка')}</th><th>{t('Address','Адрес')}</th><th>{t('Synchronization','Синхронизация')}</th></tr></thead><tbody>
 {resource.data?.items.filter(vm=>(vm.name+' '+vm.cluster+' '+vm.site).toLowerCase().includes(q.toLowerCase())).map(vm=><tr key={vm.id} id={"vm-"+vm.id}><td><a href={vm.url} target="_blank" rel="noreferrer">{vm.name}</a> (#{vm.id})</td><td>{vm.cluster}</td><td>{vm.site}</td><PfSenseConnect vm={vm} refreshRevision={revision}/></tr>)}
 </tbody></table></div>{resource.data?.count===0&&<p>{t('No matching virtual machines.','Подходящих виртуальных машин нет.')}</p>}</main>;
}
import {PfSenseConnect} from '../components/PfSenseConnect';
