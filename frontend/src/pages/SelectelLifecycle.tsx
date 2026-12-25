import { localize } from '../ui/localize.ts';
import { useState } from 'react';
type Row = { model: string; id: number; name: string; url: string; provider_key?: string; reason?: string };
type Pending = { operation: string; key?: string | null; fingerprint: string };
type Plan = Pending & {
  delete: Row[];
  retain: Row[];
  bindings?: Row[];
  blockers: { reason: string; name?: string; model?: string; id?: number; url?: string }[];
  remove_registry?: boolean;
};
const reasons: Record<string, string> = {
  get legacy_ipam_provenance_required() {
    return localize(
      'Existing IPAM ownership is unclear. Deletion blocked to protect addresses and links.',
      'В аккаунте есть прежние IPAM-объекты без подтверждённого происхождения. Удаление аккаунта остановлено, чтобы не потерять существующие IP и сетевые связи.',
    );
  },
  get foreign_dependencies_or_sync_source() {
    return localize(
      'Another source uses this object. Review dependencies.',
      'Удаляемый объект используется другим источником или имеет зависимые объекты. Требуется проверка связей администратором.',
    );
  },
  get provider_network_links_present() {
    return localize(
      'Review managed Selectel network links before detaching.',
      'Есть управляемые сетевые связи Selectel. Их нужно отдельно проверить перед отсоединением.',
    );
  },
  get creation_identity_changed() {
    return localize(
      'Record replaced since creation. Contact an administrator.',
      'Карточка заменена после создания. Требуется проверка администратора.',
    );
  },
  get binding_target_changed() {
    return localize(
      'Linked record changed or removed. Contact an administrator.',
      'Связанная карточка изменилась или удалена. Требуется проверка администратора.',
    );
  },
  get unsupported_owned_model() {
    return localize(
      'Deletion unsupported for this object type.',
      'Для этого типа объекта удаление пока не поддерживается.',
    );
  },
};
export function SelectelLifecycle({
  account,
  disabled,
  uncertainRun,
  pending,
  busy,
  request,
  refresh,
}: {
  account: string;
  disabled: boolean;
  uncertainRun?: string;
  pending?: Pending;
  busy: boolean;
  request: (path: string, body: unknown) => Promise<unknown>;
  refresh: () => void;
}) {
  const [plan, setPlan] = useState<Plan | null>(null),
    [waiting, setWaiting] = useState(false),
    [error, setError] = useState(''),
    [confirm, setConfirm] = useState(false);
  async function review(operation: string, key?: string) {
    setWaiting(true);
    setError('');
    setConfirm(false);
    try {
      if (operation === 'delete' && !disabled) await request('/' + account + '/enabled', { enabled: false });
      setPlan((await request('/' + account + '/lifecycle-review', { operation, key: key ?? null })) as Plan);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setWaiting(false);
      refresh();
    }
  }
  async function execute(value: Pending) {
    setWaiting(true);
    setError('');
    try {
      await request('/' + account + '/lifecycle-execute', {
        operation: value.operation,
        key: value.key ?? null,
        fingerprint: value.fingerprint,
        confirmed: true,
      });
      setPlan(null);
      setConfirm(false);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setWaiting(false);
      refresh();
    }
  }
  return (
    <details>
      <summary>{localize('Detach and delete', 'Отсоединение и удаление')}</summary>
      {error && <p role="alert">{error}</p>}
      {!disabled && (
        <p>
          {localize(
            'Preparing deletion disables new runs for this account.',
            'При подготовке удаления новые запуски аккаунта будут отключены.',
          )}
        </p>
      )}
      {pending ? (
        <>
          <p role="alert">
            {localize(
              'Previous outcome unknown. Account disabled. Check the same operation.',
              'Результат предыдущего решения не подтверждён. Аккаунт остаётся отключённым. Проверьте результат той же операции.',
            )}
          </p>
          <button disabled={busy || waiting} onClick={() => void execute(pending)}>
            {localize('Check operation result', 'Проверить результат операции')}
          </button>
        </>
      ) : (
        <button disabled={busy || waiting} onClick={() => void review('delete', uncertainRun)}>
          {localize('Delete account', 'Удалить аккаунт')}
        </button>
      )}
      {plan && !pending && (
        <section aria-label={localize('Account change plan', 'План изменения аккаунта')}>
          <p>
            {plan.operation === 'activate'
              ? localize(
                  'You can reconnect after confirmation.',
                  'После подтверждения можно заново указать доступ к аккаунту.',
                )
              : plan.operation === 'detach'
                ? localize(
                    'The record, its IP and other links stay. Automatic matching stops.',
                    'Карточка, её IP и связи других источников сохранятся. Автоматическое сопоставление этого ресурса будет отключено.',
                  )
                : localize(
                    'Deletes objects created by this account and its entire registry, including servers, DNS and storage. Existing records stay. Selectel links, credentials and schedule are removed.',
                    'Удаляются созданные этим аккаунтом объекты и весь реестр аккаунта: серверы, DNS и объектное хранилище. Ранее существовавшие карточки сохраняются, сведения Selectel отсоединяются. Пароль и расписание аккаунта удаляются.',
                  )}
          </p>
          {plan.operation === 'delete' && (
            <p>
              {localize('Imported objects to delete', 'Будут удалены объекты импорта:')} {plan.delete.length}
              {localize(
                '· Existing objects to unlink',
                '. Сведения и привязки Selectel будут сняты с ранее существовавших объектов:',
              )}{' '}
              {plan.retain.length}
              {localize(
                '. Their records and IPs remain. This action cannot be undone.',
                '. Их карточки и собственные IP сохранятся. Действие нельзя отменить.',
              )}
            </p>
          )}
          {plan.operation === 'delete' && plan.key && (
            <p>
              {localize(
                'The old import outcome stays unknown. Deletion retires this run and only removes objects with verified ownership.',
                'Результат старого импорта останется неизвестным. При удалении этот запуск будет закрыт для повторной записи. Удаление выполняется по текущим ресурсам и подтверждённому происхождению объектов.',
              )}
            </p>
          )}
          {plan.blockers.length > 0 && (
            <div role="alert">
              <strong>{localize('Deletion blocked', 'Удаление пока невозможно')}</strong>
              <p>
                {localize(
                  'Resolve these issues first. Nothing was deleted.',
                  'Нужно устранить препятствия. Ничего не удалено.',
                )}
              </p>
              {[...new Set(plan.blockers.map((b) => b.reason))].map((reason) => (
                <p key={reason}>
                  {reasons[reason] || localize('Check dependencies.', 'Требуется проверка зависимостей.')}{' '}
                  {localize('Objects', 'Объектов:')} {plan.blockers.filter((b) => b.reason === reason).length}.
                </p>
              ))}
              <details>
                <summary>{localize('Show blockers', 'Показать препятствия')}</summary>
                <ul>
                  {plan.blockers.map((b, i) => (
                    <li key={i}>
                      {b.url ? (
                        <a href={b.url}>{b.name || `${b.model} #${b.id}`}</a>
                      ) : (
                        b.name || `${b.model || localize('Object', 'Объект')} ${b.id || ''}`
                      )}
                    </li>
                  ))}
                </ul>
              </details>
            </div>
          )}
          {plan.operation === 'delete' && plan.bindings?.some((r) => r.provider_key) ? (
            <details>
              <summary>
                {localize('Detach a single resource without deletion', 'Отсоединить отдельный ресурс без удаления')}
              </summary>
              <p>
                {localize(
                  'This keeps the record. It is optional when deleting the account.',
                  'Это отдельное действие: карточка останется в NetBox. Для удаления всего аккаунта оно не требуется.',
                )}
              </p>
              <ul>
                {plan.bindings
                  .filter((r) => r.provider_key)
                  .map((r) => (
                    <li key={r.provider_key}>
                      {r.name}{' '}
                      <button disabled={waiting || busy} onClick={() => void review('detach', r.provider_key)}>
                        {localize('Review detachment', 'Проверить отсоединение')}
                      </button>
                    </li>
                  ))}
              </ul>
            </details>
          ) : null}
          <label>
            <input type="checkbox" checked={confirm} onChange={(e) => setConfirm(e.target.checked)} />
            {localize('I understand the consequences and confirm', 'Я понимаю последствия и подтверждаю')}{' '}
            {plan.operation === 'delete'
              ? localize(
                  'deletion of the account and its imported resources',
                  'удаление аккаунта и его импортированных ресурсов',
                )
              : plan.operation === 'detach'
                ? localize('detachment', 'отсоединение')
                : localize('reconnection', 'повторное подключение')}
            .
          </label>
          <button
            disabled={!disabled || !confirm || plan.blockers.length > 0 || waiting || busy}
            onClick={() => void execute(plan)}
          >
            {plan.operation === 'delete'
              ? localize('Confirm account deletion', 'Подтвердить удаление аккаунта')
              : localize('Apply reviewed plan', 'Применить проверенный план')}
          </button>
        </section>
      )}
    </details>
  );
}
