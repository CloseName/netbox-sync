import {useLanguage} from '../ui/language';
import {Pagination} from '../ui/primitives';
import {planReason} from '../ui/plan';
import {tr} from "../ui/i18n";
import {componentIndex} from '../ui/inventory';
import { useMemo, useState } from "react";
import type { DiscoveryResult } from "../api/discovery";
import { MoscowTime } from '../ui/Workspace';
import { Badge } from "../ui/primitives";
import { kindLabel } from "../ui/plan";
const labels: Record<string, string> = {
  MANAGED: "Managed",
  NO_CHANGE: "Unchanged",
  WOULD_CREATE: "No existing match",
  REVIEW_REQUIRED: "Needs review",
  CONFLICT: "Conflict",
  IGNORED: "Ignored",
  UNSUPPORTED: "Unsupported",
};
export function DiscoveryReview({
  result,
  received,
  previous,
}: {
  result: DiscoveryResult;
  received: string;
  previous: boolean;
}) {
  const [classification, setClassification] = useState(""),
    [kind, setKind] = useState(""), [search,setSearch]=useState("");
  const [page,setPage]=useState(1),[size,setSize]=useState(50);
  const [language]=useLanguage(),ru=language==='ru';
  const index=useMemo(()=>componentIndex(result.items),[result.items]);
  const categories={disks:tr('Disks'),interfaces:tr('Interfaces'),ips:ru?'IP-адреса':'IP addresses'};
  const component=kind==='disks'||kind==='interfaces'||kind==='ips'?kind:null;
  const query=search.trim().toLocaleLowerCase();
  const matches=(value:string)=>value.toLocaleLowerCase().includes(query);
  const related=component ? index[component].filter(({owner,name,detail,addresses})=>
    (!classification || owner.classification===classification) &&
    (!query || matches(owner.name) || matches(name) || matches(detail) || addresses?.some(matches))) : [];
  const rows = component ? related.map(row=>row.owner) : result.items.filter(item=>
    (!classification || item.classification===classification) && (!kind || item.object_kind===kind) &&
    (!query || matches(item.name) || item.properties?.disks?.some(d=>matches(d.name)) || item.properties?.addresses?.some(matches) ||
      item.properties?.interfaces?.some(n=>matches(n.name)||matches(n.mac_address??"")||n.addresses.some(matches))));
  const population=component?index[component].map(r=>r.owner):result.items.filter(item=>!kind||item.object_kind===kind);
  const current=Math.max(1,Math.min(page,Math.ceil(rows.length/size)));
  const kinds=[...new Set(result.items.map(item=>item.object_kind))];
  return (
    <div className="inventory-content">
      <p role="status">
        {tr("Discovery received")}{" "}<MoscowTime value={received} />
        {previous ? tr(" · Previous evidence while discovery runs") : ""}
      </p>
      <div className="green-filters" aria-label={tr("Discovery object kind")}>
        {['',...kinds].map(value=><button key={value} aria-pressed={kind===value} onClick={()=>{setKind(value);setPage(1)}}>
          {value?ru&&['qemu','vm'].includes(value)?'ВМ':value==='lxc'?'LXC':tr(kindLabel(value)):tr('All')} <small>{value?result.items.filter(item=>item.object_kind===value).length:result.items.length}</small>
        </button>)}
        {Object.entries(categories).map(([key,title])=>{
          const count=index[key as keyof typeof index].length;
          return count>0 && <button key={key} aria-pressed={kind===key} onClick={()=>{setKind(key);setPage(1)}}>
            {title} <small>{count}</small>
          </button>;
        })}
      </div>
      <div className="sync-filters"><label><span className="sr-only">{tr("Search by name or IP")}</span><input placeholder={component?(ru?'Объект или ВМ':'Object or VM'):tr("Search by name or IP")} type="search" value={search} onChange={e=>{setSearch(e.target.value);setPage(1);}}/></label>
        <label>
          <span className="sr-only">{tr("Classification")}</span><select
            value={classification}
            onChange={(e) => {setClassification(e.target.value);setPage(1)}}
          >
            <option value="">{tr("All classifications")}{" "}</option>
            {Object.entries(labels).map(([value, label]) => (
              <option value={value} key={value}>
                {tr(label)} ({population.filter(item=>item.classification===value).length})
              </option>
            ))}
          </select>
        </label>
        <Pagination page={current} total={rows.length} size={size} change={(key,value)=>{if(key==='page')setPage(Number(value));else{setSize(Number(value));setPage(1);}}}/>
      </div>
      {!rows.length && <p>{tr("No discovered rows in this view.")}{" "}</p>}
      {component ? <div className="plan-rows component-rows" tabIndex={0} key={component+current+query+classification}>
        <div className="grid-heading"><span>{categories[component]}</span><span>{ru?'ВМ / хост':'VM / host'}</span><span>{component==='ips'?tr('Interfaces'):tr('Details')}</span><span>{ru?'Состояние ВМ / хоста':'VM / host status'}</span></div>
        {related.slice((current-1)*size,current*size).map(({owner,name,detail,addresses},i)=>
          <details className="plan-row" key={i}>
            <summary><strong>{name}</strong><span>{owner.name}</span><span>{detail||'—'}</span><span>{tr(labels[owner.classification])}</span></summary>
            <div className="plan-row-body">
              <strong>{owner.name}</strong> · <code>{owner.external_id}</code>
              {!!addresses?.length && <ul>{addresses.map((ip,j)=><li key={j}>{ip}</li>)}</ul>}
              <p>{planReason(owner)}</p>
            </div>
          </details>)}
      </div> : <div className="plan-rows inventory-rows" tabIndex={0} key={kind+current+query+classification}>
        {!!rows.length&&<div className="grid-heading"><span>{ru?'Объект':'Object'}</span><span>IP</span><span>vCPU</span><span>{ru?'Память':'Memory'}</span><span>{tr('Disks')}</span><span>NetBox</span></div>}
        {rows.slice((current-1)*size,current*size).map((item, i) => (
          <details className="plan-row" key={current+":"+kind+":"+item.name+":"+i}>
            <summary>
              <span className="plan-object">
                <strong>{item.name}</strong>
                <span>{tr(kindLabel(item.object_kind))}</span>
              </span>
              <span>{item.properties?.addresses?.[0]??'—'} {(item.properties?.addresses?.length??0)>1?'+'+(item.properties!.addresses!.length-1):''}</span>
              <span><i>vCPU </i>{item.properties?.vcpus??'—'}</span>
              <span><i>{ru?'Память':'Memory'} </i>{item.properties?.memory_bytes!=null?+(item.properties.memory_bytes/1024**3).toFixed(2)+' GiB':'—'}</span>
              <span><i>{tr('Disks')} </i>{item.properties?.disks?.length??'—'}</span>
              <Badge
                value={{
                  label: labels[item.classification],
                  tone:
                    item.classification === "CONFLICT"
                      ? "danger"
                      : item.classification === "REVIEW_REQUIRED"
                        ? "warning"
                        : "neutral",
                  icon: ["CONFLICT", "REVIEW_REQUIRED"].includes(
                    item.classification,
                  )
                    ? "!"
                    : "−",
                }}
              />

            </summary>
            <div className="plan-row-body">
              <p>{planReason(item)}</p>
              {!!item.properties?.addresses?.length&&<section><h4>IP</h4><ul>{item.properties.addresses.map((ip,i)=><li key={i}>{ip}</li>)}</ul></section>}
              <dl className="source-facts">{Object.entries(item.properties??{}).filter(([key,value])=>!['addresses','interfaces','disks'].includes(key)&&value!==null&&value!==undefined&&value!=='').map(([key,value])=><div key={key}><dt>{tr(({vcpus:'vCPU',memory_bytes:'Memory',cpu:'CPU',status:'Status',architecture:'Architecture',os_type:'Operating system',manufacturer:'Manufacturer',model:'Model',hypervisor_version:'Hypervisor version'} as Record<string,string>)[key]??key)}</dt><dd>{key==='memory_bytes'?`${(Number(value)/1024**3).toFixed(2)} GiB`:String(value)}</dd></div>)}</dl>
              {!!item.properties?.disks?.length&&<section><h4>{tr('Disks')}</h4><ul>{item.properties.disks.map((disk,i)=><li key={i}>{disk.name} · {(disk.size_bytes/1024**3).toFixed(2)} GiB</li>)}</ul></section>}
              {!!item.properties?.interfaces?.length&&<section><h4>{tr('Interfaces')}</h4><ul>{item.properties.interfaces.map((nic,i)=><li key={i}>{[nic.name,nic.mac_address,nic.bridge,nic.vlan_id!=null?`VLAN ${nic.vlan_id}`:null].filter(Boolean).join(' · ')}{!!nic.addresses.length&&<ul>{nic.addresses.map((ip,j)=><li key={j}>{ip}</li>)}</ul>}</li>)}</ul></section>}
              <p>{tr("NetBox match:")}{" "}{item.matched_object_name ?? tr("Not provided")}</p>
              {["CONFLICT", "REVIEW_REQUIRED"].includes(
                item.classification,
              ) && (
                <p className="sync-attention">
                  {tr("Attention:")}{" "}{planReason(item)}{tr(". No automatic adoption.")}{" "}</p>
              )}
              <details>
                <summary>{tr("Discovery technical details")}{" "}</summary>
                <dl className="source-facts">
                  <div>
                    <dt>{tr("External ID")}{" "}</dt>
                    <dd>
                      <code>{item.external_id}</code>
                    </dd>
                  </div>
                  <div>
                    <dt>{tr("Reason code")}{" "}</dt>
                    <dd>
                      <code>{item.reason_code}</code>
                    </dd>
                  </div>
                  <div>
                    <dt>{tr("Match ID")}{" "}</dt>
                    <dd>{item.matched_object_id ?? tr("Not provided")}</dd>
                  </div>
                  <div>
                    <dt>{tr("Future action classification")}{" "}</dt>
                    <dd>{item.future_action}</dd>
                  </div>
                </dl>
              </details>
            </div>
          </details>
        ))}
      </div>}

      <p className="muted">
        {tr("Build plan performs a fresh read. It does not reuse this discovery snapshot.")}{" "}</p>
    </div>
  );
}
