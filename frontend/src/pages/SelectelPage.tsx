import { cloudState } from '../ui/providerState';
import { coverage, collectionName } from '../ui/cloudCoverage';
import { localize } from '../ui/localize.ts';
import { ProviderTabs, type ProviderTab } from '../ui/ProviderTabs';
import { useLocation, useNavigate, Link, Navigate } from 'react-router-dom';
import { useEffect, useState, type FormEvent } from 'react';
import { useCloud } from '../ui/CloudContext';
import { RefreshControl } from '../ui/RefreshControl';
import { exactTime } from '../ui/format';
import { ProviderIcon } from '../ui/ProviderIcon';
import { SelectelSchedule, type ProviderSchedule } from './SelectelSchedule';
import { SelectelLifecycle } from './SelectelLifecycle';
import { SelectelBaseline } from './SelectelBaseline';
import { selectelImportReason } from './selectelImportReason';
import { connectionGeneration as prepareConnectionGeneration } from '../lib/selectelConnection';

type Product = {
  state?: string;
  product: string;
  title: string;
  state_label: string;
  observations_by_collection: Record<string, number>;
};
type Account = {
  account: string;
  name: string;
  username: string;
  status: string;
  error?: string;
  import_diagnostic?: {
    reason?: string;
    http_status?: number;
    event_id?: string;
    validation?: { model: string; object_id?: number; phase: string; issues: { field: string; code: string }[] };
  };
  enabled?: boolean;
  schedule?: ProviderSchedule;
  next_run?: number;
  deleted?: boolean;
  needs_credentials?: boolean;
  connection_generation?: string;
  lifecycle_pending?: { operation: string; key?: string | null; fingerprint: string };
  baseline_history?: { run_id: string; historical_outcome: string; accepted_at: number }[];
  reconciliation?: { outcome: string; checked_at: number; run_id: string };
  url: string;
  run_id?: string;
  finished_at?: number;
  summary?: {
    projects: number;
    servers: number;
    matched: number;
    unmatched: number;
    products: Product[];
    placement_pending?: { resource: string; id: number; site_id: number; reason: string }[];
    native_mode?: string;
    native_created?: number;
    native_adopted?: number;
    native_blocked?: number;
  };
};
type Accounts = { items: Account[]; import_ready: boolean };
const messages: Record<string, string> = {
  get ACCOUNT_ALREADY_CONNECTED() {
    return localize(
      'Already connected. Edit the existing account.',
      'Аккаунт уже подключён. Обновите страницу; для замены пароля используйте «Изменить доступ», для нового сбора — «Собрать и обновить».',
    );
  },
  get CONNECTION_REVIEW_STALE() {
    return localize(
      'Account changed. Reopen the form.',
      'Аккаунт был удалён или подключён повторно. Обновите страницу и заново откройте форму подключения.',
    );
  },
  get ACCOUNT_NOT_DELETED() {
    return localize(
      'Account still exists. Refresh the list.',
      'Аккаунт не удалён. Обновите страницу и проверьте его состояние.',
    );
  },
  get SELECTEL_GUARD_INCOMPATIBLE() {
    return localize(
      'Upgrade NetBox Guard before importing.',
      'Версия Guard не поддерживает безопасную сверку импорта. Требуется согласованное обновление Sync и Guard. Сбор и импорт не запускались.',
    );
  },
  get LIFECYCLE_BUSY() {
    return localize(
      'A write is in progress. Wait for it to finish.',
      'Сейчас выполняется запись или сбор. Дождитесь завершения и повторите проверку; останавливать планировщик не требуется.',
    );
  },
  get BASELINE_RUN_MISMATCH() {
    return localize(
      'Run changed. Review it again.',
      'Состояние запуска изменилось. Обновите страницу и повторите сверку для актуального запуска.',
    );
  },
  get DISABLE_ACCOUNT_FIRST() {
    return localize('Disable the account first.', 'Сначала отключите аккаунт, затем проверьте список ресурсов.');
  },
  get LIFECYCLE_UNCONFIRMED() {
    return localize(
      'Result unknown. Check the same operation before retrying.',
      'Ответ операции не получен. Аккаунт отключён. В разделе отсоединения и удаления нажмите «Проверить результат операции».',
    );
  },
  get PROVIDER_REVIEW_STALE() {
    return localize(
      'Data changed. Review the plan again.',
      'Данные изменились после просмотра. Повторите проверку текущего состояния перед подтверждением.',
    );
  },
  get PROVIDER_DEPENDENCIES_BLOCKED() {
    return localize(
      'Resolve dependent objects before deletion.',
      'Обнаружены зависимые объекты. Обновите план и проверьте список препятствий.',
    );
  },
  get PROVIDER_UNOWNED_CASCADE_BLOCKED() {
    return localize(
      'Deletion would affect other objects.',
      'Удаление затронуло бы другие объекты. Изменения отменены; отсоедините ресурс, чтобы сохранить карточку.',
    );
  },
  get PROVIDER_APPLY_REFUSED() {
    return localize(
      'NetBox rejected this operation.',
      'NetBox отклонил операцию; изменения отменены. Проверьте права импортёра и зависимости ресурсов.',
    );
  },
  get PROVIDER_REVIEW_REFUSED() {
    return localize(
      'NetBox could not verify the plan.',
      'NetBox не смог проверить план. Проверьте версию плагина, права импортёра на просмотр зависимостей и включение режима Selectel v2.',
    );
  },
  get ACCOUNT_DELETED() {
    return localize(
      'Account deleted. Start a new connection.',
      'Аккаунт удалён. Сначала подготовьте повторное подключение в разделе отсоединения и удаления.',
    );
  },
  get RUN_ACTIVE() {
    return localize('Collection is running.', 'Сбор уже выполняется.');
  },
  get SETUP_REQUIRED() {
    return localize(
      'Set up Selectel access.',
      'Не настроен доступ к Selectel или импорту NetBox. Проверьте сохранённые учётные данные, токен импортёра, права и версию Guard.',
    );
  },
  get COLLECTION_FAILED() {
    return localize(
      'Collection failed. Check connectivity and permissions.',
      'Не удалось собрать данные. Проверьте сервисного пользователя и права чтения Selectel.',
    );
  },
  get HTTP_401() {
    return localize('Selectel rejected the credentials.', 'Selectel отклонил имя пользователя или пароль.');
  },
  get HTTP_403() {
    return localize('Insufficient read access.', 'Недостаточно прав чтения Selectel.');
  },
  get IMPORT_UNCONFIRMED() {
    return localize(
      'Import unconfirmed. Verify the result before another write.',
      'Ответ импорта не получен: часть данных могла сохраниться. Повторный импорт заблокирован. Проверка результата ниже только читает квитанцию Guard.',
    );
  },
  get RUN_INTERRUPTED() {
    return localize(
      'Run interrupted. Verify the outcome before another import.',
      'Процесс завершился без результата. Перед новым импортом администратору нужно сверить журнал запуска и данные NetBox.',
    );
  },
  get RUN_INTERRUPTED_OR_BUSY() {
    return localize(
      'Collection incomplete. Check the last result.',
      'Сбор не завершён или запись занята другим запуском. Импорт этого запуска не начинался; повторите позже.',
    );
  },
  get ACCOUNT_DISABLED() {
    return localize(
      'Account disabled. New runs are blocked.',
      'Аккаунт отключён. Новые сборы запрещены, сохранённые ресурсы остаются в NetBox.',
    );
  },
  get NETBOX_IMPORT_SETUP_FAILED() {
    return localize(
      'Check importer permissions and Guard.',
      'Не прошла проверка доступа к NetBox. Сбор Selectel и импорт не начинались. Проверьте доступность NetBox, токен импортёра, права и версию плагина.',
    );
  },
  get NETBOX_IMPORT_REFUSED() {
    return localize(
      'NetBox rejected the import. Review the diagnostic details.',
      'Импорт не применён: получен подтверждённый отказ Guard или запрос остановлен до отправки. Проверьте права импортёра и настройки подключения к NetBox.',
    );
  },
  get COLLECTION_BUSY() {
    return localize(
      'Another account is being collected.',
      'Сейчас собирается другой аккаунт Selectel. Дождитесь его завершения; запуск по расписанию подождёт автоматически.',
    );
  },
  get SCHEDULE_INVALID() {
    return localize(
      'Check the interval, dates and time zone.',
      'Проверьте расписание: интервал от 1 до 366 дней, число месяца от 1 до 31, даты ГГГГ-ММ-ДД и часовой пояс, например Europe/Moscow.',
    );
  },
  get SELECTEL_RESULT_TOO_LARGE() {
    return localize(
      'Result too large. Import did not start.',
      'Результат сбора превышает допустимый размер. Импорт не запускался. Передайте администратору номер аккаунта для проверки объёма данных.',
    );
  },
  get SELECTEL_COLLECTOR_EXITED() {
    return localize(
      'Collector exited. Import did not start.',
      'Процесс сбора завершился с ошибкой. Импорт не запускался. Требуется проверка сборщика администратором.',
    );
  },
  get SELECTEL_RESULT_INVALID() {
    return localize(
      'Invalid collection result. Import did not start.',
      'Сборщик вернул некорректный результат. Импорт не запускался. Требуется обновление или проверка сборщика.',
    );
  },
  get COLLECTION_TOO_LARGE_OR_FAILED() {
    return localize(
      'Previous collection failed or exceeded its size limit.',
      'Предыдущий сбор завершился с ошибкой процесса или превышением размера результата. Обновите сборщик и выполните новый сбор.',
    );
  },
  get RUN_TIMEOUT() {
    return localize(
      'Collection timed out. Previous data retained.',
      'Сбор превысил отведённое время. Последние данные сохранены.',
    );
  },
};
const reconciliationMessages: Record<string, string> = {
  get committed() {
    return localize(
      'Guard confirmed this request. Check coverage separately.',
      'Guard подтвердил завершение именно этого запроса. Полнота данных Selectel проверяется отдельно.',
    );
  },
  get not_found() {
    return localize(
      'No receipt or stages found. Writes cannot be ruled out. Retry remains blocked.',
      'Квитанция запуска и следы его этапов не найдены. Это не доказывает отсутствие записей; повторный импорт остаётся заблокирован.',
    );
  },
  get partial_evidence() {
    return localize(
      'Partial evidence found. Retry remains blocked.',
      'Найдены следы отдельных этапов без итоговой квитанции. Повторный импорт остаётся заблокирован.',
    );
  },
  get intent_unavailable() {
    return localize(
      'Receipt found but the request fingerprint is missing. Verification is inconclusive.',
      'Квитанция найдена, но старый запуск не сохранил отпечаток запроса. Автоматически подтвердить соответствие нельзя.',
    );
  },
  get conflict() {
    return localize(
      'Receipt mismatch. Retry remains blocked.',
      'Данные квитанции не соответствуют сохранённому запуску. Повторный импорт остаётся заблокирован.',
    );
  },
  get busy() {
    return localize(
      'Guard is busy. Check again later.',
      'Guard ещё обрабатывает аккаунт. Проверку результата можно повторить позже.',
    );
  },
  get unavailable() {
    return localize(
      'Verification unavailable. Import state unchanged.',
      'Проверка недоступна или ответ несовместим. Состояние импорта сохранено.',
    );
  },
};
export async function request(path = '', body?: unknown, signal?: AbortSignal) {
  const response = await fetch('/api/v1/selectel' + path, {
    method: body === undefined ? 'GET' : 'POST',
    signal,
    cache: 'no-store',
    credentials: 'same-origin',
    headers:
      body === undefined ? undefined : { 'Content-Type': 'application/json', 'X-NetBox-Sync-CSRF': 'same-origin' },
    body: body === undefined ? undefined : JSON.stringify(body),
  }).catch(() => {
    throw Error(
      localize(
        'Request failed. Verify the account before retrying.',
        'Ошибка связи. Сначала проверь состояние аккаунта.',
      ),
    );
  });
  const result = await response.json().catch(() => ({ error: 'INVALID_RESPONSE' }));
  if (result.error === 'INVALID_RESPONSE')
    throw new Error(
      localize('Result unknown. Check the account.', 'Ответ не подтверждён. Проверьте состояние аккаунта.'),
    );
  if (!response.ok)
    throw new Error(
      messages[result.error] ||
        localize(
          'Operation unavailable. Refresh and check the connection.',
          'Операция недоступна. Обновите страницу и проверьте подключение.',
        ),
    );
  return result;
}
export const fetchAccounts = (signal: AbortSignal): Promise<Accounts> =>
  request('', undefined, signal).then((data) => {
    if (!Array.isArray(data?.items)) throw Error('Invalid accounts');
    return data;
  });

export function SelectelPage() {
  const { hash, search } = useLocation();
  if (new URLSearchParams(search).get('connect') === '1')
    return <Navigate replace to="/sources/add?provider=selectel" />;
  return <AccountPage key={hash} />;
}
function AccountPage() {
  const navigate = useNavigate();
  const resource = useCloud();
  const { hash, state } = useLocation();
  const [tab, setTab] = useState<ProviderTab>('overview');
  const [selected, setSelected] = useState(''),
    [form, setForm] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const [draft, setDraft] = useState({ account: '', name: '', username: '', password: '' });
  const [connectId, setConnectId] = useState(() => crypto.randomUUID());
  const [connectionGeneration, setConnectionGeneration] = useState<string | null>(null);
  const draftAccount = resource.data?.items.find((x) => x.account === draft.account);
  const firstConnection = draftAccount?.needs_credentials === true;
  const visibleAccounts = resource.data?.items.filter((x) => !x.deleted) ?? [];
  useEffect(() => {
    if (!resource.data || !hash.startsWith('#account-')) return;
    const target = hash.slice(9);
    if (!resource.data.items.some((a) => !a.deleted && a.account === target)) return;
    setSelected(target);
  }, [hash, resource.data]);
  const focused = visibleAccounts.find((a) => hash === '#account-' + a.account);
  const account = focused ?? visibleAccounts.find((x) => x.account === selected);
  const running = resource.data?.items.some((x) => x.status === 'running');
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(resource.refresh, 5000);
    return () => clearInterval(timer);
  }, [running, resource.refresh]);
  async function save(event: FormEvent) {
    event.preventDefault();
    if (
      busy ||
      !form ||
      !draftAccount ||
      draftAccount.deleted ||
      draftAccount.lifecycle_pending ||
      draft.account !== selected ||
      connectionGeneration !== (draftAccount.connection_generation ?? null) ||
      resource.error ||
      resource.loading
    )
      return;
    setBusy(true);
    setError('');
    try {
      const generation = firstConnection
        ? await prepareConnectionGeneration(draftAccount, request, localize)
        : connectionGeneration;
      await request(
        firstConnection ? '/connect' : '',
        firstConnection ? { ...draft, request_id: connectId, connection_generation: generation } : draft,
      );
      setSelected(draft.account);
      setDraft({ account: '', name: '', username: '', password: '' });
      setForm(false);
      resource.refresh();
    } catch (e) {
      setError((e as Error).message);
      resource.refresh();
    } finally {
      setBusy(false);
    }
  }
  async function collect(id: string) {
    setBusy(true);
    setError('');
    try {
      await request('/' + id + '/collect', {});
      resource.refresh();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function configure(id: string, operation: string, value: unknown) {
    setBusy(true);
    setError('');
    try {
      await request('/' + id + '/' + operation, value);
      resource.refresh();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  if (hash && !focused)
    return (
      <main>
        <Link to="/sources?provider=selectel">← Selectel</Link>
        <p role="status">{resource.loading ? '…' : localize('Account unavailable', 'Аккаунт недоступен')}</p>
      </main>
    );
  return (
    <main className="selectel-workspace">
      {focused && (
        <Link to={typeof state?.from === 'string' && /^\/(?:sources|runs)(?:\?|$)/.test(state.from) ? state.from : '/sources?provider=selectel'}>
          ← {state?.bySource !== undefined ? localize('Back to runs', 'К запускам') : 'Selectel'}
        </Link>
      )}
      {focused ? (
        <>
          <h1 className="provider-name">
            <ProviderIcon provider="selectel" />
            {focused.name} <small>{localize('Experimental', 'Эксперимент')}</small>
          </h1>
          <p className="muted">
            Selectel {focused.name !== focused.account && ' · № ' + focused.account} · {focused.username}
          </p>
          <RefreshControl
            loading={resource.loading}
            error={resource.error}
            received={resource.received}
            refresh={resource.refresh}
          />
          <ProviderTabs resources key={focused.account} value={tab} change={setTab} busy={busy || form} />
        </>
      ) : (
        <>
          <div className="page-heading">
            <div>
              <h1>
                <ProviderIcon provider="selectel" /> Selectel
              </h1>
              <p className="muted">
                {localize('Servers, DNS and object storage', 'Серверы, DNS и объектное хранилище ваших аккаунтов.')}
              </p>
            </div>
          </div>
          <p role="note">
            {localize(
              'Experimental integration. Verify any uncertain outcome before another import.',
              'Экспериментальная интеграция. Сопоставление ресурсов и подтверждение импорта ещё проходят проверку. При неопределённом результате повторный запуск заблокирован до сверки операции.',
            )}
          </p>
          <div className="sources-actions">
            <button className="primary" onClick={() => navigate('/sources/add?provider=selectel')}>
              {localize('Connect account', 'Подключить аккаунт')}
            </button>
            <RefreshControl
              loading={resource.loading}
              error={resource.error}
              received={resource.received}
              refresh={resource.refresh}
            />
          </div>
        </>
      )}
      {(error || resource.error) && (
        <p role="alert">{error || localize('Could not load accounts.', 'Не удалось загрузить аккаунты.')}</p>
      )}
      {resource.data && !resource.data.import_ready && (
        <p role="alert">
          {localize(
            'Check the NetBox importer token, permissions and Guard version.',
            'Не настроен импорт в NetBox. Администратору нужно проверить токен импортёра, права и версию Guard.',
          )}
        </p>
      )}
      {form && (
        <section className="panel selectel-form">
          <h2>{localize('Selectel connection', 'Подключение Selectel')}</h2>
          <p>
            {localize(
              'Use a service user with read access to the required projects. The password is never returned.',
              'Используйте сервисного пользователя с правами чтения нужных проектов и продуктов. Пароль не возвращается в интерфейс.',
            )}
          </p>
          <form onSubmit={save}>
            <label>
              {localize('Connection name', 'Название подключения')}
              <input
                required
                maxLength={128}
                value={draft.name}
                onChange={(e) => setDraft({ ...draft, name: e.target.value })}
              />
            </label>
            <label>
              {localize('Account number', 'Номер аккаунта')}
              <input required inputMode="numeric" pattern="[0-9]{1,20}" readOnly value={draft.account} />
            </label>
            <label>
              {localize('Service user', 'Сервисный пользователь')}
              <input
                required
                autoComplete="off"
                maxLength={128}
                value={draft.username}
                onChange={(e) => setDraft({ ...draft, username: e.target.value })}
              />
            </label>
            <label>
              {localize('Password', 'Пароль')}
              <input
                type="password"
                required
                autoComplete="new-password"
                maxLength={1024}
                value={draft.password}
                onChange={(e) => setDraft({ ...draft, password: e.target.value })}
              />
            </label>
            <p>
              {firstConnection
                ? localize(
                    'Connecting starts collection and writes to NetBox immediately. Verified matches are linked automatically. Review ambiguous matches and dedicated servers without hardware IDs. Scheduling stays off.',
                    'Подключение сразу запускает первый сбор и импорт в NetBox. Подтверждённые совпадения связываются автоматически. Неоднозначные совпадения и создание выделенного сервера без аппаратного ID требуют проверки. Расписание останется выключенным.',
                  )
                : localize(
                    'Saving credentials does not start collection or unblock an uncertain import.',
                    'Замена доступа сохраняет пароль без запуска сбора и не снимает блокировку неподтверждённого импорта.',
                  )}
            </p>
            <div className="actions">
              <button
                className="primary"
                disabled={
                  busy ||
                  resource.error ||
                  resource.loading ||
                  !draftAccount ||
                  !!(draftAccount?.lifecycle_pending && draftAccount.lifecycle_pending.operation !== 'activate') ||
                  (firstConnection && !resource.data?.import_ready)
                }
                type="submit"
              >
                {busy
                  ? localize('Saving…', 'Сохраняем…')
                  : firstConnection
                    ? localize('Connect and collect', 'Подключить и собрать')
                    : localize('Save access', 'Сохранить доступ')}
              </button>{' '}
              <button
                disabled={busy}
                type="button"
                onClick={() => {
                  setDraft({ ...draft, password: '' });
                  setForm(false);
                }}
              >
                {localize('Cancel', 'Отмена')}
              </button>
            </div>
          </form>
        </section>
      )}
      {!form && tab !== 'resources' && (
        <div className={focused && tab === 'overview' ? 'provider-overview selectel-focused' : ''}>
          <div
            className="account-cards selectel-table"
            aria-label={localize('Selectel accounts', 'Аккаунты Selectel')}
          >
            {(focused ? [focused] : visibleAccounts).map((a) => (
              <section
                className="panel account-card"
                id={'account-' + a.account}
                key={a.account + ':' + (a.connection_generation ?? '')}
                data-selected={a.account === selected}
              >
                {focused ? (
                  <h2>
                    {tab === 'overview'
                      ? localize('Collection', 'Управление сбором')
                      : tab === 'schedule'
                        ? localize('Schedule', 'Расписание')
                        : localize('Connection', 'Подключение')}
                  </h2>
                ) : (
                  <>
                    {' '}
                    <h2>
                      <ProviderIcon provider="selectel" />{' '}
                      <button
                        className="account-name"
                        aria-expanded={a.account === selected}
                        onClick={() => setSelected(a.account)}
                      >
                        {a.name}
                      </button>
                    </h2>
                    <small>
                      № {a.account} · {a.username}
                    </small>
                  </>
                )}
                {(!focused || tab === 'overview') && (
                  <>
                    <AccountStatus account={a} />
                    {a.status !== 'completed' && a.error && (
                      <p className="account-error">
                        {messages[a.error] ||
                          localize(
                            'Collection incomplete. Check the account.',
                            'Сбор не завершён. Проверьте результат аккаунта.',
                          )}
                      </p>
                    )}
                    {a.status !== 'completed' && a.error && a.import_diagnostic && (
                      <p role="status">
                        {selectelImportReason(a.import_diagnostic.reason)}
                        {a.import_diagnostic.http_status ? ` HTTP ${a.import_diagnostic.http_status}.` : ''}
                        {a.import_diagnostic.event_id ? ` ${localize('Event', 'Событие')} ${a.import_diagnostic.event_id}.` : ''}{' '}
                        {localize(
                          'Share these details with the administrator and fix the cause first.',
                          'Передайте эти сведения администратору; сначала устраните причину отказа.',
                        )}
                      </p>
                    )}
                    {a.status !== 'completed' && a.error && a.import_diagnostic?.validation && (
                      <details open>
                        <summary>{localize('Invalid fields', 'Поля, не прошедшие проверку')}</summary>
                        <p>
                          {localize('Type', 'Тип:')} {a.import_diagnostic.validation.model}
                          {a.import_diagnostic.validation.object_id
                            ? ` · ID ${a.import_diagnostic.validation.object_id}`
                            : ''}
                          {localize('· Stage', '. Этап:')} {a.import_diagnostic.validation.phase}.
                        </p>
                        <ul>
                          {a.import_diagnostic.validation.issues.map((v, i) => (
                            <li key={i}>
                              {localize('Field', 'Поле:')} {v.field} {localize('· Code', '· Код:')} {v.code}
                            </li>
                          ))}
                        </ul>
                        <p>
                          {localize(
                            'Values are hidden. The object ID does not confirm a write.',
                            'Значения полей скрыты. ID относится к проверяемому объекту и не подтверждает сохранение записи.',
                          )}
                        </p>
                      </details>
                    )}
                    {a.run_id && (
                      <details>
                        <summary>{localize('Run details', 'Подробности запуска')}</summary>
                        <code>{a.run_id}</code>
                      </details>
                    )}
                    {a.reconciliation && (
                      <p role="status">
                        {localize('Verification', 'Сверка:')}{' '}
                        {reconciliationMessages[a.reconciliation.outcome] || reconciliationMessages.unavailable}{' '}
                        {localize('Checked', 'Проверено:')}{' '}
                        {exactTime(new Date(a.reconciliation.checked_at * 1000).toISOString())}
                      </p>
                    )}
                    {(a.error === 'IMPORT_UNCONFIRMED' || a.error === 'RUN_INTERRUPTED') && (
                      <button
                        disabled={busy || !!a.lifecycle_pending || a.deleted}
                        onClick={() => void configure(a.account, 'reconcile', {})}
                      >
                        {localize('Verify import', 'Проверить результат импорта')}
                      </button>
                    )}
                    {!!a.baseline_history?.length && (
                      <details>
                        <summary>{localize('Baseline history', 'История принятия текущего состояния')}</summary>
                        {a.baseline_history.map((h, i) => (
                          <p key={i}>
                            {localize('Run', 'Запуск')} {h.run_id}
                            {localize(
                              '· outcome unknown. Baseline accepted',
                              ': результат остаётся неизвестным. Текущее состояние принято',
                            )}{' '}
                            {exactTime(new Date(h.accepted_at * 1000).toISOString())}.
                          </p>
                        ))}
                      </details>
                    )}
                    {a.finished_at && (
                      <small>
                        {localize('Last attempt', 'Последняя попытка:')}{' '}
                        <time dateTime={new Date(a.finished_at * 1000).toISOString()}>
                          {exactTime(new Date(a.finished_at * 1000).toISOString())}
                        </time>
                      </small>
                    )}
                    <div className="actions">
                      <button
                        disabled={
                          busy ||
                          a.enabled === false ||
                          a.deleted ||
                          !!a.lifecycle_pending ||
                          a.error === 'IMPORT_UNCONFIRMED' ||
                          a.error === 'RUN_INTERRUPTED' ||
                          a.status === 'running' ||
                          !resource.data?.import_ready
                        }
                        onClick={() => {
                          setSelected(a.account);
                          void collect(a.account);
                        }}
                      >
                        {a.status === 'running'
                          ? localize('Collecting…', 'Сбор выполняется…')
                          : localize('Collect and update', 'Собрать и обновить')}
                      </button>
                      <a href={a.url} target="_blank" rel="noreferrer">
                        {localize('Resources in NetBox ↗', 'Ресурсы в NetBox ↗')}
                      </a>
                    </div>
                    {focused && (
                      <button
                        type="button"
                        className="plain"
                        disabled={busy || form}
                        onClick={() => setTab('schedule')}
                      >
                        {localize('Schedule ›', 'Расписание ›')}
                      </button>
                    )}
                    <p>
                      {a.deleted
                        ? localize(
                            'Deletion marker retained for replay protection.',
                            'Сохранён только маркер удаления для защиты от повторной записи.',
                          )
                        : a.enabled === false
                          ? localize(
                              'Account disabled. Resources retained.',
                              'Аккаунт отключён. Ресурсы сохранены.',
                            )
                          : a.next_run
                            ? localize('Next run ', 'Следующий запуск:') +
                              exactTime(new Date(a.next_run * 1000).toISOString())
                            : localize('No automatic runs scheduled.', 'Автоматический запуск не назначен.')}
                    </p>
                  </>
                )}
                {(!focused || tab === 'connection') && (
                  <>
                    <button
                      disabled={busy || a.deleted || !!a.lifecycle_pending}
                      onClick={() => void configure(a.account, 'enabled', { enabled: a.enabled === false })}
                    >
                      {a.enabled === false
                        ? localize('Enable account', 'Включить аккаунт')
                        : localize('Disable account', 'Отключить аккаунт')}
                    </button>
                    <p className="muted">
                      {localize(
                        'New runs will stop. Any current write will finish.',
                        'Отключение запрещает новые запуски. Уже начатая запись в NetBox завершается.',
                      )}
                    </p>
                  </>
                )}
                {(!focused || tab === 'schedule') && (
                  <div className="account-schedule">
                    {' '}
                    {!a.deleted && (
                      <SelectelSchedule
                        expanded={!!focused}
                        key={a.account + JSON.stringify(a.schedule)}
                        value={a.schedule}
                        disabled={busy || !!a.lifecycle_pending}
                        save={(schedule) => configure(a.account, 'schedule', { schedule })}
                      />
                    )}
                  </div>
                )}
                {(a.error === 'IMPORT_UNCONFIRMED' || a.error === 'RUN_INTERRUPTED') && a.run_id && (
                  <SelectelBaseline
                    key={a.run_id}
                    account={a.account}
                    runId={a.run_id}
                    disabled={a.enabled === false}
                    pending={!!a.lifecycle_pending}
                    busy={busy}
                    request={request}
                    refresh={resource.refresh}
                  />
                )}
                {(!focused || tab === 'connection') && (
                  <>
                    <SelectelLifecycle
                      key={a.connection_generation}
                      account={a.account}
                      disabled={a.enabled === false}
                      uncertainRun={
                        a.error === 'IMPORT_UNCONFIRMED' || a.error === 'RUN_INTERRUPTED' ? a.run_id : undefined
                      }
                      pending={a.lifecycle_pending}
                      busy={busy}
                      request={request}
                      refresh={resource.refresh}
                    />
                    <details open={a.needs_credentials && !a.deleted ? true : undefined}>
                      <summary>{localize('Access', 'Доступ')}</summary>
                      <p>
                        {localize('Service user', 'Сервисный пользователь:')}{' '}
                        {a.username || localize('Not set', 'Не указан')}
                      </p>
                      <button
                        disabled={busy || a.deleted || !!a.lifecycle_pending}
                        onClick={() => {
                          setSelected(a.account);
                          setConnectId(crypto.randomUUID());
                          setConnectionGeneration(a.connection_generation ?? null);
                          setDraft({ account: a.account, name: a.name, username: a.username || '', password: '' });
                          setForm(true);
                        }}
                      >
                        {a.needs_credentials
                          ? localize('Set access and start collection', 'Указать доступ и запустить сбор')
                          : localize('Edit access', 'Изменить доступ')}
                      </button>
                    </details>
                  </>
                )}
              </section>
            ))}
          </div>
          {resource.data && visibleAccounts.length === 0 && (
            <p>
              {localize(
                'Connecting starts the first collection and import.',
                'Подключите аккаунт: первый сбор и импорт начнутся после сохранения доступа.',
              )}
            </p>
          )}
          {account && (!focused || tab === 'overview') && (
            <section className="panel" id="selectel-account-detail">
              <h2>{localize('Resources', 'Ресурсы')}</h2>
              {account.summary ? (
                <>
                  <dl className="selectel-summary">
                    <div>
                      <dt>{localize('Projects', 'Проектов')}</dt>
                      <dd>{account.summary.projects ?? '—'}</dd>
                    </div>
                    <div>
                      <dt>{localize('Servers', 'Серверов')}</dt>
                      <dd>{account.summary.servers}</dd>
                    </div>
                    <div>
                      <dt>{localize('Linked to NetBox', 'Связано с NetBox')}</dt>
                      <dd>{account.summary.matched}</dd>
                    </div>
                    <div>
                      <dt>{localize('To review', 'Без подтверждённой связи')}</dt>
                      <dd>{account.summary.unmatched}</dd>
                    </div>
                  </dl>
                  {account.summary.native_mode === 'registry_only' && (
                    <p role="status">
                      {localize(
                        'Registry only. Native creation is off in NetBox.',
                        'Данные собраны в реестр. Автоматическое создание обычных карточек NetBox не включено на сервере NetBox.',
                      )}
                    </p>
                  )}
                  {!!account.summary.placement_pending?.length && (
                    <p role="alert">
                      {localize('For', 'Для')} {account.summary.placement_pending.length}{' '}
                      {localize(
                        'resources the site conflicts with existing placement. Check placement in NetBox.',
                        'ресурсов площадка Selectel конфликтует с текущим размещением кластера, стойки или хоста. Сведения провайдера сохранены; размещение связанных объектов нужно проверить в NetBox.',
                      )}
                    </p>
                  )}
                  {account.summary.native_mode === 'automatic' && (
                    <p>
                      {localize('Created', 'Создано карточек:')} {account.summary.native_created}
                      {localize('· Linked', '. Связано с существующими:')} {account.summary.native_adopted}
                      {localize('· To review', '. Требуют проверки:')} {account.summary.native_blocked}.{' '}
                      <a href={account.url} target="_blank" rel="noreferrer">
                        {localize('Review matches in NetBox ↗', 'Проверить ресурсы и кандидатов в NetBox ↗')}
                      </a>
                    </p>
                  )}
                  {!focused && (
                    <ProductObservations products={account.summary.products ?? []} key={account.account} />
                  )}
                  {account.reconciliation?.outcome === 'committed' && (
                    <p>
                      {localize(
                        'The receipt confirms import but does not include category coverage.',
                        'Квитанция подтверждает импорт, но не содержит отчёта о полноте категорий.',
                      )}
                    </p>
                  )}
                  <p className="muted">
                    {localize(
                      'Counts can overlap. Unavailable categories may contain resources.',
                      'Счётчики категорий не складываются в число уникальных ресурсов. Недоступная категория не означает отсутствие ресурсов.',
                    )}
                  </p>
                </>
              ) : (
                <p>
                  {account.status === 'configured'
                    ? localize(
                        'Category results appear after the first collection.',
                        'После первого сбора здесь появится результат по категориям.',
                      )
                    : account.status === 'running'
                      ? localize('Waiting for the current collection.', 'Ожидаем результат текущего сбора.')
                      : localize(
                          'No category report. Check saved resources in NetBox.',
                          'Подробный результат по категориям не получен. Проверьте сохранённые ресурсы в NetBox.',
                        )}
                </p>
              )}
            </section>
          )}
        </div>
      )}
      {focused && tab === 'resources' && (
        <section className="panel">
          <ProductObservations products={focused.summary?.products ?? []} />
          <a href={focused.url} target="_blank" rel="noreferrer">
            {localize('Resources in NetBox ↗', 'Ресурсы в NetBox ↗')}
          </a>
        </section>
      )}
      <details className="workspace-note">
        <summary>{localize('How Selectel updates work', 'Как обновляются данные Selectel')}</summary>
        <p>
          {localize(
            'Collect and update imports the registry immediately. Native mode may create or link records after Guard checks. Management addresses and network assignments are preserved. Check category coverage and unresolved links separately. Account schedules start at one day.',
            'Кнопка «Собрать и обновить» запускает сбор и импорт реестра. Если на NetBox включён native-режим, импорт также создаёт или связывает карточки по проверкам Guard. Отдельного просмотра плана перед этой кнопкой пока нет. Адреса управления и сетевые назначения сохраняются. Подтверждение импорта не доказывает полноту аккаунта: проверьте результаты категорий и неподтверждённые связи. Расписание настраивается отдельно для каждого аккаунта, с интервалом от одного дня.',
          )}
        </p>
      </details>
    </main>
  );
}

function ProductObservations({ products: raw }: { products: Product[] }) {
  const products = raw.map(coverage);
  const [selected, setSelected] = useState('');
  const [search, setSearch] = useState('');
  const current = products.find((product) => product.product === selected);
  const query = search.trim().toLowerCase();
  const rows = (current ? [current] : products)
    .flatMap((product) => {
      const counts = Object.entries(product.observations_by_collection ?? {});
      return (counts.length ? counts : [['—', null] as const]).map(([collection, count]) => ({
        product,
        collection: collectionName(collection),
        count,
      }));
    })
    .filter(({ product, collection }) =>
      [product.title, product.state_label, collection].join(' ').toLowerCase().includes(query),
    );
  return (
    <>
      <h3>{localize('Resource categories', 'Наблюдения по категориям')}</h3>
      <div className="list-tools">
        <label>
          {localize('Category', 'Категория')}
          <select value={selected} onChange={(e) => setSelected(e.target.value)}>
            <option value="">{localize('All', 'Все')}</option>
            {products.map((product) => (
              <option key={product.product} value={product.product}>
                {product.title}
              </option>
            ))}
          </select>
        </label>
        <input
          type="search"
          aria-label={localize('Search categories', 'Поиск по категориям')}
          placeholder={localize('Find a category or list', 'Найти категорию или список')}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      </div>
      <div
        className="scroll-region observations"
        tabIndex={0}
        role="region"
        aria-label={localize('Category results', 'Результаты по категориям')}
      >
        <table>
          <thead>
            <tr>
              <th>{localize('Category', 'Категория')}</th>
              <th>{localize('Result', 'Результат')}</th>
              <th>{localize('Observations', 'Наблюдений в списках')}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ product, collection, count }) => (
              <tr key={JSON.stringify([product.product, collection])}>
                <th scope="row">
                  {product.title}
                  <small>{collection}</small>
                </th>
                <td>{product.state_label}</td>
                <td>{count ?? '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {!rows.length && (
          <p>
            {products.length
              ? localize('No matches', 'Ничего не найдено')
              : localize('No category data', 'Нет сведений по категориям')}
          </p>
        )}
      </div>
    </>
  );
}

export function saveAccountSchedule(account: string, schedule: ProviderSchedule, signal: AbortSignal) {
  return request('/' + account + '/schedule', { schedule }, signal);
}

function AccountStatus({ account }: { account: Account }) {
  const status = cloudState(account, localize);
  return (
    <>
      <p>
        <span className={'badge badge-' + status.level}>{status.state}</span>
      </p>
      {status.reason && status.level === 'warning' && <p>{status.reason}</p>}
      {account.status === 'baseline_accepted' && (
        <p>
          {localize(
            'Baseline accepted. Previous outcome unknown',
            'Текущее состояние принято; старый результат неизвестен',
          )}
        </p>
      )}
    </>
  );
}
