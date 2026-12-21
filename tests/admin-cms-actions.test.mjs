import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import ts from 'typescript';

const loadDependency = createRequire(import.meta.url);
let authorized = true;
let role = 'owner';
let row = { id: 'remote-id' };
const writes = [];
const filters = [];
const rpcCalls = [];
let rpcError = null;
const query = (table) => ({
  update(value) { writes.push({ table, value }); return this; },
  eq(column, value) { filters.push({ column, value }); return this; },
  select() { return this; },
  async maybeSingle() { return { data: row, error: null }; },
});
const deps = {
  'next/cache': { revalidatePath() {} },
  '@/lib/supabase/admin-auth': { getAdminAuthorization: async () => authorized ? { status: 'authorized', role, userId: 'owner' } : { status: 'unauthorized' } },
  '@/lib/supabase/server': { createClient: async () => ({ from: query, rpc: async (name, args) => { rpcCalls.push({ name, args }); return { data: rpcError ? null : name === 'initialize_owner_clean_cms' ? { initialized: true } : 'remote-id', error: rpcError }; } }) },
  '@/lib/supabase/cms/mappers': { toKwdNumeric: (value) => Number(value).toFixed(3) },
  '@/lib/supabase/cms/repository': {},
};
const source = fs.readFileSync('src/app/admin/cms-actions.ts', 'utf8');
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText;
const loaded = { exports: {} };
new Function('require', 'module', 'exports', compiled)((name) => deps[name] ?? loadDependency(name), loaded, loaded.exports);
const actions = loaded.exports;
process.env.KDEALS_ADMIN_REMOTE_WRITES = 'staging';
process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://ncjtivoghlbbqlkfxrzs.supabase.co';

test('remote CMS mode is limited to the explicit staging project', async () => {
  assert.equal(await actions.getRemoteCmsMode(), true);
  assert.equal(await actions.getProductionCmsRestrictions(), false);
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://example.invalid';
  assert.equal(await actions.getRemoteCmsMode(), false);
  await assert.rejects(actions.setRemoteProductVisibility('product', true, 0), /disabled/);
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://ncjtivoghlbbqlkfxrzs.supabase.co';
});

test('visibility writes require authorization and do not report success for missing rows', async () => {
  writes.length = 0; filters.length = 0; authorized = false;
  await assert.rejects(actions.setRemoteProductVisibility('product', true, 0), /administrator/);
  assert.equal(writes.length, 0);
  authorized = true; row = { id: 'remote-id' };
  await actions.setRemoteProductVisibility('product', true, 0);
  assert.equal(writes.at(-1).value.status, 'published');
  assert.ok(filters.some(filter => filter.column === 'cms_revision' && filter.value === 0));
  await actions.setRemoteProductVisibility('product', false, 0);
  assert.equal(writes.at(-1).value.status, 'draft');
  row = null;
  await assert.rejects(actions.archiveRemoteProduct('missing', 0), /archive/);
});

test('invalid compare-at prices fail before a product write', async () => {
  writes.length = 0; authorized = true; row = { id: 'remote-id' };
  await assert.rejects(actions.saveRemoteProduct({ price: 10, originalPrice: 9, variants: [] }), /Compare-at/);
  assert.equal(writes.length, 0);
});

test('product saving calls the renamed transaction RPC and reports revision conflicts', async () => {
  authorized = true; role = 'owner'; rpcCalls.length = 0; rpcError = null;
  const product = { id: 'product', price: 10, originalPrice: 10, variants: [], remoteRevision: 4 };
  await actions.saveRemoteProduct(product);
  assert.equal(rpcCalls[0].name, 'save_owner_product_transactional');
  assert.equal(rpcCalls[0].args.p_product.remoteRevision, 4);
  rpcError = { code: '40001' };
  await assert.rejects(actions.saveRemoteProduct(product), /changed since it was opened/);
  rpcError = { code: 'P0001', message: 'Product has changed; reload before saving' };
  await assert.rejects(actions.saveRemoteProduct(product), /changed since it was opened/);
  rpcError = { code: 'P0001', message: 'Unrelated failure' };
  await assert.rejects(actions.saveRemoteProduct(product), /atomic save service/);
  rpcError = null;
});

test('product action returns a safe conflict message instead of a production error digest', async () => {
  authorized = true; role = 'owner';
  rpcError = { code: 'P0001', message: 'Product has changed; reload before saving' };
  const result = await actions.saveProductResult({ id: 'product', price: 10, originalPrice: 10, variants: [], remoteRevision: 4 });
  assert.equal(result.ok, false);
  assert.match(result.message, /changed since it was opened/);
  rpcError = null;
});

test('production writes require an explicit release gate and an active owner', async () => {
  process.env.KDEALS_ADMIN_REMOTE_WRITES = 'production';
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://ncjtivoghlbbqlkfxrzs.supabase.co';
  assert.equal(await actions.getRemoteCmsMode(), false);
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://lxqwlxnysrsryprqnbxq.supabase.co';
  assert.equal(await actions.getRemoteCmsMode(), true);
  assert.equal(await actions.getProductionCmsRestrictions(), true);
  writes.length = 0; rpcCalls.length = 0; authorized = true; role = 'owner';
  delete process.env.KDEALS_PRODUCTION_CMS_RELEASE;
  await assert.rejects(actions.saveRemoteProduct({ price: 10, originalPrice: 10, variants: [] }), /disabled/);
  assert.equal(rpcCalls.length, 0);
  process.env.KDEALS_PRODUCTION_CMS_RELEASE = 'approved';
  role = 'editor';
  await assert.rejects(actions.archiveRemoteProduct('product', 0), /owner/);
  role = 'owner';
  await actions.saveRemoteProduct({ price: 10, originalPrice: 10, variants: [] });
  assert.equal(rpcCalls.at(-1).name, 'save_owner_product_transactional');
  // Gallery attachment is covered by the database transaction contract; its
  // server action reads the current revision/gallery before invoking it.
  // Production mutations no longer have a blanket client-side lockout; the
  // database transaction/RLS boundary remains the authority.
  delete process.env.KDEALS_PRODUCTION_CMS_RELEASE;
  process.env.KDEALS_ADMIN_REMOTE_WRITES = 'staging';
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://ncjtivoghlbbqlkfxrzs.supabase.co';
});

test('clean initialization requires a matching gate, confirmation and an active owner', async () => {
  process.env.KDEALS_ADMIN_REMOTE_WRITES = 'staging';
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://ncjtivoghlbbqlkfxrzs.supabase.co';
  delete process.env.KDEALS_CMS_INITIALIZATION;
  authorized = true; role = 'owner'; rpcCalls.length = 0; rpcError = null;
  const form = new FormData(); form.set('confirmation', 'INITIALIZE');
  assert.match((await actions.initializeCleanCms({}, form)).error, /disabled/);
  process.env.KDEALS_CMS_INITIALIZATION = 'staging';
  role = 'editor';
  assert.match((await actions.initializeCleanCms({}, form)).error, /owner/);
  role = 'owner'; authorized = false;
  assert.match((await actions.initializeCleanCms({}, form)).error, /owner/);
  authorized = true; form.set('confirmation', 'wrong');
  assert.match((await actions.initializeCleanCms({}, form)).error, /INITIALIZE/);
  assert.equal(rpcCalls.length, 0);
  form.set('confirmation', 'INITIALIZE');
  assert.match((await actions.initializeCleanCms({}, form)).message, /completed/);
  assert.equal(rpcCalls.at(-1).name, 'initialize_owner_clean_cms');
  rpcError = { code: '42501' };
  assert.match((await actions.initializeCleanCms({}, form)).error, /failed/);
  rpcError = null;
  process.env.KDEALS_ADMIN_REMOTE_WRITES = 'production';
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://lxqwlxnysrsryprqnbxq.supabase.co';
  process.env.KDEALS_CMS_INITIALIZATION = 'production';
  delete process.env.KDEALS_PRODUCTION_CMS_RELEASE;
  assert.match((await actions.initializeCleanCms({}, form)).error, /disabled/);
  delete process.env.KDEALS_CMS_INITIALIZATION;
});
