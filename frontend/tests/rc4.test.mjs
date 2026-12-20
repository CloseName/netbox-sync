import test from 'node:test';
import assert from 'node:assert/strict';
import {bulkRows} from '../src/ui/bulk.ts';
test('independent source picker supports all platforms, scopes removal and ignores table paging',()=>{
 const hosts=Array.from({length:101},(_,i)=>({source_instance:'h'+i,type:i?'esxi':'proxmox',name:'test'+i}));
 const providers=[{kind:'selectel',id:'account-3',name:'cloud'},{kind:'pfsense',id:'vm-7',name:'fw'}];
 assert.equal(bulkRows(hosts,providers,'','','schedule').length,103);
 assert.equal(bulkRows(hosts,providers,'','','remove').length,101);
 assert.equal(bulkRows(hosts,providers,'pfsense','fw','disable').length,1);
 assert.equal(bulkRows(hosts,providers,'selectel','','remove').length,0);
});
