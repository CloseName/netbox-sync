type Translate = (en: string, ru: string) => string;
export type PfStatus = {
  status?: string;
  error?: string;
  error_stage?: string;
  address?: string;
  collected_at?: string;
  ssh_port?: number;
  sync_enabled?: boolean;
  interval_minutes?: number;
  next_attempt?: number;
};
export function pfState(s: PfStatus | undefined, t: Translate) {
  switch (s?.status) {
    case 'RUNNING':
      return { level: 'info', state: t('Collecting', 'Выполняется сбор') };
    case 'DISABLED':
      return { level: 'neutral', state: t('Disabled', 'Отключён') };
    case 'NOT_CONNECTED':
      return { level: 'neutral', state: t('Not connected', 'Не подключён') };
    case 'CONNECTED':
      return { level: 'success', state: t('Connected', 'Подключён') };
    case 'ATTENTION': {
      const reasons: Record<string, string> = {
        TLS_FAILED: t('Certificate check failed', 'Ошибка сертификата'),
        SSH_DISABLED: t('SSH disabled', 'SSH выключен'),
        SSH_HOST_KEY_CHANGED: t('SSH host key changed', 'Ключ SSH изменился'),
        TIMEOUT: t('Connection timed out', 'Время подключения истекло'),
        COLLECT_TIMEOUT: t('Collection timed out', 'Время сбора истекло'),
        DNS_FAILED: t('DNS lookup failed', 'Ошибка DNS'),
        GUI_ACCESS_DENIED: t('Access denied', 'Доступ запрещён'),
        OUTCOME_UNKNOWN: t('Result unconfirmed', 'Результат не подтверждён'),
        NETBOX_IMPORT_FAILED: t('NetBox rejected the data', 'NetBox отклонил данные'),
      };
      return {
        level: !s.error || s.error === 'OUTCOME_UNKNOWN' ? 'warning' : 'danger',
        state: t('Needs attention', 'Требует внимания'),
        reason:
          reasons[s.error ?? ''] ??
          (s.error_stage === 'netbox'
            ? t('Check NetBox import', 'Проверь импорт в NetBox')
            : s.error_stage === 'ssh'
              ? t('Check SSH access', 'Проверь доступ SSH')
              : t('Check the connection', 'Проверь подключение')),
      };
    }
    default:
      return { level: 'neutral', state: t('Status unavailable', 'Состояние недоступно') };
  }
}
export function cloudIssue(a: { status: string; enabled?: boolean; deleted?: boolean; error?: string }) {
  return (
    !a.deleted &&
    a.enabled !== false &&
    (a.status === 'attention' || (!!a.error && !['completed', 'running', 'baseline_accepted'].includes(a.status)))
  );
}

type Account = {
  status: string;
  enabled?: boolean;
  deleted?: boolean;
  error?: string;
  summary?: {
    products?: { state?: string }[];
    native_blocked?: number;
    placement_pending?: unknown[];
  };
};
export function cloudState(a: Account, t: Translate) {
  if (a.deleted || a.enabled === false) return { level: 'neutral', state: t('Disabled', 'Отключён') };
  if (a.status === 'running')
    return { level: 'info', state: t('Collection and import in progress', 'Сбор и импорт выполняются') };
  if (cloudIssue(a)) {
    const reasons: Record<string, string> = {
      HTTP_401: t('Credentials rejected', 'Данные доступа отклонены'),
      HTTP_403: t('Access denied', 'Доступ запрещён'),
      IMPORT_UNCONFIRMED: t('Import unconfirmed', 'Импорт не подтверждён'),
      RUN_INTERRUPTED: t('Import interrupted', 'Импорт прерван'),
      RUN_TIMEOUT: t('Collection timed out', 'Время сбора истекло'),
      NETBOX_IMPORT_REFUSED: t('NetBox rejected the import', 'NetBox отклонил импорт'),
    };
    return {
      level: 'danger',
      state: t('Needs attention', 'Требует внимания'),
      reason: reasons[a.error ?? ''] ?? t('Check the last collection', 'Проверь последний сбор'),
    };
  }
  if (a.status === 'completed') {
    const partial = a.summary?.products?.some((p) =>
      ['partial', 'error', 'access_denied', 'authentication_failed', 'unavailable', 'blocked_endpoint'].includes(
        p.state ?? '',
      ),
    );
    const check = !!(a.summary?.native_blocked || a.summary?.placement_pending?.length);
    return {
      level: partial || check ? 'warning' : 'success',
      state: t('Import confirmed', 'Импорт подтверждён'),
      reason: partial
        ? t('Incomplete coverage', 'Неполный сбор')
        : check
          ? t('Review resource links', 'Проверь привязки ресурсов')
          : undefined,
    };
  }
  return {
    level: 'neutral',
    state:
      a.status === 'baseline_accepted'
        ? t('Baseline accepted', 'Состояние принято')
        : t('Not checked', 'Не проверено'),
  };
}
export function needsReview(level: string) {
  return level === 'warning' || level === 'danger';
}
