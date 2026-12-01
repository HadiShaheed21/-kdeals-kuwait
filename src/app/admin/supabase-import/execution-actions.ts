'use server';

import { preparePortableImport, type StorageUploadPlan } from '@/lib/cms-migration/import-plan';
import { createNormalizedImportPayload, sha256CanonicalJson } from '@/lib/cms-migration/normalized-payload';
import { validatePortableCmsExport, type PortableCmsExport } from '@/lib/cms-migration/portable';
import { validateExecutionPreflight, type ImportExecutionConfirmation } from '@/lib/cms-migration/import-executor';
import { verifyPlannedMediaBytes, requireOwnerImportExecutor } from '@/lib/supabase/cms/import-executor';
import { isStagingExecutionEnabled } from '@/lib/supabase/cms/import-apply';
import { createClient } from '@/lib/supabase/server';
import { getAdminAuthorization } from '@/lib/supabase/admin-auth';
import { assertStagedIntegrity, recoverAppliedBatch } from '@/lib/cms-migration/staged-integrity';
import { getTrustedStagingImportClient } from '@/lib/supabase/cms/trusted-import';

export interface StagingImportStart {
  batchId: string;
  storageUploads: StorageUploadPlan[];
}

function assertStagingExecution(): void {
  if (!isStagingExecutionEnabled()) throw new Error('Import execution is disabled outside the explicitly configured staging project.');
}

function mimeForStoragePath(path: string): StorageUploadPlan['mimeType'] {
  const extension = path.split('.').pop()?.toLowerCase();
  if (extension === 'jpg' || extension === 'jpeg') return 'image/jpeg';
  if (extension === 'png') return 'image/png';
  if (extension === 'webp') return 'image/webp';
  if (extension === 'pdf') return 'application/pdf';
  throw new Error('The planned media object has an unsupported extension.');
}

/**
 * Starts a staging batch without accepting media bytes. The browser uploads
 * objects directly through the authenticated owner Storage policy, avoiding
 * oversized Server Action payloads and keeping private paths owner-only.
 */
export async function startStagingImportAction(
  input: { exportText: string },
  expectedFingerprint: string,
  confirmation: ImportExecutionConfirmation,
): Promise<StagingImportStart> {
  assertStagingExecution();
  await requireOwnerImportExecutor();
  const { exportText } = input;
  let source: PortableCmsExport;
  try { source = JSON.parse(exportText) as PortableCmsExport; } catch { throw new Error('The portable export is not valid JSON.'); }
  const validation = await validatePortableCmsExport(source);
  if (!validation.valid) throw new Error('The portable export failed validation.');
  const prepared = await preparePortableImport(exportText);
  const manifest = prepared.manifest;
  if (!manifest || manifest.sourceFingerprint !== expectedFingerprint) throw new Error('The export fingerprint does not match the reviewed file.');
  validateExecutionPreflight(manifest, confirmation);
  const payload = await createNormalizedImportPayload(source, manifest);
  const { client, ownerId } = await getTrustedStagingImportClient();
  const { data: reserved, error: reserveError } = await client.rpc('trusted_reserve_cms_import', {
    p_owner: ownerId,
    p_source_name: 'stage4-portable-export',
    p_fingerprint: manifest.sourceFingerprint,
    p_manifest: manifest.sourceFingerprint,
    p_ack: confirmation.acknowledgedWarningKeys,
  });
  if (reserveError || !reserved) throw new Error('Could not reserve the import batch.');
  const batch = reserved as { id: string; status: string };
  if (batch.status === 'completed') return { batchId: batch.id, storageUploads: [] };
  if (batch.status === 'reconciling' || batch.status === 'applying') throw new Error('The batch has already reached apply or reconciliation; inspect it before retrying.');

  const { error: stageError } = await client.rpc('trusted_stage_cms_import', {
    p_owner: ownerId,
    p_batch: batch.id,
    p_payload: payload,
    p_sha256: await sha256CanonicalJson(payload),
  });
  if (stageError) throw new Error('Could not stage the normalized import payload.');
  if (manifest.storageUploads.length) {
    const { error: mediaPlanError } = await client.from('import_batch_media').upsert(manifest.storageUploads.map((plan) => ({
      batch_id: batch.id,
      media_asset_id: plan.mediaAssetId,
      legacy_media_id: plan.legacyMediaId,
      storage_bucket: plan.bucket,
      storage_path: plan.storagePath,
      sha256: plan.sha256,
      byte_size: plan.byteSize,
      upload_status: 'planned',
      error_message: null,
    })), { onConflict: 'batch_id,legacy_media_id' });
    if (mediaPlanError) throw new Error('Could not record the approved private-media plan.');
  }
  return { batchId: batch.id, storageUploads: manifest.storageUploads };
}

/**
 * Runs only after the owner browser has uploaded each approved object. The
 * server downloads every object under the same authenticated RLS identity,
 * rechecks magic bytes, size, and SHA-256, then invokes the draft-only RPC.
 */
export async function verifyAndApplyStagingImportAction(batchId: string): Promise<{ status: string; recordsImported: number }> {
  assertStagingExecution();
  await requireOwnerImportExecutor();
  if (!/^[0-9a-f-]{36}$/i.test(batchId)) throw new Error('Invalid import batch identifier.');
  const client = await createClient();
  const auth = await getAdminAuthorization();
  if (auth.status !== 'authorized' || auth.role !== 'owner') throw new Error('An active owner session is required.');
  const trusted = await getTrustedStagingImportClient();
  if (trusted.ownerId !== auth.userId) throw new Error('Owner session changed.');
  const [{ data: batch, error: batchError }, { data: staged, error: stagedError }, { data: rows, error: rowsError }] = await Promise.all([
    client.from('import_batches').select('status,owner_user_id,records_imported').eq('id', batchId).maybeSingle(),
    client.from('import_batch_payloads').select('payload,payload_sha256').eq('batch_id', batchId).maybeSingle(),
    client.from('import_batch_media').select('*').eq('batch_id', batchId),
  ]);
  if (batchError || !batch || batch.owner_user_id !== auth.userId) throw new Error('Batch not found or not owned by the signed-in owner.');
  if (batch.status === 'completed' || batch.status === 'reconciling') return { status: batch.status, recordsImported: Number(batch.records_imported ?? 0) };
  if (stagedError || !staged || rowsError || !rows) throw new Error('Could not load the staged payload or import media plan.');
  await assertStagedIntegrity(staged.payload, staged.payload_sha256, rows);
  try {
    for (const row of rows) {
      const plan: StorageUploadPlan = {
        legacyMediaId: row.legacy_media_id,
        mediaAssetId: row.media_asset_id,
        bucket: row.storage_bucket,
        storagePath: row.storage_path,
        mimeType: mimeForStoragePath(row.storage_path),
        byteSize: row.byte_size,
        sha256: row.sha256,
        referencedBy: [],
      };
      const downloaded = await client.storage.from(row.storage_bucket).download(row.storage_path);
      if (downloaded.error || !downloaded.data) throw new Error(`Could not download planned media ${row.legacy_media_id}.`);
      const integrity = await verifyPlannedMediaBytes(plan, await downloaded.data.arrayBuffer());
      if (!integrity.valid) throw new Error(integrity.reason || `Media verification failed for ${row.legacy_media_id}.`);
      const { error: updateError } = await trusted.client.from('import_batch_media').update({ upload_status: 'verified', error_message: null }).eq('batch_id', batchId).eq('legacy_media_id', row.legacy_media_id);
      if (updateError) throw new Error(`Could not record verification for ${row.legacy_media_id}.`);
    }
    // Re-download immediately before apply, including rows that were already
    // marked verified by an earlier attempt. The database must additionally
    // enforce object immutability and protected verification records.
    for (const row of rows) {
      const downloaded = await client.storage.from(row.storage_bucket).download(row.storage_path);
      if (downloaded.error || !downloaded.data) throw new Error(`Could not recheck planned media ${row.legacy_media_id}.`);
      const plan: StorageUploadPlan = { legacyMediaId: row.legacy_media_id, mediaAssetId: row.media_asset_id, bucket: row.storage_bucket, storagePath: row.storage_path, mimeType: mimeForStoragePath(row.storage_path), byteSize: row.byte_size, sha256: row.sha256, referencedBy: [] };
      const integrity = await verifyPlannedMediaBytes(plan, await downloaded.data.arrayBuffer());
      if (!integrity.valid) throw new Error(`Media changed before apply: ${row.legacy_media_id}.`);
    }
    const { data: updatedBatch, error: statusError } = await trusted.client.from('import_batches').update({ status: 'media_uploaded', last_error: null }).eq('id', batchId).eq('owner_user_id', auth.userId).in('status', ['staged', 'media_uploaded', 'failed']).select('id').maybeSingle();
    if (statusError || !updatedBatch) throw new Error('Could not mark media upload completion; inspect batch state before retrying.');
    const { data, error } = await trusted.client.rpc('trusted_apply_cms_import', { p_owner: auth.userId, p_batch: batchId, p_payload_sha256: staged.payload_sha256 });
    if (error || !data) {
      // A lost response can follow a committed transaction. Never overwrite
      // the status or delete uploaded objects without inspecting the batch.
      const { data: current, error: readError } = await client.from('import_batches').select('status,records_imported,owner_user_id').eq('id', batchId).maybeSingle();
      const recovered = !readError && recoverAppliedBatch(current, auth.userId);
      if (recovered) return recovered;
      throw new Error('The apply response is uncertain. Inspect the batch before retrying or removing any media.');
    }
    const result = data as { status?: string; records_imported?: number };
    if (result.status !== 'reconciling' && result.status !== 'completed') throw new Error('The import did not reach a reconcilable state.');
    return { status: result.status, recordsImported: Number(result.records_imported ?? 0) };
  } catch (error) { throw error; }
}
