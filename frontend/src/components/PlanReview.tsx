import {Pagination} from '../ui/primitives';
import {useLanguage} from '../ui/language';
import {readablePlanItem,planReason,planParent,changedObjectCount,observationRefreshOnly} from '../ui/plan';
import {hasChanges,emptyPlanLabel} from '../ui/plan';
import {tr} from "../ui/i18n";
import { useState, Fragment, type ReactNode } from "react";
import type { SyncPlan, SyncPlanItem } from "../api/sync";
import {
  actionLabels,
  actionStatus,
  countLabels,
  filterPlan,
  planCounts,
  policyRow,
  managedFields,
  fieldText,
  kindLabel,
} from "../ui/plan";
import type { PlanView } from "../ui/plan";
import { Badge, Timestamp } from "../ui/primitives";
export function OperationTotals({plan}:{plan:SyncPlan}) {
  const [language]=useLanguage();
  const grouped=new Map<string,{create:number;update:number}>();
  for (const item of plan.items) {
    if ((item.action!=='CREATE' && item.action!=='UPDATE') || observationRefreshOnly(item)) continue;
    const counts=grouped.get(item.object_kind) ?? {create:0,update:0};
    if (item.action==='CREATE') counts.create++;
    else counts.update++;
    grouped.set(item.object_kind,counts);
  }
  if(!grouped.size || plan.conflicts?.length) return null;
  return <div className="operation-totals"><table>
    <thead><tr><th>{language==='ru'?'Объекты':'Objects'}</th><th>{tr('Create')}</th><th>{tr('Update')}</th></tr></thead>
    <tbody>{Array.from(grouped,([kind,counts])=><tr key={kind}>
      <th scope="row">{tr(kindLabel(kind))}</th><td>{counts.create}</td><td>{counts.update}</td>
    </tr>)}</tbody>
  </table></div>;
}

export function PlanSummary({ plan }: { plan: SyncPlan }) {
  const [language]=useLanguage();
  if(plan.conflicts?.length)return <p role="status">{language==='ru'?'Подсчёт изменений не завершён: план заблокирован.':'Change calculation is incomplete: the plan is blocked.'}</p>;
  const refreshes = plan.items.filter(observationRefreshOnly).length;
  const counts = planCounts(plan.items.filter(item=>!observationRefreshOnly(item)));
  return (
    <dl className="sync-summary"><div><dt>{language==='ru'?'Объектов к записи':tr("Unique changed objects")}</dt><dd>{changedObjectCount(plan.items)}</dd></div>
      {Object.entries(counts)
        .filter(
          ([action, n]) =>
            n ||
            ["CREATE", "UPDATE", "REVIEW_REQUIRED", "BLOCKED"].includes(action),
        )
        .map(([action, count]) => (
          <div key={action}>
            <dt>{(language==='ru' && ({CREATE:'Создать',UPDATE:'Обновить',REVIEW_REQUIRED:'Проверить',BLOCKED:'Блокируют'} as Record<string,string>)[action]) || tr(countLabels[action as keyof typeof countLabels])}</dt>
            <dd>{count}</dd>
          </div>
        ))}
      {!!refreshes && <div><dt>{tr("Observation time updates")}</dt><dd>{refreshes}</dd></div>}
    </dl>
  );
}
export function PlanReview({
  plan,
  received,
  previous,
  toolbar, footer,
  executionBlocked = false,
}: {
  plan: SyncPlan;
  received: string;
  previous: boolean;
  toolbar?: ReactNode;
  footer?: ReactNode;
  executionBlocked?: boolean;
}) {
  const [language]=useLanguage(),t=(en:string,ru:string)=>language==='ru'?ru:en;
  const [view, setView] = useState<PlanView>(
    plan.items.some((item) => item.action === "BLOCKED")
      ? "Attention"
      : "Changes",
  );
  const [action, setAction] = useState(""),
    [kind, setKind] = useState(""),
    [search, setSearch] = useState("");
  const [page,setPage]=useState(1),[size,setSize]=useState(50);
  const changes = planCounts(plan.items.filter(item=>!observationRefreshOnly(item)));
  const rows = filterPlan(plan.conflicts?.length?plan.items.filter(item=>item.action!=='BLOCKED'):plan.items, view, action, kind, search);
  const current=Math.max(1,Math.min(page,Math.ceil(rows.length/size)));
  const groups=rows.slice((current-1)*size,current*size).reduce((map,item)=>{const name=planParent(item,plan.items)||readablePlanItem(item,plan.items).name;map.set(name,[...(map.get(name)??[]),item]);return map;},new Map<string,SyncPlanItem[]>());
  return (
    <section
      className="source-panel plan-review"
      aria-labelledby="plan-review-title"
    >
      <div className="page-heading">
        <h3 id="plan-review-title">{language==='ru'?'К записи':tr("Review plan")}{" "}</h3>
        <Badge
          value={{
            label: executionBlocked ? "Blocked by safety checks" : previous
              ? "Previous plan — build a new plan"
              : plan.apply_allowed
                ? hasChanges(plan.items) ? "Plan permits sync" : emptyPlanLabel(plan.items)
                : "Blocked by safety checks",
            tone: executionBlocked ? "danger" : previous ? "neutral" : plan.apply_allowed ? "info" : "danger",
            icon: executionBlocked ? "!" : previous ? "◷" : plan.apply_allowed ? "✓" : "!",
          }}
        />
        <PlanSummary plan={plan} />
        {toolbar}
      </div>

      {plan.items.some(observationRefreshOnly) && <p className="muted">{tr('Observation time alone does not enable manual sync. The date is saved when synchronizing content changes.')} <button onClick={()=>{setView('Observation time');setAction('');setKind('');setSearch('');setPage(1);}}>{tr('Show observation time updates')}</button></p>}
      {plan.items.some(item=>['IP_OBSERVATION_ONLY','MAC_OBSERVATION_ONLY'].includes(item.reason_code))&&<section className="sync-attention" aria-label={t('Incomplete network assignments','Неполные сетевые назначения')}>
        <h4>{t('Some network assignments require review','Часть сетевых назначений требует проверки')}</h4>
        <p>{t('The plan saves disputed addresses, masks and MACs on NetBox interfaces as observations. It does not assign them. Existing assignments are retained.','План сохраняет спорные адреса, маски и MAC на интерфейсах NetBox как наблюдения, без назначения. Существующие назначения сохраняются.')}</p>
        <details><summary>{t('Show observations','Показать наблюдения')}</summary><ul>{plan.items.filter(item=>['IP_OBSERVATION_ONLY','MAC_OBSERVATION_ONLY'].includes(item.reason_code)).map(item=><li key={item.reason_code+item.external_id}>{item.name}<ul>{observationLines(item,t('global table','глобальная таблица')).map((line,index)=><li key={index}>{line}</li>)}</ul></li>)}</ul></details>
      </section>}
      {!!planCounts(plan.items).UNSUPPORTED&&<button onClick={()=>{setView('Attention');setAction('UNSUPPORTED');setKind('');setSearch('');setPage(1);}}>{tr('Show unsupported categories')}</button>}
      {plan.items.filter(item=>policyRow(item)&&!plan.conflicts?.length).map((item, i) => (
        <p className="sync-safety" key={i}>
          {tr("Retention policy:")}{" "}{planReason(item)}
        </p>
      ))}
      {!!planCounts(plan.items).REVIEW_REQUIRED && (
        <p className="sync-attention">
          {tr("Review rows remain isolated and are not automatically adopted as normal updates. Other operations may proceed only when the plan permits sync.")}{" "}</p>
      )}
      {!plan.apply_allowed && !plan.conflicts?.length && (
        <p className="source-error" role="alert">
          {tr("This plan cannot be applied. Resolve the reported conditions and rebuild the plan.")}{" "}</p>
      )}
      {!!plan.conflicts?.length && <section aria-label={tr('Inventory conflicts')}>
        <h4>{tr('Plan blocked: conflicts detected')}</h4>
        <p>{tr('Compare the listed objects in the source. Correct ambiguous identities or network assignments, then build a new plan. No objects are excluded automatically.')}</p>
        {plan.conflicts.map((conflict,index)=>{
          const identities=new Set(conflict.participants.map(p=>[p.host_id,p.provider_object_id||p.external_id,p.interface_id||p.interface].join(':')));
          const masks=conflict.kind==='IP_ASSIGNMENT'&&identities.size===1&&new Set(conflict.participants.map(p=>p.address)).size>1;
          return <article key={index} className="conflict-summary"><h4>{conflict.kind==='VM_IDENTITY'?`${conflict.participants.length} VM`:conflict.value}: {masks?t('Different masks for one IP','Разные маски одного IP'):conflict.kind==='VM_IDENTITY'?tr('Shared VM identifier'):conflict.kind==='MAC_ASSIGNMENT'?t('Ambiguous MAC assignment','Неоднозначное назначение MAC'):t('Ambiguous IP mapping','Неоднозначное сопоставление IP')}</h4>
          {conflict.kind==='VM_IDENTITY'&&<p>{t('A unique BIOS UUID must be verified across the complete source inventory. An existing shared identity cannot be reassigned automatically. Compare provider identifiers and existing ownership; names are not identity proof.', 'Уникальность BIOS UUID должна быть подтверждена по всему инвентарю источника. Уже сохранённый общий идентификатор нельзя перепривязать автоматически. Сверьте идентификаторы провайдера и принадлежность объектов; имя не доказывает идентичность.')}</p>}
          <ul>{Array.from(new Set(conflict.participants.map(p=>[p.name,p.interface,p.address,conflict.kind==='IP_ASSIGNMENT'?(p.vrf_id?`VRF #${p.vrf_id}`:t('global table','глобальная таблица')):null,p.netbox_id?`NetBox ${conflict.kind==='MAC_ASSIGNMENT'?'MAC':'IP'} #${p.netbox_id}`:null].filter(Boolean).join(' · ')))).map(value=><li key={value}>{value}</li>)}</ul>
          <details><summary>{tr('Technical details')}</summary><p>{tr('Source')}: {plan.source_instance}</p><p>{conflict.value}</p><ul>{conflict.participants.map((p,i)=><li key={i}>{p.host_id} · {p.external_id} · {p.provider_object_id} · {p.interface_id}</li>)}</ul></details></article>;
        })}
      </section>}
      {(!plan.conflicts?.length||plan.items.some(item=>item.action!=='BLOCKED'&&!policyRow(item)))&&<>
      <div className="sync-filters">
        <div className="view-options green-filters" role="group" aria-label={tr("Plan view")}>
          {(["Changes", "Attention", "Observation time", "All"] as PlanView[]).map((value) => (
            <Fragment key={value}><button
              key={value}
              aria-pressed={view === value && !action}
              onClick={() => {
                setView(value);
                setAction("");
                setPage(1);
              }}
            >
              {tr(value)}
            </button>
          {value==='Changes'&&(['CREATE','UPDATE'] as const).map(code=><button key={code} aria-pressed={view==='Changes'&&action===code}
            onClick={()=>{setView('Changes');setAction(code);setPage(1)}}>
            {tr(actionLabels[code])} <small>{changes[code]}</small>
          </button>)}
          </Fragment>))}
        </div>
        <label>
          <span className="sr-only">{tr("Action")}</span><select
            value={action}
            onChange={(e) => {
              setAction(e.target.value);
              if(e.target.value) setView('All');
              setPage(1);
            }}
          >
            <option value="">{tr("All actions")}{" "}</option>
            {Object.entries(actionLabels).map(([value, label]) => (
              <option key={value} value={value}>
                {tr(label)}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span className="sr-only">{tr("Object kind")}</span><select
            value={kind}
            onChange={(e) => {
              setKind(e.target.value);
              setPage(1);
            }}
          >
            <option value="">{tr("All kinds")}{" "}</option>
            {[
              ...new Set(
                plan.items
                  .filter((item) => !policyRow(item))
                  .map((item) => item.object_kind),
              ),
            ].map((value) => (
              <option key={value} value={value}>
                {tr(kindLabel(value))}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span className="sr-only">{tr("Search plan")}</span><input placeholder={t('Object, field or value','Объект, поле или значение')}
            type="search"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
          />
        </label>
        <div className="registry-actions"><small className="sr-only">{rows.length} {tr("rows in this view")}</small><Pagination page={current} total={rows.length} size={size} change={(key,value)=>{if(key==='page')setPage(Number(value));else{setSize(Number(value));setPage(1);}}}/></div>
      </div>
      {!rows.length && (
        <p>{tr("No rows in this view. Review the summary or choose All.")}{" "}</p>
      )}
      <div className="plan-rows diff-rows" key={JSON.stringify([current,view,kind,action,search,size])} tabIndex={0}>
        {!!rows.length&&<div className="grid-heading"><span>{tr("Action")}</span><span>{t("Object","Объект")}</span><span>{t("Field","Поле")}</span><span>{tr("NetBox before")}</span><span>{tr("Proposed")}</span></div>}
        {[...groups].map(([parent,items])=><Fragment key={parent}>{(items.length>1||planParent(items[0],plan.items))&&<h4>{parent}</h4>}{items.map((item) => (
          <PlanRow key={plan.items.indexOf(item)} item={readablePlanItem(item, plan.items)} raw={item} />
        ))}</Fragment>)}
      </div>

      </>}
      <div className="review-footer">
        <p>{t("Filters affect only this view. Sync submits the entire reviewed plan.","Фильтры меняют только просмотр. Подтверждается весь план.")}</p>
        {footer}
      </div>
      <details className="sync-technical">
        <summary>{tr("Plan technical details")}{" "}</summary>
        <p>{tr("Plan received")}{" "}<Timestamp value={received} />{tr(". The plan is checked again before sync.")}</p>
        <p>{tr("Create and Update count operations, not unique objects. Other counts describe plan rows. Filters change this view only; sync submits the entire reviewed plan.")}</p>
        <dl className="source-facts">
          {Object.entries({
            Digest: plan.digest,
            "Schema version": plan.schema_version,
            "Planner version": plan.planner_version,
            "Source identity": plan.source_instance,
            "Source fingerprint": plan.source_fingerprint,
            "Target fingerprint": plan.target_fingerprint,
            "Provider fingerprint": plan.provider_fingerprint,
            "NetBox fingerprint": plan.netbox_fingerprint,
          }).map(([key, value]) => (
            <div key={key}>
              <dt>{key}</dt>
              <dd>
                <code>{String(value)}</code>
              </dd>
            </div>
          ))}
        </dl>
      </details>
    </section>
  );
}
function PlanRow({ item,raw }: { item: SyncPlanItem;raw:SyncPlanItem }) {
  const [language]=useLanguage();
  const recreated=item.reason_code==='VM_RECREATED_NAME';
  const replacing=item.reason_code==='VM_GENERATION_REPLACE';
  const replacement=raw.before.find(([key])=>key==='replacement_evidence')?.[1] as {old_identity?:{external_id?:string};children?:unknown[]}|undefined;
  const cardUrl=raw.before.find(([key])=>key==='replacement_card_url')?.[1];
  const evidence=raw.before.find(([key])=>key==='matching_candidates')?.[1];
  const candidates=Array.isArray(evidence)?evidence.filter((c):c is {id:number;name:string;url:string;external_ids:string[]}=>
    c && Number.isInteger(c.id) && c.id>0 && typeof c.name==='string' && typeof c.url==='string' && Array.isArray(c.external_ids) && c.external_ids.every((v:unknown)=>typeof v==='string')):[];
  const refreshOnly=observationRefreshOnly(raw);
  const reason=refreshOnly?tr('Only hardware observation time differs; hardware content is unchanged.'):replacing?(language==='ru'?'VM пересоздана. Обновим существующую карточку, сохранив её ID.':'VM recreated. Update its existing card and retain its ID.'):
    recreated?(language==='ru'?'Имя занято сохранённой VM. Только эта машина пропущена; остальные могут синхронизироваться.':'Name belongs to a retained VM. Only this VM is skipped; other objects can synchronize.'):planReason(item);
  const fields = managedFields(item);
  const preview=fields.find(field=>field.before.provided!==field.after.provided||fieldText(field.before)!==fieldText(field.after))??fields[0];
  return (
    <details className={"plan-row plan-" + item.action.toLowerCase()}>
      <summary>
        <Badge value={refreshOnly ? {label:"Observation time update",tone:"neutral",icon:"◷"} : actionStatus(item.action)} />
        <span className="plan-object">
          <strong>{item.name}</strong>
          <span className="muted">{tr(kindLabel(item.object_kind))}</span>
        </span>
        {preview&&!refreshOnly?<><span>{language==='ru'?({memory:'Память',vcpus:'vCPU',name:'Имя',size:'Размер',status:'Состояние',description:'Описание'} as Record<string,string>)[preview.field]??preview.field:preview.field}{fields.length>1&&' +'+(fields.length-1)}</span>
        <span className="before"><i>{tr("NetBox before")} </i>{preview.before.provided?fieldText(preview.before):'—'}</span>
        <span className="after"><i>{tr("Proposed")} </i>{preview.after.provided?fieldText(preview.after):'—'}</span></>:<span className="plan-reason">{reason}</span>}
      </summary>
      <div className="plan-row-body">
        {!!fields.length&&!refreshOnly&&<p className="plan-reason">{reason}</p>}
        {replacing && <section aria-label={language==='ru'?'Замена пересозданной VM':'Recreated VM replacement'}>
          <p>{language==='ru'?'Карточка NetBox':'NetBox card'}: {typeof cardUrl==='string' && /^https?:\/\//i.test(cardUrl)?<a href={cardUrl} target="_blank" rel="noopener noreferrer">{item.name} (#{item.matched_object_id})</a>:<span>#{item.matched_object_id}</span>}</p>
          <p>{language==='ru'?'Прежний UUID':'Previous UUID'}: <code>{replacement?.old_identity?.external_id}</code><br/>{language==='ru'?'Новый UUID':'New UUID'}: <code>{item.external_id}</code></p>
          <p>{language==='ru'?'Прежняя VM отсутствует в текущем сборе. Карточка создана Sync. Её старые интерфейсы и диски без внешних связей будут заменены компонентами новой VM. IP и внешние привязки не переносятся.':'The previous VM is absent from current discovery. Sync created this card. Its old unconnected interfaces and disks will be replaced with the new VM components. IPs and external bindings are not transferred.'}</p>
        </section>}
        {candidates.length>0 && <section aria-label={language==='ru'?'Совпадения в NetBox':'NetBox candidates'}>
          <h4>{language==='ru'?'Связанные с конфликтом объекты NetBox':'Conflicting NetBox objects'}</h4>
          <p>{language==='ru'?'UUID обнаруженной машины':'Discovered VM identity'}: <code>{item.external_id}</code></p>
          <ul>{candidates.map(c=><li key={c.id}>{/^https?:\/\//i.test(c.url)?<a href={c.url} target="_blank" rel="noopener noreferrer">{c.name} (#{c.id})</a>:<span>{c.name} (#{c.id})</span>}
            <div>UUID: {c.external_ids.map(id=><code key={id}>{id} </code>)}</div></li>)}</ul>
          <p>{language==='ru'?(recreated?'Прежняя VM отсутствует в текущем сборе этого источника. Её карточка и привязки сохранены. Дайте новой VM уникальное имя на гипервизоре и перестройте план.':'Проверьте указанные карточки и идентификаторы. Если это разные машины, задайте новой VM уникальное имя и перестройте план. Не переносите привязки по совпадению имени.'):(recreated?'The previous VM is absent from this source inventory. Its record and bindings are retained. Give the new VM a unique name in the hypervisor and rebuild the plan.':'Review these records and identities. If these are different VMs, give the new VM a unique name and rebuild. Do not transfer bindings based on a name match.')}</p>
        </section>}
        {item.action === "CREATE" && (
          <p>
            {tr("Will create managed object. Proposed managed values are shown only when provided.")}{" "}</p>
        )}
        {item.action === "UPDATE" && (
          <p>{tr("Changes to managed fields are shown below.")}{" "}</p>
        )}
        {item.action === "REVIEW_REQUIRED" && (
          <p className="sync-attention">
            {tr("Needs operator review. No automatic adoption.")}{" "}{reason}
          </p>
        )}
        {item.action === "BLOCKED" && (
          <p className="source-error">{tr("Blocked:")}{" "}{planReason(item)}</p>
        )}
        {fields.length ? (
          <div
            className="managed-diff"
            role="table"
            aria-label={tr("Managed fields for") + " " + item.name}
          >
            <div className="diff-head" role="row">
              <span role="columnheader">{tr("Field")}{" "}</span>
              <span role="columnheader">{tr("NetBox before")}{" "}</span>
              <span role="columnheader">{tr("Proposed")}{" "}</span>
            </div>
            {fields.map((field) => (
              <div role="row" className="diff-row" key={field.field}>
                <strong role="rowheader">{field.field}</strong>
                <div role="cell">
                  <span className="diff-mobile-label">{tr("NetBox before")}{" "}</span>
                  <pre>{field.before.provided?fieldText(field.before):tr("Not provided")}</pre>
                </div>
                <div role="cell">
                  <span className="diff-mobile-label">{tr("Proposed")}{" "}</span>
                  <pre>{field.after.provided?fieldText(field.after):tr("Not provided")}</pre>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <p>{tr("No managed before/proposed values were provided for this row.")}{" "}</p>
        )}
        <p className="muted">
          {tr("Two-way evidence only. Proposed values are not a separate discovered snapshot.")}{" "}</p>
        <details>
          <summary>{tr("Row technical details")}{" "}</summary><details><summary>{tr("Raw operation")}</summary><pre>{JSON.stringify(raw,null,2)}</pre></details>
          <dl className="source-facts">
            <div>
              <dt>{tr("External ID")}{" "}</dt>
              <dd>
                <code>{item.external_id}</code>
              </dd>
            </div>
            <div>
              <dt>{tr("Kind / endpoint")}{" "}</dt>
              <dd>
                <code>{item.object_kind}</code>
              </dd>
            </div>
            <div>
              <dt>{tr("Reason code")}{" "}</dt>
              <dd>
                <code>{item.reason_code}</code>
              </dd>
            </div>
            <div>
              <dt>{tr("NetBox match ID")}{" "}</dt>
              <dd>{item.matched_object_id ?? tr("Not provided")}</dd>
            </div>
          </dl>
        </details>
      </div>
    </details>
  );
}

function observationLines(item:SyncPlanItem,globalLabel:string):string[] {
  const value=item.after.find(([key])=>key==='participants')?.[1];
  if(!Array.isArray(value))return [];
  return value.filter(p=>p && typeof p==='object').map(p=>{
    const row=p as Record<string,unknown>;
    return [row.name,row.interface,row.address,typeof row.vrf_id==='number'?`VRF #${row.vrf_id}`:globalLabel,typeof row.netbox_id==='number'?`NetBox IP #${row.netbox_id}`:null].filter(v=>typeof v==='string').join(' · ');
  });
}
