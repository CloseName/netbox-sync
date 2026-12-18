import assert from 'node:assert/strict';
import test from 'node:test';
import Module from 'node:module';
import { fileURLToPath } from 'node:url';
import React from 'react';
import { buildSync } from 'esbuild';

// Use the existing Vite/esbuild toolchain and inspect React elements, not a new DOM framework.
const filename = fileURLToPath(import.meta.url);
const compiled = buildSync({
  entryPoints: [fileURLToPath(new URL('../src/pages/AddSourcePage.tsx', import.meta.url))],
  bundle: true, platform: 'node', format: 'cjs', write: false, external: ['react', 'react/jsx-runtime','react-router-dom'],
}).outputFiles[0].text;
const componentModule = new Module(filename);
componentModule.filename = filename;
componentModule.paths = Module._nodeModulePaths(fileURLToPath(new URL('..', import.meta.url)));
let search = new URLSearchParams();
const requireOriginal=componentModule.require.bind(componentModule);
componentModule.require=id=>id==='react-router-dom'?{Link:'a',useNavigate:()=>()=>{},useSearchParams:()=>[search,value=>{search=new URLSearchParams(value)}],useBlocker:()=>({state:'unblocked'})}:requireOriginal(id);
componentModule._compile(compiled, filename);
const { AddSourcePage } = componentModule.exports;

function elements(node) {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!node || typeof node !== 'object') return [];
  return [node, ...elements(node.props?.children)];
}

function setup(context) {
  search=new URLSearchParams();
  context.mock.method(React, "useCallback", callback => callback);
  context.mock.method(React,'useContext',()=>({principal:{permissions:['source.configure','policy.write']}}));
  context.mock.method(React, 'useSyncExternalStore', (_subscribe,snapshot) => snapshot());
  context.mock.method(React, "useRef", value => ({current:value}));
  context.mock.method(React, "useEffect", () => {});
  const state = [];
  let cursor = 0;
  context.mock.method(React, 'useState', (initial) => {
    const index = cursor++;
    if (!(index in state)) state[index] = initial;
    return [state[index], (value) => { state[index] = typeof value === 'function' ? value(state[index]) : value; }];
  });
  context.mock.method(globalThis, 'FormData', function FormData(form) { return form.data; });
  return { state, render() { cursor = 0; return elements(AddSourcePage()); } };
}

function event(values) {
  const data = new Map(Object.entries(values));
  const secret={get value(){return data.get('secret')},set value(value){data.set('secret',value)}};
  return { preventDefault() {}, currentTarget: { data, querySelectorAll:()=>[], elements:{namedItem(name){return name==='secret'?secret:null}}, cleared: false, reset() {
    this.cleared = true;
    for (const key of ['username', 'secret', 'token_id']) this.data.delete(key);
  } } };
}

test('source type changes clear credential form and ESXi has no token field', (context) => {
  const app = setup(context);
  assert.ok(app.render().some((element) => element.props?.name === 'token_id'));
  let cleared = false;
  const tree = app.render();
  tree.find(element => element.type === 'form').props.ref.current = {reset() { cleared = true; }};
  tree.find(element => element.type === 'select').props.onChange({target:{value:'esxi'}});
  assert.equal(cleared, true);
  assert.ok(!app.render().some((element) => element.props?.name === 'token_id'));
});

test('test-review-add clears credentials after success and keeps sync disabled', async (context) => {
  const app = setup(context);
  let calls = 0;
  const source = {
    source_instance: 'new-source', type: 'proxmox', name: 'New', address: 'source.test',
    enabled: true, sync_enabled: false, verify_ssl: true, sync_interval_seconds: 600,
    site_slug: 'test', cluster_name: 'Test', platform_slug: 'pve', device_role_slug: 'host',
    device_type_slug: 'server', cluster_type_slug: 'pve', legacy_identity_owner: false, status: 'sync_disabled',
  };
  context.mock.method(globalThis, 'fetch', async (_path, options) => {
    if(_path.endsWith('review-placement'))return Response.json({valid:true});
    calls++;
    const input = JSON.parse(options.body);
    if (calls === 1) {
      assert.equal(input.secret, 'FAKE_SECRET');
      return Response.json({ status: 'success', onboarding_token: 'opaque-token-0123456789abcdef', suggested_source_instance:'new-source',preview:{provider:'proxmox',name:'New',cluster:null,hosts:[{id:'host-a',name:'Host A',model:null,manufacturer:null,version:null,cpu:null,memory_bytes:0}]} });
    }
    assert.equal(input.confirm_sync_disabled, true);
    assert.ok(!('secret' in input));
    return Response.json(source);
  });
  const connectionEvent = event({ username: 'user@realm', token_id: 'token', secret: 'FAKE_SECRET' });
  await app.render().find((element) => element.type === 'form').props.onSubmit(connectionEvent);
  assert.equal(connectionEvent.currentTarget.data.get('secret'), '');
  assert.equal(connectionEvent.currentTarget.data.get('username'), 'user@realm');
  assert.ok(!JSON.stringify(app.state).includes('FAKE_SECRET'));
  assert.ok(!app.render().some((element) => element.props?.name === 'secret'));
  const placement=app.render().find(element=>element.props?.setDraft);
  const row={id:1,name:'New',slug:'test',fingerprint:'a'.repeat(64),scope_type:'dcim.site',scope_id:1,type:{id:1}};
  placement.props.setDraft({...placement.props.draft,source_instance:'new-source',name:'New',resolution_ready:true,resolution_name:'New',resolution_site:1,references:Object.fromEntries(['site','cluster','platform','device_role','cluster_type'].map(kind=>[kind,row])),host_types:{'host-a':row}});
  const registration = { ...source, interval: '600' };
  await app.render().find((element) => element.type === 'form').props.onSubmit(event(registration));
  assert.equal(calls, 1, 'No registration before confirmation');
  app.render().find(element=>element.type==='button'&&element.props.type==='button'&&element.props.className==='primary').props.onClick({currentTarget:{form:{querySelectorAll:()=>[],elements:[]}}});
  await new Promise(resolve=>setImmediate(resolve));
  await app.render().find((element) => element.type === 'form').props.onSubmit(event(registration));
  assert.equal(calls, 2);
  assert.ok(app.state.some(value=>value?.source_instance==='new-source'&&value?.enabled===true));
  assert.ok(!JSON.stringify(app.state).includes('opaque-token'));
});

test('failed connection test retains fields and cannot reach registration', async (context) => {
  const app = setup(context);
  context.mock.method(globalThis, 'fetch', async () => new Response('RAW_SECRET_ERROR', { status: 422 }));
  const input = event({ username: 'user@realm', token_id: 'token', secret: 'FAKE_SECRET' });
  await app.render().find((element) => element.type === 'form').props.onSubmit(input);
  assert.equal(input.currentTarget.data.get('secret'), 'FAKE_SECRET');
  assert.equal(input.currentTarget.data.get('username'), 'user@realm');
  assert.ok(app.render().some((element) => element.props?.role === 'alert'));
  assert.ok(!app.render().some((element) => element.props?.name === 'confirm'));
  assert.ok(!JSON.stringify(app.state).includes('RAW_SECRET_ERROR'));
});

test('in-flight connection controls locked and changing tested values requires re-test', async (context) => {
  const app = setup(context);
  let finish;
  context.mock.method(globalThis, 'fetch', (path) => path.endsWith('/cancel-onboarding')
    ? Promise.resolve(Response.json({ status: 'cancelled' }))
    : new Promise((resolve) => { finish = resolve; }));
  const input = event({ username: 'user@realm', token_id: 'token', secret: 'FAKE_SECRET' });
  const pending = app.render().find((element) => element.type === 'form').props.onSubmit(input);
  const busyTree = app.render();
  const fieldset = busyTree.find((element) => element.type === 'fieldset');
  assert.equal(fieldset.props.disabled, true);
  const provider = busyTree.find(element => element.type === 'select' && element.props.value === 'proxmox');
  assert.equal(provider.props.disabled, true);
  assert.ok(elements(fieldset).some((element) => element.props?.name === 'secret'));
  assert.ok(elements(fieldset).some((element) => element.type === 'input' && element.props.type === 'checkbox'));
  finish(Response.json({ status: 'success', onboarding_token: 'opaque-token-0123456789abcdef', suggested_source_instance:'new-source',preview:{provider:'proxmox',name:'New',cluster:null,hosts:[{id:'host-a',name:'Host A',model:null,manufacturer:null,version:null,cpu:null,memory_bytes:0}]} }));
  await pending;
  assert.ok(JSON.stringify(app.state).includes('opaque-token'));
  await app.render().find((element) => element.type === 'button' && element.props.type === 'button').props.onClick();
  assert.ok(JSON.stringify(app.state).includes('opaque-token'), 'Back alone retains the checked connection');
  app.render().find(element=>element.type==='form').props.onChangeCapture();
  assert.ok(!JSON.stringify(app.state).includes('opaque-token'));
  assert.ok(app.render().some((element) => element.props?.name === 'secret'));
  assert.ok(!app.render().some((element) => element.props?.name === 'confirm'));
});
