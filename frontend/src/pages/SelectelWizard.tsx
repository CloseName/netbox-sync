import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { useLanguage } from '../ui/language';
import { useResource } from '../ui/useResource';
import { connectionGeneration } from '../lib/selectelConnection';
import { fetchAccounts, request } from './SelectelPage';

export function SelectelWizard({
  busy,
  lock,
  dirty,
  done,
  cancel,
}: {
  busy: boolean;
  lock: (value: boolean) => void;
  dirty: (value: boolean) => void;
  done: (id: string) => void;
  cancel: () => void;
}) {
  const [lang] = useLanguage(),
    t = (en: string, ru: string) => (lang === 'ru' ? ru : en);
  const accounts = useResource(fetchAccounts);
  const [draft, setDraft] = useState({ name: '', account: '', username: '', password: '' });
  const [review, setReview] = useState(false),
    [error, setError] = useState('');
  const [id, setId] = useState(() => crypto.randomUUID());
  const existing = accounts.data?.items.find((a) => a.account === draft.account);
  const duplicate = existing && !existing.deleted && !existing.needs_credentials;
  const blocked =
    busy ||
    accounts.loading ||
    accounts.error ||
    !accounts.data?.import_ready ||
    duplicate ||
    !!(existing?.lifecycle_pending && existing.lifecycle_pending.operation !== 'activate');
  function field(key: keyof typeof draft) {
    return {
      value: draft[key],
      onChange: (e: React.ChangeEvent<HTMLInputElement>) => {
        const next = { ...draft, [key]: e.target.value };
        setDraft(next);
        dirty(Object.values(next).some(Boolean));
        setError('');
        if (key === 'account') setId(crypto.randomUUID());
      },
    };
  }
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (blocked) return;
    if (!review) {
      setReview(true);
      return;
    }
    lock(true);
    setError('');
    try {
      const generation = await connectionGeneration(existing, request);
      await request('/connect', { ...draft, request_id: id, connection_generation: generation });
      setDraft({ ...draft, password: '' });
      dirty(false);
      done(draft.account);
    } catch (e) {
      setError((e as Error).message);
      accounts.refresh();
    } finally {
      lock(false);
    }
  }
  return (
    <>
      <nav className="wizard-steps">
        {[t('Connection', 'Подключение'), t('Review', 'Проверка'), t('First import', 'Первый импорт')].map(
          (label, i) => (
            <button
              type="button"
              key={i}
              aria-current={Number(review) === i ? 'step' : undefined}
              disabled={busy || i > 0}
              onClick={() => setReview(false)}
            >
              <span>{i + 1}</span>
              {label}
            </button>
          ),
        )}
      </nav>
      <form className="panel cloud-form" onSubmit={submit}>
        <small>{t('Experimental integration', 'Экспериментальная интеграция')}</small>
        {!review ? (
          <fieldset disabled={busy}>
            <label>
              {t('Connection name', 'Название подключения')}
              <input required maxLength={128} {...field('name')} />
            </label>
            <label>
              {t('Account number', 'Номер аккаунта')}
              <input required pattern="[0-9]{1,20}" inputMode="numeric" {...field('account')} />
            </label>
            <label>
              {t('Service user', 'Сервисный пользователь')}
              <input required maxLength={128} autoComplete="off" {...field('username')} />
            </label>
            <label>
              {t('Password', 'Пароль')}
              <input required type="password" maxLength={1024} autoComplete="new-password" {...field('password')} />
            </label>
          </fieldset>
        ) : (
          <>
            <h2>{draft.name}</h2>
            <p>
              Selectel · № {draft.account} · {draft.username}
            </p>
          </>
        )}
        {duplicate && (
          <p role="alert">
            {t('Already connected.', 'Уже подключён.')}{' '}
            <Link to={'/sources/selectel#account-' + existing.account}>{t('Open account', 'Открыть аккаунт')}</Link>
          </p>
        )}
        {error && <p role="alert">{error}</p>}
        {accounts.error && (
          <p role="alert">
            {t('Accounts unavailable', 'Аккаунты недоступны')}{' '}
            <button type="button" onClick={accounts.refresh}>
              {t('Retry', 'Повторить')}
            </button>
          </p>
        )}
        {accounts.data && !accounts.data.import_ready && (
          <p role="alert">
            {t('Check NetBox import permissions and Guard.', 'Проверь права импортёра NetBox и версию Guard.')}
          </p>
        )}
        <p>
          {review
            ? t(
                'Connecting starts collection and writes to NetBox immediately. Verified matches are linked automatically. Scheduling stays off.',
                'Подключение сразу запустит сбор и запись в NetBox. Проверенные совпадения свяжутся автоматически. Расписание останется выключенным.',
              )
            : t(
                'Use a service user with read access to the required projects. Review the settings before importing.',
                'Укажи сервисного пользователя с правом чтения нужных проектов. Перед импортом проверь настройки.',
              )}
        </p>
        <div className="page-actions">
          <button type="button" disabled={busy} onClick={() => (review ? setReview(false) : cancel())}>
            {review ? t('Back', 'Назад') : t('Cancel', 'Отмена')}
          </button>
          <button className="primary" type="submit" disabled={!!blocked}>
            {busy ? '…' : review ? t('Connect and collect', 'Подключить и собрать') : t('Continue', 'Продолжить')}
          </button>
        </div>
      </form>
    </>
  );
}
