import { localize as t } from './localize';
const names: Record<string, string> = {
  projects: 'Account and projects',
  dedicated: 'Dedicated resources',
  compute: 'Cloud servers',
  network: 'Cloud networks',
  'cloud-allocation': 'Cloud IPs and subnets',
  volumes: 'Volumes and snapshots',
  images: 'Images',
  dns: 'DNS hosting',
  'catalog-dns': 'Project DNS',
  s3: 'S3 / Swift',
  'load-balancer': 'Load balancers',
  'global-router': 'Global router',
  'managed-kubernetes': 'Managed Kubernetes',
  'managed-databases': 'Managed databases',
  'container-registry': 'Container Registry',
  'vmware-cloud-director': 'VMware Cloud',
  cdn: 'CDN',
  'cloud-1c': '1C cloud',
  mail: 'Mail',
  'mobile-farm': 'Mobile farm',
};
const states: Record<string, [string, string]> = {
  collected: ['Collected', 'Данные получены'],
  empty: ['No resources', 'Нет ресурсов'],
  partial: ['Partial', 'Получены частично'],
  access_denied: ['Access denied', 'Нет доступа'],
  authentication_failed: ['Authentication failed', 'Ошибка входа'],
  unavailable: ['API unavailable', 'API недоступен'],
  unsupported: ['Unsupported', 'Не поддерживается'],
  excluded: ['Excluded by profile', 'Исключено профилем'],
  not_checked: ['Not checked', 'Не проверено'],
  not_in_catalog: ['Outside catalog', 'Нет в каталоге'],
  blocked_endpoint: ['Endpoint blocked', 'Адрес запрещён'],
  error: ['Collection failed', 'Ошибка сбора'],
  no_project_scope: ['Project inaccessible', 'Проект недоступен'],
};
const labels: Record<string, string> = {
  projects: 'Проекты',
  resources: 'Ресурсы',
  locations: 'Размещение',
  networks: 'Сети',
  ports: 'Порты',
  public_ips: 'Публичные IP',
  private_ips: 'Частные IP',
  public_subnets: 'Публичные подсети',
  private_subnets: 'Частные подсети',
  servers: 'Серверы',
  flavors: 'Конфигурации',
  subnets: 'Подсети',
  floatingips: 'Плавающие IP',
  routers: 'Маршрутизаторы',
  'security-groups': 'Группы безопасности',
  volumes: 'Диски',
  snapshots: 'Снимки',
  images: 'Образы',
  zones: 'Зоны',
  rrsets: 'Записи DNS',
  buckets: 'Контейнеры',
  container_options: 'Параметры',
  container_domains: 'Домены',
  loadbalancers: 'Балансировщики',
};
export function collectionName(key: string) {
  const name = key.replace(/[_-]/g, ' ');
  return t(name, labels[key] ?? name);
}
export function coverage<T extends { product: string; title: string; state_label: string; state?: string }>(p: T) {
  const pair = states[p.state ?? ''];
  return {
    ...p,
    title: t(names[p.product] ?? p.product, p.title),
    state_label: pair ? t(...pair) : t('Unknown', p.state_label || 'Неизвестно'),
  };
}
