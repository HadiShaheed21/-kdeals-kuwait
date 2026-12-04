'use client';

import { useEffect, useState } from 'react';
import { localAdminRepository, type AdminStoreData } from '@/lib/admin-repository';
import { getRemoteCmsMode, loadRemoteAdminStore } from '@/app/admin/cms-actions';

/** Load one explicit data source; a failed remote load never falls back silently. */
export function useAdminWebsiteStore() {
  const [store, setStore] = useState<AdminStoreData | null>(null);
  const [mode, setMode] = useState<'loading' | 'local' | 'remote' | 'error'>('loading');
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const remote = await getRemoteCmsMode();
        const data = remote ? await loadRemoteAdminStore() : localAdminRepository.read();
        if (active) { setStore(data); setMode(remote ? 'remote' : 'local'); }
      } catch (reason) {
        if (active) { setError(reason instanceof Error ? reason.message : 'Could not load CMS data.'); setMode('error'); }
      }
    })();
    return () => { active = false; };
  }, []);
  const refresh = async () => { if (mode === 'remote') setStore(await loadRemoteAdminStore()); else setStore(localAdminRepository.read()); };
  return { store, mode, error, refresh };
}
