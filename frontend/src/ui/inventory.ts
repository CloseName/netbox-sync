import type { DiscoveryItem } from '../api/discovery.ts';

export interface ComponentRow {
  owner: DiscoveryItem;
  name: string;
  detail: string;
  addresses?: string[];
}

// Discovery can list IPs both on a guest and on its adapters. Keep duplicate
// assignments on different adapters visible, but skip a redundant guest summary.
export function componentIndex(items: DiscoveryItem[]) {
  const disks: ComponentRow[] = [], interfaces: ComponentRow[] = [], ips: ComponentRow[] = [];
  for (const owner of items) {
    const properties = owner.properties;
    if (!properties) continue;
    for (const disk of properties.disks ?? []) {
      disks.push({owner, name: disk.name, detail: +(disk.size_bytes / 1024 ** 3).toFixed(2) + ' GiB'});
    }
    const assigned = new Set<string>();
    for (const nic of properties.interfaces ?? []) {
      const detail = [nic.mac_address, nic.bridge, nic.vlan_id != null ? 'VLAN '+nic.vlan_id : null].filter(Boolean).join(' · ');
      interfaces.push({owner, name: nic.name, detail, addresses: nic.addresses});
      for (const name of nic.addresses) {
        assigned.add(name);
        ips.push({owner, name, detail: nic.name});
      }
    }
    for (const name of properties.addresses ?? []) {
      if (!assigned.has(name)) ips.push({owner, name, detail: ''});
    }
  }
  return {disks, interfaces, ips};
}
