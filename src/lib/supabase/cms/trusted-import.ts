import 'server-only';

import { createClient } from '@supabase/supabase-js';
import { getAdminAuthorization } from '@/lib/supabase/admin-auth';

/** A service client is available only after verifying a staging owner session. */
export async function getTrustedStagingImportClient() {
  if (process.env.KDEALS_IMPORT_EXECUTION !== 'staging' || process.env.NEXT_PUBLIC_SUPABASE_URL !== 'https://ncjtivoghlbbqlkfxrzs.supabase.co') throw new Error('Trusted import is available only for the approved staging project.');
  const auth = await getAdminAuthorization();
  if (auth.status !== 'authorized' || auth.role !== 'owner') throw new Error('An active owner session is required.');
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!key || /[<>]/.test(key)) throw new Error('Trusted staging import is not configured.');
  const client = createClient('https://ncjtivoghlbbqlkfxrzs.supabase.co', key, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
  const { data: version, error } = await client.rpc('trusted_import_boundary_version');
  if (error || version !== 1) throw new Error('The trusted import security migration is not installed; no import writes were attempted.');
  return { ownerId: auth.userId, client };
}
