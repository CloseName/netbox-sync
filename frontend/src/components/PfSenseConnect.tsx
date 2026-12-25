import { pfState } from '../ui/providerState';
import { RefreshControl } from '../ui/RefreshControl';
import { ProviderTabs, type ProviderTab } from '../ui/ProviderTabs';
import { exactTime } from '../ui/format';
import { useEffect, useRef, useState } from 'react';
import type { PfSenseVM } from '../api/pfsense';
import { usePermission } from '../AuthGate';
import { useLanguage } from '../ui/language';
const errors: Record<string, [string, string]> = {
  GUARD_UPGRADE_REQUIRED: ['Upgrade NetBox Guard before connecting.', 'Перед подключением обновите NetBox Guard.'],
  NETBOX_PREFLIGHT_FAILED: [
    'NetBox readiness check failed.',
    'Проверка готовности NetBox не прошла; подготовка pfSense не запускалась.',
  ],
  PFSENSE_FIELDS_REQUIRED: [
    'Set up the required pfSense fields in NetBox.',
    'В NetBox отсутствуют служебные поля pfSense. Откройте подготовку NetBox в настройках Sync.',
  ],
  PFSENSE_FIELDS_INCOMPATIBLE: [
    'The NetBox pfSense fields have incompatible types or assignments.',
    'Служебные поля pfSense в NetBox имеют несовместимый тип или привязку.',
  ],
  PERMISSION_DENIED: [
    'The apply token cannot change this VM.',
    'Apply Token не имеет права изменять выбранную виртуальную машину в NetBox.',
  ],
  TOKEN_WRITE_REQUIRED: ['Enable writes on the NetBox apply token.', 'Для Apply Token выключена запись в NetBox.'],
  GUARD_INSTANCE_CHANGED: [
    'The NetBox Guard instance has changed.',
    'Идентификатор установки NetBox Guard изменился. Проверьте подключение NetBox.',
  ],
  PFSENSE_SNAPSHOT_INVALID: [
    'NetBox rejected the snapshot or interface mapping.',
    'NetBox отклонил структуру снимка или сопоставление интерфейсов pfSense.',
  ],
  PATH_CONFLICT: [
    'The collector directory has unexpected ownership or permissions.',
    'Каталог сборщика pfSense имеет другого владельца или небезопасные права.',
  ],
  INSTALL_FAILED: ['Collector installation failed.', 'Не удалось установить файлы сборщика pfSense.'],
  USER_CONFLICT: [
    'The collector account already exists with a different owner.',
    'Учётная запись сборщика уже существует и не принадлежит этому подключению. Требуется проверка.',
  ],
  SOURCE_APPLY_ACTIVE: [
    'Another sync is running.',
    'Сейчас выполняется синхронизация. Повторите после её завершения.',
  ],
  POLICY_CONFLICT: [
    'The access policy changed. Retry the connection.',
    'Правила доступа изменились. Повторите подключение.',
  ],
  AUTH_DENIED: ['Insufficient permissions.', 'Недостаточно прав для этой операции.'],
  AUTH_REQUIRED: ['Sign in to Sync again.', 'Войдите в Sync повторно.'],
  TLS_FAILED: ['Certificate verification failed.', 'Не удалось проверить сертификат.'],
  UNSUPPORTED_VERSION: [
    'This version of pfSense is unsupported.',
    'Поддерживаются стабильные pfSense CE 2.6.0 и новее в ветке 2.x. Plus и предварительные версии требуют отдельной проверки.',
  ],
  UNSUPPORTED_CAPABILITIES: [
    'Required system utilities or PHP features are unavailable.',
    'На pfSense отсутствуют необходимые функции PHP или системные средства. Подготовка остановлена до изменений.',
  ],
  SSH_DISABLED: [
    'Enable SSH on pfSense and reconnect.',
    'На pfSense выключен SSH. Включите его и повторите подключение.',
  ],
  VM_IDENTITY_MISMATCH: [
    'The pfSense MAC addresses do not match the selected VM.',
    'MAC-адреса pfSense не совпадают с выбранной VM.',
  ],
  GUI_COMMAND_FAILED: [
    'Check access to Diagnostics: Command.',
    'Не удалось выполнить подготовку. Проверьте вход и права Diagnostics: Command.',
  ],
  GUI_ACCESS_DENIED: [
    'Sign-in or access to Diagnostics: Command was denied.',
    'Вход или доступ к Diagnostics: Command запрещён.',
  ],
  NETBOX_IMPORT_FAILED: [
    'NetBox rejected the collected snapshot. Check Guard and the apply token.',
    'Сбор выполнен, но NetBox не принял снимок. Проверьте версию Guard и права записи.',
  ],
  OUTCOME_UNKNOWN: [
    'Refresh status to check the outcome.',
    'Результат не подтверждён. Проверьте состояние перед повторным подключением.',
  ],
  ENDPOINT_CHANGED: [
    'This VM already has a different confirmed endpoint.',
    'Проверь сохранённый адрес, порт и настройки TLS. Обнови состояние подключения.',
  ],
  CONNECTION_FAILED: [
    'Check the destination, credentials and connectivity from the Sync server.',
    'Подключение не завершено. Проверьте адрес, учётные данные и сетевую доступность с сервера Sync.',
  ],
  CONNECT_REQUIRED: [
    'Complete setup with an administrator account first.',
    'Сначала завершите подключение с административной учётной записью.',
  ],
  SSH_HOST_KEY_CHANGED: ['The SSH host key changed.', 'SSH-ключ устройства изменился. Подключение остановлено.'],
};
export function PfSenseConnect({ vm }: { vm: PfSenseVM }) {
  const [editConnection, setEditConnection] = useState(false);
  const [tab, setTab] = useState<ProviderTab>('overview');
  const [enabled, setEnabled] = useState(true),
    [interval, setIntervalMinutes] = useState(60);
  const [success, setSuccess] = useState('');
  const [language] = useLanguage(),
    t = (en: string, ru: string) => (language === 'ru' ? ru : en);
  const allowed = usePermission('source.register'),
    canCollect = usePermission('source.apply');
  const [address, setAddress] = useState(vm.address),
    [port, setPort] = useState(443),
    [verify, setVerify] = useState(true),
    [username, setUsername] = useState(''),
    [password, setPassword] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const refreshLock = useRef(false);
  const [busy, setBusy] = useState(false),
    [status, setStatus] = useState<Record<string, unknown> | null>(null),
    [failure, setFailure] = useState('');
  useEffect(() => {
    void refresh();
  }, [vm.id]);
  useEffect(() => {
    if (status?.status !== 'RUNNING' || tab !== 'overview' || busy) return;
    const timer = setInterval(() => void refresh(), 5000);
    return () => clearInterval(timer);
  }, [status, tab, busy]);
  function failureMessage(value: Record<string, unknown>) {
    const code = String(value.error ?? '');
    if (!code) return '';
    const stage = value.error_stage;
    const port = stage === 'ssh' ? value.ssh_port : value.port;
    const endpoint =
      (stage === 'https' || stage === 'ssh') && value.address && port
        ? `${String(stage).toUpperCase()} ${value.address}:${port}`
        : stage === 'netbox'
          ? 'NetBox'
          : '';
    const messages: Record<string, string> = {
      TIMEOUT: t(
        'Connection timed out. Check connectivity from the Sync server.',
        'Время ожидания соединения истекло. Проверьте доступность с сервера Sync.',
      ),
      COLLECT_TIMEOUT: t('Collection timed out.', 'Время ожидания сбора истекло.'),
      DNS_FAILED: t('DNS lookup failed.', 'Не удалось разрешить имя через DNS.'),
      DESTINATION_DENIED: t('Destination denied by Sync policy.', 'Адрес запрещён политикой Sync.'),
    };
    const reason =
      messages[code] || (errors[code] ? t(...errors[code]) : t('Check the connection.', 'Проверь подключение.'));
    return endpoint ? `${endpoint} — ${reason}` : reason;
  }
  async function refresh() {
    if (refreshLock.current) return;
    refreshLock.current = true;
    setRefreshing(true);
    try {
      const r = await fetch(`/api/v1/pfsense/${vm.id}/status`, {
        cache: 'no-store',
        signal: AbortSignal.timeout(15000),
      });
      const value = await r.json();
      if (!r.ok && !value.status) throw Error();
      setStatus(value);
      setEnabled(value.sync_enabled ?? true);
      setIntervalMinutes(value.interval_minutes ?? 60);
      setFailure(failureMessage(value));
      if (value.address) {
        setAddress(value.address);
        setPort(value.port ?? 443);
        setVerify(value.verify_tls ?? true);
      }
    } catch {
      setFailure(t('Status unavailable. Try again.', 'Состояние недоступно. Повторите обновление.'));
    } finally {
      refreshLock.current = false;
      setRefreshing(false);
    }
  }
  const savedAddress = String(
    status?.confirmed_address || (status?.status === 'CONNECTED' ? status.address : '') || '',
  );
  const replacing = Boolean(savedAddress && savedAddress !== address);
  async function run(operation: 'connect' | 'collect' | 'schedule') {
    setBusy(true);
    setFailure('');
    setSuccess('');
    const credential = password;
    setPassword('');
    try {
      const policy = await fetch('/api/v1/policy', { cache: 'no-store' });
      if (!policy.ok) throw Error();
      const { revision } = await policy.json();
      const response = await fetch(`/api/v1/pfsense/${vm.id}/${operation}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Netbox-Sync-CSRF': 'same-origin' },
        body: JSON.stringify(
          operation === 'connect'
            ? {
                address,
                port,
                ...(replacing ? { replace_address_from: savedAddress } : {}),
                verify_tls: verify,
                username,
                password: credential,
                sync_enabled: enabled,
                interval_minutes: interval,
                policy_revision: revision,
              }
            : operation === 'schedule'
              ? { sync_enabled: enabled, interval_minutes: interval, policy_revision: revision }
              : { policy_revision: revision },
        ),
      });
      const result = await response.json();
      if (!result.error) setStatus(result);
      if (response.ok && !result.error) {
        setSuccess(
          operation === 'schedule'
            ? t('Schedule saved.', 'Расписание сохранено.')
            : operation === 'connect'
              ? t(
                  'NetBox Sync account is ready. Collection completed.',
                  'Учётная запись NetBox Sync готова. Данные успешно собраны.',
                )
              : t('Collection completed successfully.', 'Данные успешно собраны.'),
        );
        if (operation === 'connect') setTab('overview');
      }
      if (!response.ok || result.error)
        setFailure(
          failureMessage(result) ||
            t('Operation failed. Refresh status.', 'Операция не завершена. Обновите состояние.'),
        );
    } catch {
      setFailure(t('Result unknown. Refresh status.', 'Результат неизвестен. Обновите состояние.'));
    } finally {
      setBusy(false);
      if (operation !== 'schedule') void refresh();
    }
  }
  const schedule = (
    <>
      <label>
        <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} disabled={busy} />
        {t('Collect automatically', 'Собирать автоматически')}
      </label>
      {enabled && (
        <label>
          {t('Interval (minutes)', 'Интервал (минуты)')}
          <input
            type="number"
            min="5"
            max="10080"
            value={interval}
            onChange={(e) => setIntervalMinutes(Number(e.target.value))}
            disabled={busy}
          />
        </label>
      )}
    </>
  );
  const connection = (
    <>
      {' '}
      {allowed && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void run('connect');
          }}
        >
          <label>
            {t('pfSense hostname or IPv4', 'Имя хоста или IPv4 pfSense')}
            <input required value={address} onChange={(e) => setAddress(e.target.value)} disabled={busy} />
          </label>
          <label>
            {t('HTTPS port', 'Порт HTTPS')}
            <input
              type="number"
              min="1"
              max="65535"
              value={port}
              onChange={(e) => setPort(Number(e.target.value))}
              disabled={busy}
            />
          </label>
          <label>
            <input type="checkbox" checked={verify} onChange={(e) => setVerify(e.target.checked)} disabled={busy} />
            {t('Verify TLS certificate', 'Проверять TLS-сертификат')}
          </label>
          {!verify && (
            <p>
              {t(
                'The server certificate will not be verified for this connection.',
                'Для этого подключения сертификат сервера проверяться не будет.',
              )}
            </p>
          )}
          <label>
            {t('Administrator (LDAP or local)', 'Администратор (LDAP или локальный)')}
            <input
              required
              autoComplete="username"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              disabled={busy}
            />
          </label>
          <label>
            {t('Password', 'Пароль')}
            <input
              type="password"
              required
              autoComplete="off"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              disabled={busy}
            />
          </label>
          {schedule}
          {replacing && (
            <p>
              {t('Saved address', 'Сохранённый адрес')}: {savedAddress}
              <br />
              {t('New address', 'Новый адрес')}: {address}
            </p>
          )}
          <button className="primary" disabled={busy || refreshing}>
            {busy
              ? t('Working…', 'Выполняется…')
              : replacing
                ? t('Replace address and connect', 'Заменить адрес и подключиться')
                : t('Set up and collect', 'Подключить и собрать')}
          </button>
        </form>
      )}
    </>
  );
  const display = pfState(status ?? vm.connection, t);
  const statusText = (
    <p>
      <span className={'badge badge-' + display.level}>{display.state}</span>
    </p>
  );
  return (
    <>
      <ProviderTabs
        value={tab}
        busy={busy || refreshing}
        change={(next) => {
          if (tab === 'connection') {
            setPassword('');
            setEditConnection(false);
          }
          setTab(next);
        }}
      />
      {failure && <p role="alert">{failure}</p>}
      {success && <p role="status">{success}</p>}
      {tab === 'overview' ? (
        <div className="provider-overview">
          <section className="panel">
            <h2>{t('pfSense configuration', 'Конфигурация pfSense')}</h2>
            {statusText}
            <dl className="provider-facts">
              <div>
                <dt>{t('VM', 'ВМ')}</dt>
                <dd>{vm.name}</dd>
              </div>
              <div>
                <dt>{t('Cluster', 'Кластер')}</dt>
                <dd>{vm.cluster}</dd>
              </div>
              <div>
                <dt>{t('Address', 'Адрес')}</dt>
                <dd>{savedAddress || vm.address || '—'}</dd>
              </div>
            </dl>
            {!!status?.collected_at && (
              <p>
                {t('Last collection: ', 'Последний сбор: ')}
                {exactTime(String(status.collected_at))}
              </p>
            )}
            <a target="_blank" rel="noreferrer" href={vm.url}>
              {t('View in NetBox', 'Просмотр в NetBox')} ↗
            </a>
            <p className="muted">
              {t('pfSense data is read-only in NetBox.', 'Данные pfSense в NetBox доступны только для просмотра.')}
            </p>
            <RefreshControl loading={refreshing} disabled={busy} refresh={() => void refresh()} />
          </section>
          <aside className="panel">
            <h2>{t('Collection', 'Управление сбором')}</h2>
            <p>
              {!status?.ssh_port
                ? '—'
                : status.sync_enabled
                  ? String(status.interval_minutes ?? '—') + t(' min', ' мин')
                  : t('Manual collection', 'Ручной сбор')}
            </p>
            {allowed && status && !status.ssh_port && (
              <button
                className="primary"
                type="button"
                disabled={busy || refreshing}
                onClick={() => setTab('connection')}
              >
                {t('Connect', 'Подключить')}
              </button>
            )}
            <button
              className="plain"
              type="button"
              disabled={busy || refreshing}
              onClick={() => setTab('schedule')}
            >
              {t('Schedule', 'Расписание')} ›
            </button>
            {canCollect && !!status?.ssh_port && (
              <button
                className="primary"
                disabled={busy || refreshing || status.status === 'RUNNING'}
                onClick={() => void run('collect')}
              >
                {t('Collect now', 'Собрать сейчас')}
              </button>
            )}
          </aside>
        </div>
      ) : tab === 'connection' ? (
        <section className="panel provider-form">
          {status?.ssh_port && !editConnection ? (
            <>
              <h2>{t('Connection', 'Подключение')}</h2>
              <dl className="provider-facts">
                <div>
                  <dt>{t('VM', 'ВМ')}</dt>
                  <dd>{vm.name}</dd>
                </div>
                <div>
                  <dt>{t('Cluster', 'Кластер')}</dt>
                  <dd>{vm.cluster}</dd>
                </div>
                <div>
                  <dt>{t('Address', 'Адрес')}</dt>
                  <dd>
                    {savedAddress || vm.address || '—'}
                    {status.port ? ':' + String(status.port) : ''}
                  </dd>
                </div>
                <div>
                  <dt>{t('Verify TLS certificate', 'Проверять TLS-сертификат')}</dt>
                  <dd>
                    {typeof status.verify_tls !== 'boolean'
                      ? '—'
                      : status.verify_tls
                        ? t('Yes', 'Да')
                        : t('No', 'Нет')}
                  </dd>
                </div>
                <div>
                  <dt>SSH</dt>
                  <dd>{String(status.ssh_port)}</dd>
                </div>
              </dl>
              {allowed && (
                <button disabled={busy || refreshing} onClick={() => setEditConnection(true)}>
                  {t('Edit connection', 'Изменить подключение')}
                </button>
              )}
            </>
          ) : (
            <>
              <p>
                {t(
                  'Connect once to create the NetBox Sync account and collect data. Your administrator password is not saved.',
                  'Подключитесь один раз: Sync создаст учётную запись NetBox Sync и соберёт данные. Пароль администратора не сохраняется.',
                )}
              </p>{' '}
              <p>
                {t(
                  'pfSense CE 2.6.0+ (2.x RELEASE) · SSH enabled · LDAP or local administrator with Diagnostics: Command access.',
                  'pfSense CE 2.6.0+ (2.x RELEASE) · SSH включён · Администратор LDAP или локальный с доступом к Diagnostics: Command.',
                )}
              </p>
              {connection}
            </>
          )}
        </section>
      ) : (
        <section className="panel provider-form">
          {!!status?.ssh_port ? (
            <form
              onSubmit={(event) => {
                event.preventDefault();
                if (canCollect && !busy && !refreshing) void run('schedule');
              }}
            >
              <fieldset disabled={!canCollect || busy || refreshing}>
                {schedule}
                {canCollect && <button className="primary">{t('Save schedule', 'Сохранить расписание')}</button>}
              </fieldset>
            </form>
          ) : (
            <p>{t('Connect pfSense first.', 'Сначала подключи pfSense.')}</p>
          )}
        </section>
      )}
    </>
  );
}
