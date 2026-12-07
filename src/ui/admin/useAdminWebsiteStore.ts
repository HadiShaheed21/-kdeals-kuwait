'use client';

import { useEffect, useState } from 'react';
import { localAdminRepository, type AdminStoreData } from '@/lib/admin-repository';
import { getProductionCmsRestrictions, getRemoteCmsMode, loadRemoteAdminStore } from '@/app/admin/cms-actions';

/** Load one explicit data source; a failed remote load never falls back silently. */
export function useAdminWebsiteStore() {
  const [store, setStore] = useState<AdminStoreData | null>(null);
  const [mode, setMode] = useState<'loading' | 'local' | 'remote' | 'error'>('loading');
  const [error, setError] = useState('');
  const [productionRestricted, setProductionRestricted] = useState(false);
  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const [remote, restricted] = await Promise.all([getRemoteCmsMode(), getProductionCmsRestrictions()]);
        const data = remote ? await loadRemoteAdminStore() : localAdminRepository.read();
        if (active) { setStore(data); setProductionRestricted(restricted); setMode(remote ? 'remote' : 'local'); }
      } catch (reason) {
        if (active) { setError(reason instanceof Error ? reason.message : 'Could not load CMS data.'); setMode('error'); }
      }
    })();
    return () => { active = false; };
  }, []);
  const refresh = async () => { if (mode === 'remote') setStore(await loadRemoteAdminStore()); else setStore(localAdminRepository.read()); };
  return { store, mode, error, refresh, productionRestricted };
}
