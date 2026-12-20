import type {Source} from '../api/sources';
import type {ProviderRow} from './Providers';
export type BulkRow={id:string;name:string;kind:Source['type']|ProviderRow['kind'];host?:Source;subtitle:string};
export function bulkRows(sources:Source[],providers:ProviderRow[],platform:string,search:string,action:string):BulkRow[]{
 const needle=search.trim().toLowerCase();
 const rows:BulkRow[]=sources.map(host=>({id:'host-'+host.source_instance,name:host.name,kind:host.type,host,subtitle:host.address}));
 if(action!=='remove')rows.push(...providers);
 return rows.filter(r=>(!platform||platform===r.kind)&&[r.name,r.subtitle].join(' ').toLowerCase().includes(needle));
}
