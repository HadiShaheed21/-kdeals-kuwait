import 'server-only';

import { preparePortableImport } from '@/lib/cms-migration/import-plan';
import { validatePortableCmsExport, type PortableCmsExport } from '@/lib/cms-migration/portable';
import type { ImportExecutionConfirmation } from '@/lib/cms-migration/import-executor';
import { createClient } from '@/lib/supabase/server';
import { requireOwnerImportExecutor } from './import-executor';
import { verifyPlannedMediaBytes } from './import-executor';

const stagingProjectRef = 'ncjtivoghlbbqlkfxrzs';

export interface StagingImportResult {
  batchId: string;
  status: 'completed' | 'reconciling';
  recordsImported: number;
  mediaVerified: number;
}

export function isStagingExecutionEnabled(): boolean {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? '';
  return process.env.KDEALS_IMPORT_EXECUTION === 'staging'
    && url === `https://${stagingProjectRef}.supabase.co`;
}

function bytesFromBase64(value: string): ArrayBuffer {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes.buffer;
}

/**
 * Staging-only owner executor. It is intentionally not connected to a browser
 * button or production environment. It reserves by immutable export
 * fingerprint, validates/signs every media byte using the authenticated owner
 * Storage policies, then invokes the database's draft-only atomic apply RPC.
 */
export async function executeStagingPortableImport(exportText: string, confirmation: ImportExecutionConfirmation): Promise<StagingImportResult> {
  if (!isStagingExecutionEnabled()) {
    throw new Error('Import execution is disabled outside the explicitly configured staging project.');
  }
  await requireOwnerImportExecutor();

  let source: PortableCmsExport;
  try { source = JSON.parse(exportText) as PortableCmsExport; }
  catch { throw new Error('The portable export is not valid JSON.'); }
  const validation = await validatePortableCmsExport(source);
  if (!validation.valid) throw new Error('The portable export has validation errors and cannot be imported.');
  const prepared = await preparePortableImport(exportText);
  if (!prepared.manifest) throw new Error('The portable export could not be prepared.');
  const { startStagingImportAction, verifyAndApplyStagingImportAction } = await import('@/app/admin/supabase-import/execution-actions');
  const started = await startStagingImportAction({ exportText }, prepared.manifest.sourceFingerprint, confirmation);
  const client = await createClient();

  {
    for (const plan of started.storageUploads) {
      const sourceMedia = source.media.find((media) => media.id === plan.legacyMediaId);
      if (!sourceMedia) throw new Error(`Source media ${plan.legacyMediaId} is missing.`);
      const bytes = bytesFromBase64(sourceMedia.dataBase64);
      const integrity = await verifyPlannedMediaBytes(plan, bytes);
      if (!integrity.valid) throw new Error(integrity.reason || `Media ${plan.legacyMediaId} failed integrity validation.`);

      const blob = new Blob([bytes], { type: plan.mimeType });
      const upload = await client.storage.from(plan.bucket).upload(plan.storagePath, blob, { contentType: plan.mimeType, upsert: false });
      if (upload.error) {
        const existing = await client.storage.from(plan.bucket).download(plan.storagePath);
        if (existing.error || !existing.data) throw new Error(`Could not upload or verify ${plan.legacyMediaId}.`);
        const existingIntegrity = await verifyPlannedMediaBytes(plan, await existing.data.arrayBuffer());
        if (!existingIntegrity.valid) throw new Error(`Existing Storage object for ${plan.legacyMediaId} does not match the approved checksum.`);
      }
    }
    // Use the same download, checksum and ambiguous-response handling as the
    // browser upload path. Never delete uploaded objects on an unknown result.
    const result = await verifyAndApplyStagingImportAction(started.batchId);
    if (result.status !== 'reconciling' && result.status !== 'completed') throw new Error('The import did not reach a reconcilable state.');
    return {
      batchId: started.batchId,
      status: result.status,
      recordsImported: result.recordsImported,
      mediaVerified: started.storageUploads.length,
    };
  }
}
