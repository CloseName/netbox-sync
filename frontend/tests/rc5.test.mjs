import test from 'node:test';
import assert from 'node:assert/strict';
import { pfState, cloudIssue } from '../src/ui/providerState.ts';
import { attention } from '../src/ui/operations.ts';
test('RC5 groups only current issues, independent of automatic collection', () => {
  const state = (status, extra = {}) => pfState({ status, ...extra }, (en) => en);
  assert.equal(state('NOT_CONNECTED').level, 'neutral');
  assert.equal(state('CONNECTED', { error: 'OLD' }).level, 'success');
  assert.equal(state('ATTENTION', { sync_enabled: false, error: 'TLS_FAILED' }).level, 'danger');
  assert.equal(state('RUNNING').level, 'info');
  assert.equal(state('ATTENTION', { error: 'OUTCOME_UNKNOWN' }).level, 'warning');
  assert.equal(cloudIssue({ status: 'attention', enabled: false }), false);
  assert.equal(cloudIssue({ status: 'completed', error: 'OLD' }), false);
  assert.equal(attention({ enabled: false, status: 'UNHEALTHY' }), null);
});
import { componentIndex } from '../src/ui/inventory.ts';
test('1200 guests keep disk, MAC, IP and owner even with duplicate guest addresses', () => {
  const rows = Array.from({ length: 1200 }, (_, i) => ({
    name: 'guest-' + i,
    properties: {
      disks: [{ name: 'disk-' + i, size_bytes: 1073741824 }],
      addresses: ['192.0.2.1'],
      interfaces: [{ name: 'eth0', mac_address: '00:11:22:33:44:55', addresses: ['192.0.2.1'] }],
    },
  }));
  const { disks, interfaces, ips } = componentIndex(rows);
  for (const result of [disks, interfaces, ips]) {
    assert.equal(result.length, 1200);
    assert.equal(result.at(-1).owner, rows.at(-1));
  }
  assert.equal(disks.at(-1).name, 'disk-1199');
  assert.match(interfaces.at(-1).detail, /00:11/);
  assert.equal(ips.at(-1).name, '192.0.2.1');
});
import { cloudState } from '../src/ui/providerState.ts';
test('confirmed Selectel import can have partial coverage without becoming a failed import', () => {
  for (const [state, level] of [
    ['collected', 'success'],
    ['empty', 'success'],
    ['partial', 'warning'],
    ['access_denied', 'warning'],
  ]) {
    const account = { status: 'completed', summary: { products: [{ state }] } };
    assert.equal(cloudState(account, (en) => en).level, level);
    assert.equal(cloudState({ ...account, enabled: false }, (en) => en).level, 'neutral');
  }
});
