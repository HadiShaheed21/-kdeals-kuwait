import { sha256CanonicalJson } from './normalized-payload';

export interface StagedMediaPlan {
  legacy_media_id: string;
  media_asset_id: string;
  storage_bucket: string;
  storage_path: string;
  sha256: string;
  byte_size: number;
}

/** A lost RPC response is recoverable only when the owned batch confirms commit. */
export function recoverAppliedBatch(batch: { status: string; records_imported: number | null; owner_user_id: string | null } | null, ownerId: string): { status: string; recordsImported: number } | null {
  if (!batch || batch.owner_user_id !== ownerId || (batch.status !== 'reconciling' && batch.status !== 'completed')) return null;
  return { status: batch.status, recordsImported: Number(batch.records_imported ?? 0) };
}

/** Checks the persisted payload and every media plan before verification. */
export async function assertStagedIntegrity(payload: unknown, expectedHash: string, plans: StagedMediaPlan[]): Promise<void> {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload) || !/^[a-f0-9]{64}$/.test(expectedHash)) throw new Error('Invalid staged payload or checksum.');
  if (await sha256CanonicalJson(payload) !== expectedHash) throw new Error('The staged payload checksum does not match.');
  const media = (payload as { media_assets?: unknown }).media_assets;
  if (!Array.isArray(media) || media.length !== plans.length) throw new Error('Staged media and upload plan counts differ.');
  const ids = new Set<string>();
  for (const entry of media) {
    if (!entry || typeof entry !== 'object') throw new Error('Invalid staged media.');
    const row = entry as Record<string, unknown>;
    const plan = plans.find((item) => item.legacy_media_id === row.legacy_id);
    if (!plan || ids.has(plan.legacy_media_id) || plan.media_asset_id !== row.id || plan.storage_bucket !== row.storage_bucket || plan.storage_path !== row.storage_path || plan.sha256 !== row.sha256 || Number(plan.byte_size) !== row.byte_size) throw new Error('Staged media does not match the approved upload plan.');
    ids.add(plan.legacy_media_id);
  }
}
