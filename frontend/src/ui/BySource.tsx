import {Pagination} from './primitives';
import {RefreshControl} from './RefreshControl';
import {useState} from 'react';
import {Link} from 'react-router-dom';
import {fetchSources} from '../api/sources';
import {useResource} from './useResource';
import {ResourceNotice} from './ResourceNotice';
import {useProviders} from './Providers';
import {composeSources,diagnosticsUsable,completedWithLimitations} from './operations';
import {MoscowTime,Search,useSnapshot} from './Workspace';
import {useLanguage} from './language';
import {ScheduleCell} from './ScheduleCell';
import {tr} from './i18n';
import {runPath,sourcePath} from './routes';
import {runStatus} from './status';

export function RunTabs({journal}:{journal:boolean}){
 const [lang]=useLanguage();
 return <nav className="run-tabs">
  <Link to="/runs" aria-current={!journal?'page':undefined}>{lang==='ru'?'По источникам':'By source'}</Link>
  <Link to="/runs?view=journal" aria-current={journal?'page':undefined}>{lang==='ru'?'Журнал':'Journal'}</Link>
 </nav>;
}

export function BySource(){
 const [lang]=useLanguage(),t=(en:string,ru:string)=>lang==='ru'?ru:en;
 const [q,setQ]=useState('');
 const sources=useResource(fetchSources),diagnostics=useSnapshot(),providers=useProviders();
 const rows=[...providers.rows.map(row=>({...row,schedule:row.kind==='pfsense'?<ScheduleCell pf id={row.id.slice(3)} revision={providers.pf.received}/>:row.schedule,level:row.error?'danger':row.kind==='pfsense'?'neutral':'success'})),
  ...composeSources(sources.data??[],diagnostics.data).map(({source:s,diagnostic:d,attention})=>{
   const run=d?.latest_run;
   return {id:s.source_instance,name:s.name,subtitle:s.type==='esxi'?'ESXi':'Proxmox',
    state:tr(attention?.label??(!d?'Status unavailable':!run?'No recorded run':completedWithLimitations(d)?'Completed with limitations':runStatus(run.status).label)),
    level:attention?(attention.priority<3?'danger':'warning'):run?runStatus(run.status).tone:'neutral',
    last:run?.started_at,schedule:s.enabled&&s.sync_enabled?<ScheduleCell id={s.source_instance} revision={sources.received}/>:t('Off','Выкл.'),
    next:s.enabled&&s.sync_enabled?d?.next_expected_at:undefined,
    to:run?runPath(run.run_id):sourcePath(s.source_instance)};
  })].filter(row=>[row.name,row.state,row.subtitle].join(' ').toLowerCase().includes(q.trim().toLowerCase()));
 const [size,setSize]=useState(50),[current,setPage]=useState(1);
 const page=Math.min(current,Math.ceil(rows.length/size)||1);
 const pager=<Pagination page={page} total={rows.length} size={size} change={(k,v)=>{
  if(k==='size'){setSize(Number(v));setPage(1)}else setPage(Number(v));window.scrollTo(0,0);
 }}/>;
 return <>
  <RunTabs journal={false}/>
  <div className="list-tools">
   <Search label={t('Source or result','Источник или результат')} value={q} change={v=>{setQ(v);setPage(1)}}/>
   <RefreshControl loading={sources.loading||diagnostics.loading||providers.pf.loading||providers.cloud.loading} refresh={()=>{diagnostics.refresh();sources.refresh();providers.refresh()}}/>
   {pager}
  </div>
  <ResourceNotice resource={sources} name="Sources" retry={sources.refresh}/>
  <ResourceNotice resource={diagnostics} name="Diagnostics" retry={diagnostics.refresh}/>
  {diagnostics.data&&!diagnosticsUsable(diagnostics.data)&&<p role="status">{tr('Source attention cannot be fully evaluated.')}</p>}
  {(providers.cloud.error||providers.pf.error)&&<p role="status">{t('Some providers are unavailable','Часть источников недоступна')}</p>}
  {rows.length?<div className="scroll-region by-source" tabIndex={0} role="region" aria-label={t('By source','По источникам')}>
   <table><thead><tr><th>{tr('Source')}</th><th>{t('Last run, MSK','Последний запуск, МСК')}</th><th>{tr('Schedule')}</th><th>{t('Expected, MSK','Ожидается, МСК')}</th></tr></thead>
    <tbody>{rows.slice((page-1)*size,page*size).map(row=><tr key={row.to+row.id}>
     <th scope="row"><Link to={row.to}>{row.name}</Link><small>{row.subtitle}</small></th>
     <td><Link className={'outcome '+row.level} to={row.to}>{row.state}</Link>{row.last&&<small><MoscowTime value={row.last}/></small>}</td>
     <td data-label={tr('Schedule')}>{row.schedule}</td>
     <td data-label={t('Expected, MSK','Ожидается, МСК')}>{row.next?<MoscowTime value={row.next}/>:row.schedule===t('Off','Выкл.')?t('Manual','Вручную'):'—'}</td>
    </tr>)}</tbody>
   </table>
  </div>:!sources.loading&&<p role="status">{t('No matching sources','Нет подходящих источников')}</p>}
  <div className="list-foot">{pager}</div>
 </>;
}
