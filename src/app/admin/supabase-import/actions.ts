'use server';

import { CmsDataAccessError, readAdminCmsSnapshot, readOwnerImportState } from '@/lib/supabase/cms/repository';
import { preparePortableImport, type LegacyIdMapping, type StorageUploadPlan } from '@/lib/cms-migration/import-plan';
import { validateExecutionPreflight, type ImportExecutionConfirmation } from '@/lib/cms-migration/import-executor';
import { getAdminAuthorization } from '@/lib/supabase/admin-auth';
import { createClient } from '@/lib/supabase/server';
import { isStagingExecutionEnabled } from '@/lib/supabase/cms/import-apply';
import { getTrustedStagingImportClient } from '@/lib/supabase/cms/trusted-import';

export interface OwnerImportDryRunResult {
  sourceFingerprint: string;
  allowedToProceedToApprovedExecution: boolean;
  existingBatches: Array<{ status: string; recordsImported: number }>;
  mappingConflicts: Array<{ entityType: string; legacyId: string; message: string }>;
  existingMedia: string[];
  remoteCounts: { products: number; categories: number; variants: number; banners: number; homepageSections: number; navigation: number; mediaAssets: number };
  acknowledgedWarnings: number;
  executionEnabled: false;
  notes: string[];
}

/** Read-only batch audit; finalization remains blocked until transactional reconciliation is available. */
export async function inspectStagingBatch(batchId: string): Promise<{ status: string; plannedMappings: number; recordedMappings: number; missingMappings: number; ownershipMatches: boolean; productsNotDraft: number; issues: string[] }> {
  if (process.env.NEXT_PUBLIC_SUPABASE_URL !== 'https://ncjtivoghlbbqlkfxrzs.supabase.co') throw new Error('Staging project required.');
  const auth = await getAdminAuthorization();
  if (auth.status !== 'authorized' || auth.role !== 'owner') throw new Error('An active owner session is required.');
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(batchId)) throw new Error('Invalid batch ID.');
  const client = await createClient();
  const { data: batch, error } = await client.from('import_batches').select('status,owner_user_id,source_fingerprint').eq('id', batchId).maybeSingle();
  if (error || !batch || batch.owner_user_id !== auth.userId) throw new Error('Batch not found or not owned by the signed-in owner.');
  const [{ data: staged, error: payloadError }, { data: mappings, error: mappingError }] = await Promise.all([
    client.from('import_batch_payloads').select('payload').eq('batch_id', batchId).maybeSingle(),
    client.from('legacy_id_map').select('entity_type,legacy_id,entity_id').eq('source_fingerprint', batch.source_fingerprint),
  ]);
  if (payloadError || mappingError || !staged || !Array.isArray(staged.payload?.mappings) || !Array.isArray(staged.payload?.products)) throw new Error('Could not read the staged payload and mappings.');
  const expected = staged.payload.mappings as Array<{ entity_type: string; legacy_id: string; entity_id: string }>;
  const actual = new Set((mappings ?? []).map((item) => `${item.entity_type}:${item.legacy_id}:${item.entity_id}`));
  const productIds = (staged.payload.products as Array<{ id: string }>).map((product) => product.id);
  const { data: products, error: productError } = productIds.length ? await client.from('products').select('id,status').in('id', productIds) : { data: [], error: null };
  if (productError) throw new Error('Could not inspect imported product statuses.');
  const snapshot = await readAdminCmsSnapshot();
  const payload = staged.payload as Record<string, unknown>;
  const issues: string[] = [];
  const tables: Array<[string, unknown[], string[]]> = [
    ['categories', snapshot.categories, ['id']], ['products', snapshot.products, ['id']],
    ['translations', snapshot.translations, ['product_id', 'locale']], ['variants', snapshot.variants, ['id']],
    ['product_media', snapshot.productMedia, ['product_id', 'media_asset_id']], ['documents', snapshot.documents, ['id']],
    ['sections', snapshot.homepageSections, ['id']], ['section_products', snapshot.homepageSectionProducts, ['section_id', 'product_id']],
    ['banners', snapshot.banners, ['id']], ['navigation', snapshot.navigation, ['id']], ['media_assets', snapshot.mediaAssets, ['id']],
  ];
  const numeric = new Set(['price', 'original_price', 'discount_percent', 'price_adjustment']);
  for (const [name, rows, keys] of tables) {
    const planned = payload[name];
    if (!Array.isArray(planned)) { issues.push(`${name}: missing staged rows`); continue; }
    for (const raw of planned) {
      const item = raw as Record<string, unknown>;
      const found = (rows as Record<string, unknown>[]).find((row) => keys.every((key) => row[key] === item[key]));
      if (!found) { issues.push(`${name}: missing record`); continue; }
      const ignored = name === 'media_assets' ? new Set(['legacy_id', 'sha256']) : new Set<string>();
      if (name === 'media_assets' && found.legacy_media_id !== item.legacy_id) issues.push('media_assets: legacy identifier differs');
      for (const [key, value] of Object.entries(item)) {
        if (ignored.has(key)) continue;
        const actualValue = found[key];
        const equal = numeric.has(key) && value !== null && actualValue !== null ? Number(value) === Number(actualValue) : JSON.stringify(value) === JSON.stringify(actualValue);
        if (!equal) issues.push(`${name}: ${key} differs`);
      }
    }
  }
  if (!payload.settings || typeof payload.settings !== 'object' || !snapshot.storeSettings) issues.push('Store settings are missing.');
  else for (const [key, value] of Object.entries(payload.settings)) {
    const actualValue = (snapshot.storeSettings as unknown as Record<string, unknown>)[key];
    if (key === 'free_delivery_threshold' && value !== null && actualValue !== null ? Number(value) !== Number(actualValue) : JSON.stringify(value) !== JSON.stringify(actualValue)) issues.push(`settings: ${key} differs`);
  }
  const { data: mediaPlans, error: mediaError } = await client.from('import_batch_media').select('media_asset_id,storage_bucket,storage_path,sha256,byte_size,upload_status').eq('batch_id', batchId);
  if (mediaError) throw new Error('Could not inspect batch media.');
  const stagedMedia = Array.isArray(payload.media_assets) ? payload.media_assets as Array<Record<string, unknown>> : [];
  if ((mediaPlans ?? []).length !== stagedMedia.length) issues.push('Media plan count differs from staged media.');
  for (const item of stagedMedia) {
    const plan = (mediaPlans ?? []).find((row) => row.media_asset_id === item.id);
    if (!plan || plan.upload_status !== 'verified' || plan.storage_bucket !== item.storage_bucket || plan.storage_path !== item.storage_path || plan.sha256 !== item.sha256 || Number(plan.byte_size) !== Number(item.byte_size)) { issues.push('Media verification plan differs.'); continue; }
    const { data: object, error: objectError } = await client.storage.from(plan.storage_bucket).download(plan.storage_path);
    if (objectError || !object || object.size !== Number(plan.byte_size)) { issues.push('Media object is missing or has a different size.'); continue; }
    const digest = await crypto.subtle.digest('SHA-256', await object.arrayBuffer());
    const hash = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
    if (hash !== plan.sha256.toLowerCase()) issues.push('Media object checksum differs.');
  }
  const missingMappings = expected.filter((item) => !actual.has(`${item.entity_type}:${item.legacy_id}:${item.entity_id}`)).length;
  const productsNotDraft = productIds.length - (products ?? []).filter((product) => product.status === 'draft').length;
  if (actual.size !== expected.length) issues.push('Recorded mapping count differs from staged mappings.');
  if (missingMappings) issues.push('One or more staged mappings are missing.');
  if (productsNotDraft) issues.push('One or more products are missing or not drafts.');
  return { status: batch.status, ownershipMatches: true, plannedMappings: expected.length, recordedMappings: actual.size, missingMappings, productsNotDraft, issues };
}

export async function finalizeStagingBatch(batchId: string, confirmation: string): Promise<void> {
  if (!isStagingExecutionEnabled()) throw new Error('Staging execution is disabled.');
  if (confirmation !== `FINALIZE ${batchId}`) throw new Error('Confirmation phrase does not match.');
  const audit = await inspectStagingBatch(batchId);
  if (audit.status !== 'reconciling' || audit.issues.length) throw new Error('Batch reconciliation did not pass.');
  const { client, ownerId } = await getTrustedStagingImportClient();
  const { data, error } = await client.rpc('trusted_finalize_cms_import', { p_owner: ownerId, p_batch: batchId });
  if (error || data?.status !== 'completed') throw new Error('The staging finalization RPC did not complete.');
}

function isFingerprint(value: string): boolean { return /^[a-f0-9]{64}$/i.test(value); }

function uniqueMappings(mappings: LegacyIdMapping[]): boolean {
  const keys = new Set<string>();
  for (const mapping of mappings) {
    const key = `${mapping.entityType}:${mapping.legacyId}`;
    if (keys.has(key)) return false;
    keys.add(key);
  }
  return true;
}

function validStoragePlans(plans: StorageUploadPlan[]): boolean {
  return plans.every((plan) => /^[a-f0-9]{64}$/i.test(plan.sha256) && plan.byteSize > 0 && plan.storagePath.length > 0);
}

/**
 * Owner-only and read-only. Rebuild the plan from the original export rather
 * than decoding a nested client-supplied manifest. This action checks RLS-protected
 * bookkeeping for replay/conflict signals but cannot insert or upload.
 */
export async function runOwnerImportDryRun(input: { exportText: string }, expectedFingerprint: string, confirmation: ImportExecutionConfirmation): Promise<OwnerImportDryRunResult | { error: string }> {
  try {
    return await runPreflight(input.exportText, expectedFingerprint, confirmation);
  } catch (error) {
    const safeMessage = error instanceof CmsDataAccessError ? error.message : error instanceof Error && [
      'Import preflight is restricted to the staging project.',
      'An active owner session is required.',
      'Supabase is not configured.',
      'The export is invalid or differs from the reviewed file.',
      'The import preparation manifest is invalid. Create a new dry run from the original portable export.',
      'Unsupported or malformed import plan. Recreate it from a portable export.',
      'The import plan contains blocking validation errors.',
      'Every review warning must be explicitly acknowledged before preflight.',
      'The source-fingerprint confirmation phrase does not match this import plan.',
    ].includes(error.message) ? error.message : 'A staging database read or export validation failed. Check the server logs and owner permissions.';
    console.error('CMS preflight failed:', error instanceof Error && 'code' in error ? String(error.code) : 'preflight_error');
    return { error: safeMessage };
  }
}

async function runPreflight(exportText: string, expectedFingerprint: string, confirmation: ImportExecutionConfirmation): Promise<OwnerImportDryRunResult> {
  if (process.env.NEXT_PUBLIC_SUPABASE_URL !== 'https://ncjtivoghlbbqlkfxrzs.supabase.co') throw new Error('Import preflight is restricted to the staging project.');
  const state = await readOwnerImportState();
  const prepared = await preparePortableImport(exportText);
  const manifest = prepared.manifest;
  if (!manifest || manifest.sourceFingerprint !== expectedFingerprint) throw new Error('The export is invalid or differs from the reviewed file.');
  if (manifest.format !== 'kdeals-stage5-import-plan' || manifest.version !== 1 || !isFingerprint(manifest.sourceFingerprint) || !uniqueMappings(manifest.mappings) || !validStoragePlans(manifest.storageUploads)) {
    throw new Error('The import preparation manifest is invalid. Create a new dry run from the original portable export.');
  }

  const preflight = validateExecutionPreflight(manifest, confirmation);
  const snapshot = await readAdminCmsSnapshot();
  const existingBatches = state.importBatches
    .filter((batch) => batch.source_fingerprint === manifest.sourceFingerprint)
    .map((batch) => ({ status: batch.status, recordsImported: batch.records_imported }));
  const existingMap = new Map(state.legacyIdMap.map((item) => [`${item.entity_type}:${item.legacy_id}`, item]));
  const mappingConflicts = manifest.mappings.flatMap((mapping) => {
    const existing = existingMap.get(`${mapping.entityType}:${mapping.legacyId}`);
    if (!existing) return [];
    return [{
      entityType: mapping.entityType,
      legacyId: mapping.legacyId,
      message: existing.entity_id === mapping.databaseId
        ? 'This legacy identity is already mapped. A later execution must resume/reconcile rather than insert it again.'
        : 'This legacy identity maps to a different database UUID. Execution is blocked until the mapping is reconciled.',
    }];
  });
  const remoteLegacyMedia = new Set(state.mediaAssets.map((asset) => asset.legacy_media_id).filter((id): id is string => Boolean(id)));
  const existingMedia = manifest.storageUploads.filter((plan) => remoteLegacyMedia.has(plan.legacyMediaId)).map((plan) => plan.legacyMediaId);
  const hasPlanErrors = manifest.issues.some((issue) => issue.severity === 'error');
  const notes = [
    'This is an owner-authenticated read-only dry run. No import batch, legacy mapping, CMS row, Storage object, or local browser data was changed.',
    `Owner acknowledgement recorded only in this request: ${preflight.acknowledgedWarnings} review warning(s); confirmation ${preflight.confirmationPhrase}. It is not persisted.`,
    'Execution is disabled. A later approved executor must use the reviewed staging/RPC migration, source_fingerprint and legacy_id_map as idempotency keys, verify every uploaded object checksum, and reconcile counts before storefront cutover.',
  ];
  if (existingBatches.length) notes.push('An import batch with this exact export fingerprint already exists; a later executor must not create a duplicate batch.');
  if (existingMedia.length) notes.push('Some legacy media IDs already exist remotely; a later executor must verify checksum and path before reuse or reject the conflict.');
  return {
    sourceFingerprint: manifest.sourceFingerprint,
    allowedToProceedToApprovedExecution: !hasPlanErrors && existingBatches.length === 0 && mappingConflicts.length === 0 && existingMedia.length === 0,
    existingBatches,
    mappingConflicts,
    existingMedia,
    remoteCounts: { products: snapshot.products.length, categories: snapshot.categories.length, variants: snapshot.variants.length, banners: snapshot.banners.length, homepageSections: snapshot.homepageSections.length, navigation: snapshot.navigation.length, mediaAssets: snapshot.mediaAssets.length },
    acknowledgedWarnings: preflight.acknowledgedWarnings,
    executionEnabled: false,
    notes,
  };
}
