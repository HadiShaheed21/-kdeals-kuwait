import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';
import { webcrypto } from 'node:crypto';
import { createRequire } from 'node:module';

const loadDependency = createRequire(import.meta.url);

// Load the project's TypeScript helpers without a browser or database.
function load(file, resolve) {
  const source = fs.readFileSync(file, 'utf8');
  const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText;
  const loaded = { exports: {} };
  new Function('require', 'module', 'exports', 'crypto', compiled)(resolve, loaded, loaded.exports, webcrypto);
  return loaded.exports;
}
const normalized = load('src/lib/cms-migration/normalized-payload.ts', loadDependency);
const { assertStagedIntegrity, recoverAppliedBatch } = load('src/lib/cms-migration/staged-integrity.ts', (id) => id === './normalized-payload' ? normalized : loadDependency(id));
const { verifyPlannedMediaBytes } = load('src/lib/supabase/cms/import-executor.ts', (id) => id === 'server-only' ? {} : id === '@/lib/supabase/admin-auth' ? {} : loadDependency(id));

const bytes = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 42]);
const hex = (value) => Buffer.from(value).toString('hex');
async function fixture() {
  const sha256 = hex(await webcrypto.subtle.digest('SHA-256', bytes));
  const plan = { legacy_media_id: 'image', media_asset_id: 'asset', storage_bucket: 'product-images', storage_path: 'a.png', sha256, byte_size: bytes.length };
  const payload = { media_assets: [{ id: 'asset', legacy_id: 'image', storage_bucket: 'product-images', storage_path: 'a.png', sha256, byte_size: bytes.length }] };
  return { plan, payload, hash: await normalized.sha256CanonicalJson(payload) };
}

test('staged checksum and complete matching media plan pass', async () => {
  const { plan, payload, hash } = await fixture();
  await assertStagedIntegrity(payload, hash, [plan]);
});
test('payload tampering, missing media and modified plan are rejected', async () => {
  const { plan, payload, hash } = await fixture();
  await assert.rejects(assertStagedIntegrity({ ...payload, categories: [] }, hash, [plan]), /checksum/);
  await assert.rejects(assertStagedIntegrity(payload, hash, []), /counts/);
  await assert.rejects(assertStagedIntegrity(payload, hash, [{ ...plan, storage_path: 'replacement.png' }]), /does not match/);
});
test('downloaded object checksum, signature and size are verified', async () => {
  const { plan } = await fixture();
  const mediaPlan = { byteSize: plan.byte_size, mimeType: 'image/png', sha256: plan.sha256 };
  assert.equal((await verifyPlannedMediaBytes(mediaPlan, bytes.buffer)).valid, true);
  const changed = Uint8Array.from(bytes); changed[8]++;
  assert.equal((await verifyPlannedMediaBytes(mediaPlan, changed.buffer)).valid, false);
  assert.equal((await verifyPlannedMediaBytes(mediaPlan, bytes.slice(0, 8).buffer)).valid, false);
  assert.equal((await verifyPlannedMediaBytes({ ...mediaPlan, mimeType: 'image/jpeg' }, bytes.buffer)).valid, false);
});
test('ambiguous apply recovers only an owned committed batch', () => {
  assert.deepEqual(recoverAppliedBatch({ status: 'reconciling', owner_user_id: 'owner', records_imported: 3 }, 'owner'), { status: 'reconciling', recordsImported: 3 });
  assert.equal(recoverAppliedBatch({ status: 'failed', owner_user_id: 'owner', records_imported: 0 }, 'owner'), null);
  assert.equal(recoverAppliedBatch({ status: 'completed', owner_user_id: 'other', records_imported: 3 }, 'owner'), null);
  assert.equal(recoverAppliedBatch(null, 'owner'), null);
});
