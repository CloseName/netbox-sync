import test from 'node:test';
import assert from 'node:assert/strict';
import {componentIndex} from '../src/ui/inventory.ts';
import {filterPlan} from '../src/ui/plan.ts';

test('component indexes preserve owner and duplicate assignments without double-counting guest summaries',()=>{
  const owners=Array.from({length:1000},(_,i)=>({name:'guest-'+i,properties:{
    disks:[{name:'root',size_bytes:1024**3}],
    addresses:['192.0.2.1','192.0.2.2'],
    interfaces:[{name:'eth0',addresses:['192.0.2.1']},{name:'eth1',addresses:['192.0.2.1']}],
  }}));
  const {ips,disks,interfaces:nics}=componentIndex([...owners,{name:'no-data'}]);
  assert.equal(ips.length,3000);
  assert.equal(nics.length,2000);
  assert.equal(disks.length,1000);
  assert.equal(disks.at(-1).owner,owners[999]);
  assert.deepEqual(ips.slice(0,3).map(i=>i.detail),['eth0','eth1','']);
});

test('plan search matches displayed fields and values without changing plan data',()=>{
  const row=Object.freeze({name:'guest',external_id:'vm1',action:'UPDATE',object_kind:'virtualization.virtual_machines',
    reason:'Changed',before:[['memory',4096]],after:[['memory',8192],['matching_candidates','internal-only']]});
  const plan=Object.freeze([row]);
  for (const q of ['MEMORY','4096','8192']) assert.deepEqual(filterPlan(plan,'Changes','','',q),[row]);
  assert.deepEqual(filterPlan(plan,'Changes','','','internal-only'),[]);
  assert.deepEqual(filterPlan(plan,'Changes','CREATE','','8192'),[]);
});
