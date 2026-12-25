import { usePermission } from '../AuthGate';
import { fetchAccounts } from '../pages/SelectelPage';
import { createContext, useCallback, useContext, type ReactNode } from 'react';
import { useLocation } from 'react-router-dom';
import { fetchDiagnostics } from '../api/diagnostics';
import { useResource } from './useResource';
import { useLanguage } from './language';
import { exactTime } from './format';
import { attention, diagnosticsUsable } from './operations';

type DiagnosticResource = ReturnType<typeof useResource<Awaited<ReturnType<typeof fetchDiagnostics>>>>;
import { fetchPfSense } from '../api/pfsense';
import { cloudState, needsReview } from './providerState';
const Pf = createContext<ReturnType<typeof useResource<Awaited<ReturnType<typeof fetchPfSense>>>> | null>(null);
export function usePf() {
  const resource = useContext(Pf);
  if (!resource) throw Error('Missing workspace');
  return resource;
}
type CloudResource = ReturnType<typeof useResource<Awaited<ReturnType<typeof fetchAccounts>>>>;
const Cloud = createContext<CloudResource | null>(null);
export function useCloud() {
  const data = useContext(Cloud);
  if (!data) throw Error('Missing workspace');
  return data;
}
const Snapshot = createContext<DiagnosticResource | null>(null);
export function useSnapshot() {
  const snapshot = useContext(Snapshot);
  if (!snapshot) throw new Error('Missing workspace');
  return snapshot;
}
export function Workspace({ children }: { children: ReactNode }) {
  const { pathname } = useLocation();
  const load = useCallback((signal: AbortSignal) => fetchDiagnostics(signal), [pathname]);
  const diagnostics = useResource(load);
  const canRead = usePermission('source.read');
  const pf = useResource(
    useCallback(
      (signal: AbortSignal) => {
        if (
          !canRead ||
          !['/', '/sources', '/runs', '/sources/pfsense'].includes(pathname.replace(/\/$/, '') || '/')
        )
          return Promise.resolve({ items: [], count: 0 });
        return fetchPfSense(signal);
      },
      [canRead, pathname],
    ),
  );
  const allowed = usePermission('bootstrap.manage');
  const cloud = useResource(
    useCallback(
      (signal: AbortSignal) => {
        if (!allowed || !['/', '/sources', '/runs'].includes(pathname.replace(/\/$/, '') || '/'))
          return Promise.resolve({ items: [], import_ready: false });
        return fetchAccounts(signal);
      },
      [allowed, pathname],
    ),
  );
  return (
    <Pf.Provider value={pf}>
      <Cloud.Provider value={cloud}>
        <Snapshot.Provider value={diagnostics}>{children}</Snapshot.Provider>
      </Cloud.Provider>
    </Pf.Provider>
  );
}
export function ProblemCount() {
  const { data, error } = useSnapshot();
  const cloud = useCloud();
  const pf = usePf();
  if (
    pf.loading ||
    cloud.loading ||
    pf.error ||
    cloud.error ||
    error ||
    !diagnosticsUsable(data) ||
    pf.data?.items.some((v) => !v.connection?.status || v.connection.status === 'UNAVAILABLE')
  )
    return null;
  const providers =
    (cloud.error
      ? 0
      : (cloud.data?.items?.filter((a) => needsReview(cloudState(a, (en) => en).level)).length ?? 0)) +
    (pf.error ? 0 : (pf.data?.items.filter((v) => v.connection?.status === 'ATTENTION').length ?? 0));
  const count =
    providers + (!error && diagnosticsUsable(data) ? data!.sources.filter((row) => attention(row)).length : 0);
  return count ? (
    <b className="nav-count" aria-hidden="true">
      {count}
    </b>
  ) : null;
}
export function MoscowTime({ value, date = true }: { value?: string | null; date?: boolean }) {
  const [language] = useLanguage();
  if (!value || !Number.isFinite(Date.parse(value))) return <>—</>;
  const d = new Date(value),
    zone = 'Europe/Moscow';
  return (
    <time dateTime={value} title={exactTime(value)}>
      {date &&
        d.toLocaleDateString(language, { timeZone: zone, day: '2-digit', month: '2-digit', year: 'numeric' }) +
          ' · '}
      {d.toLocaleTimeString(language, { timeZone: zone, hour: '2-digit', minute: '2-digit', hour12: false })}{' '}
      {language === 'ru' ? 'МСК' : 'MSK'}
    </time>
  );
}
export function Search({
  label,
  placeholder,
  value,
  change,
}: {
  label: string;
  placeholder?: string;
  value: string;
  change: (v: string) => void;
}) {
  return (
    <label className="rc-search">
      <svg
        viewBox="0 0 24 24"
        width="18"
        height="18"
        aria-hidden="true"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.7"
      >
        <circle cx="10" cy="10" r="7.5" />
        <path d="m16 16 6 6" />
      </svg>
      <input
        type="search"
        aria-label={label}
        placeholder={placeholder || label}
        value={value}
        onChange={(event) => change(event.target.value)}
      />
    </label>
  );
}
