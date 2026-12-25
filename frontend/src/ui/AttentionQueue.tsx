import {Search,MoscowTime} from './Workspace';
import {useState,type ReactNode} from 'react';
import {Link} from 'react-router-dom';
import {useLanguage} from './language';
import {tr} from './i18n';
import {runPath, sourcePath} from './routes';
import {Timestamp} from './primitives';
import {exactTime} from './format';
import type {SourceRow} from './operations';

// Only the presentation groups differ. The diagnostic priority is owned by attention().
import type {ProviderRow} from './Providers';
type IssueRow=Omit<SourceRow,'source'>&{source:Pick<SourceRow['source'],'name'|'address'|'source_instance'|'cluster_name'>;account?:ProviderRow};
function isError(row: IssueRow) {
  return row.attention!.priority <= 2 ||
    ['FAILED','FAILED_BEFORE_WRITE','BLOCKED'].includes(row.diagnostic?.latest_run?.status ?? '');
}

export function AttentionQueue({rows:hosts,accounts,toolbar,available}: {accounts?:ProviderRow[];rows: SourceRow[];toolbar:ReactNode;available:boolean}) {
  const [language] = useLanguage();
  const t = (en: string, ru: string) => language === 'ru' ? ru : en;
  const [group, setGroup] = useState(0);
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState('');
  const query = search.trim().replace(/^[№#]\s*/, '').toLowerCase();
  const cloud:IssueRow[]=(accounts??[]).filter(a=>a.error).map(account=>({
    source:{source_instance:account.id,name:account.name,address:account.subtitle,cluster_name:account.kind},
    account,attention:{priority:account.level==='danger'?2:6,label:account.reason||account.state}
  }));
  const rows:IssueRow[]=[...hosts,...cloud].sort((a,b)=>a.attention!.priority-b.attention!.priority);
  const matches = rows.filter(({source, diagnostic, attention}) =>
    !query || [source.name, source.source_instance, source.address, source.cluster_name,
      diagnostic?.latest_run?.run_id, tr(attention!.label)]
      .some(value => value?.toLowerCase().includes(query)));
  const errors = matches.filter(isError);
  const groups = [matches, errors, matches.filter(row => !isError(row))];
  const visible = groups[group];
  const current = visible.find(row => row.source.source_instance === selected) ?? visible[0];
  const evidence = current?.diagnostic;
  const run = evidence?.latest_run;
  const issue = current?.attention;
  const uncertain = issue?.priority === 1;
  const delayed = issue?.priority === 4;
  const blocked = evidence?.plan_blocked && !uncertain;
  const next = uncertain ? 'Some changes may already be in NetBox. Review the journal and current objects before another sync.'
    : blocked ? 'Resolve the conflicting plan rows, then build a new plan.'
    : delayed ? 'Check the schedule and the last run before changing the interval.'
    : 'Open the source to check access and the last operation.';
  const account=current?.account;
  const source=account?account.to:current&&sourcePath(current.source.source_instance);
  const title = account?(account.kind==='pfsense'?'pfSense':'Selectel')+' · '+issue?.label:issue?.priority === 3 ? t('Run completion needs checking','Проверь завершение запуска')
    : uncertain ? t('Write outcome unconfirmed','Результат записи не подтверждён')
    : issue ? tr(issue.label) : '';
  return <>
    <div className="attention-tools">
      <div className="green-filters" role="group" aria-label={tr('Problems')}>
        {[tr('All'),t('Errors','Ошибки'),t('Warnings','Предупреждения')].map((label, index) =>
          <button key={index} type="button" aria-pressed={group===index}
            onClick={()=>{setGroup(index);setSelected('');}}>{label} <small>{groups[index].length}</small></button>)}
      </div>
      <Search label={tr('Search sources')} value={search} placeholder={t('Source or run ID','Имя или номер')}
        change={q=>{setSearch(q);setSelected('')}}/>
      {toolbar}
    </div>
    {!available&&!rows.length ? <p role="status" className="quiet-empty">{tr('Source attention cannot be fully evaluated.')}</p>
    : !rows.length ? <p role="status" className="quiet-empty">{tr('No source attention items reported.')}</p>
    : current && issue ? <div className="attention-layout">
      <div className="attention-queue" key={group + ':' + search} role="group" aria-label={tr('Action required')}>
        {visible.map(row=>{
          const time = row.account?.last??row.diagnostic?.latest_run?.started_at;
          return <button key={row.source.source_instance} type="button"
            aria-pressed={row===current} aria-controls="issue-panel"
            onClick={()=>{
              setSelected(row.source.source_instance);
              if(window.matchMedia('(max-width: 760px)').matches)
                document.getElementById('issue-panel')?.focus();
            }}>
            <strong className={isError(row)?'error-dot':'warning-dot'}>{tr(row.attention!.label)}</strong>
            <span>{row.source.name}</span>
            {time && <time dateTime={time} title={exactTime(time)}>
              {new Date(time).toLocaleTimeString(language,{timeZone:'Europe/Moscow',hour:'2-digit',minute:'2-digit',hour12:false})}
            </time>}
          </button>;
        })}
      </div>
      <article id="issue-panel" className="attention-case" tabIndex={-1} aria-live="polite">
        <div className="issue-heading">
          <span className={isError(current)?'badge badge-danger':'badge badge-warning'}>
            {isError(current)?t('Error','Ошибка'):t('Warning','Предупреждение')}
          </span>
          {run && <MoscowTime value={run.started_at} date={false}/>}
        </div>
        <h2>{title}</h2>
        <Link to={account?source:source+(evidence?.plan_blocked?'/sync':'#diagnostics')}>{current.source.name}</Link>
        {uncertain&&<p>{t('Changes may already be in NetBox. Verify the outcome before retrying.','Часть изменений могла попасть в NetBox. Проверь результат перед повторной записью.')}</p>}
        <div className="issue-advice"><strong>{t('What to check','Что проверить')}</strong>
          <p>{account?.kind==='pfsense'?t('Open the VM and check the last collection and connection settings.','Открой ВМ и проверь последний сбор и параметры подключения.'):account?t('Check the last import in the Selectel account before retrying.','Сверь результат последнего импорта в аккаунте Selectel до повторного запуска.'):uncertain?t('Compare the run journal with NetBox objects.','Сверь журнал запуска с объектами в NetBox.'):tr(next)}</p>
          {evidence?.latest_success_at && <small>{t('Last success','Последний успех')} · <Timestamp value={evidence.latest_success_at}/></small>}
        </div>
        <div className="page-actions">
          <Link className="button primary" to={account?source:source+(uncertain?'#configuration':blocked?'/sync':delayed?'/schedule':'#diagnostics')}>
            {account?tr('Review collection result'):uncertain?t('Review result','Проверить результат'):tr(blocked?'Review plan':delayed?'Open schedule':'Open source')}
          </Link>
          {run && <Link to={runPath(run.run_id)}>{tr('Open run')+' №'+run.run_id.slice(0,8)}</Link>}
        </div>
      </article>
    </div> : <p role="status">{t('No matching sources','Нет подходящих источников')}</p>}
  </>;
}
