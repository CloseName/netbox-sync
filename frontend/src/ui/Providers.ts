import { useCloud } from './Workspace';
import { usePermission } from '../AuthGate';
import { pfState, cloudState, needsReview } from './providerState';
import { interval } from './format';
import { usePf } from './Workspace';
import { useLanguage } from './language';

export type ProviderRow = {
  kind: 'pfsense' | 'selectel';
  id: string;
  name: string;
  subtitle: string;
  to: string;
  level: string;
  reason?: string;
  search?: string;
  unknown?: boolean;
  state: string;
  schedule: string;
  error: boolean;
  last?: string;
  next?: string;
};
export function useProviders() {
  const admin = usePermission('bootstrap.manage');
  const [lang] = useLanguage(),
    t = (en: string, ru: string) => (lang === 'ru' ? ru : en);
  const pf = usePf();
  const cloud = useCloud();
  const rows: ProviderRow[] = [];
  for (const a of admin ? (cloud.data?.items ?? []) : []) {
    if (a.deleted) continue;
    const schedule = a.schedule;
    const cadence =
      !schedule || schedule.kind === 'off' || a.enabled === false
        ? t('Off', 'Выкл.')
        : [
            schedule.kind === 'days'
              ? t('Every ', 'Каждые ') + schedule.days + t(' d', ' дн.')
              : schedule.kind === 'monthly'
                ? t('Monthly, ', 'Ежемесячно, ') + schedule.day
                : t('Dates', 'Даты') + ' (' + (schedule.dates?.length ?? 0) + ')',
            schedule.time,
            schedule.timezone === 'Europe/Moscow' ? t('MSK', 'МСК') : schedule.timezone,
          ]
            .filter(Boolean)
            .join(' · ');
    const status = cloudState(a, t);
    rows.push({
      kind: 'selectel',
      id: 'account-' + a.account,
      to: '/sources/selectel#account-' + a.account,
      name: a.name,
      subtitle: a.name === a.account ? '' : '№ ' + a.account,
      ...status,
      error: needsReview(status.level),
      schedule: cadence,
      last: a.finished_at ? new Date(a.finished_at * 1000).toISOString() : undefined,
      next: a.next_run ? new Date(a.next_run * 1000).toISOString() : undefined,
    });
  }
  for (const v of pf.data?.items ?? []) {
    const s = v.connection,
      status = pfState(s, t),
      address = s?.address || v.address;
    const scheduled = s?.sync_enabled === true && !!s.ssh_port;
    rows.push({
      kind: 'pfsense',
      id: 'vm-' + v.id,
      to: '/sources/pfsense#vm-' + v.id,
      name: v.name,
      subtitle: [v.cluster, address].filter(Boolean).join(' · '),
      ...status,
      search: [v.address, v.site, v.fqdn].join(' '),
      error: needsReview(status.level),
      unknown: !s?.status || s.status === 'UNAVAILABLE',
      last: s?.collected_at,
      next: scheduled && s?.next_attempt ? new Date(s.next_attempt * 1000).toISOString() : undefined,
      schedule:
        scheduled && s?.interval_minutes
          ? interval(s.interval_minutes * 60)
          : s?.ssh_port && s.sync_enabled === false
            ? t('Off', 'Выкл.')
            : '—',
    });
  }
  return {
    rows,
    loading: pf.loading || (admin && cloud.loading),
    admin,
    pf,
    cloud,
    refresh: () => {
      pf.refresh();
      if (admin) cloud.refresh();
    },
  };
}
