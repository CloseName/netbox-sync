import { Link, Navigate, useLocation } from 'react-router-dom';
import { ProviderIcon } from '../ui/ProviderIcon';
import { usePf } from '../ui/Workspace';
import { RefreshControl } from '../ui/RefreshControl';
import { useLanguage } from '../ui/language';
import { PfSenseConnect } from '../components/PfSenseConnect';

export function PfSensePage() {
  const resource = usePf(),
    [language] = useLanguage();
  const { hash, state } = useLocation();
  const list = '/sources?provider=pfsense';
  if (!hash) return <Navigate replace to={list} />;
  const selected = resource.data?.items.find((vm) => hash === '#vm-' + vm.id);
  return (
    <main className="pf-workspace">
      <Link to={typeof state?.from === 'string' && /^\/(?:sources|runs)(?:\?|$)/.test(state.from) ? state.from : list}>← {state?.bySource !== undefined ? (language === 'ru' ? 'К запускам' : 'Back to runs') : 'pfSense'}</Link>
      {selected ? (
        <>
          <h1 className="provider-name">
            <ProviderIcon provider="pfsense" />
            {selected.name}
          </h1>
          <PfSenseConnect key={selected.id} vm={selected} />
        </>
      ) : resource.loading ? (
        <p role="status">…</p>
      ) : (
        <p role="alert">
          {language === 'ru' ? 'ВМ недоступна' : 'VM unavailable'}{' '}
          <RefreshControl loading={resource.loading} refresh={resource.refresh} />
        </p>
      )}
    </main>
  );
}
