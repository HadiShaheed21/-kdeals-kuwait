import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import ts from 'typescript';

const loadDependency = createRequire(import.meta.url);
let authorized = true;
let row = { id: 'remote-id' };
const writes = [];
const query = (table) => ({
  update(value) { writes.push({ table, value }); return this; },
  eq() { return this; },
  select() { return this; },
  async maybeSingle() { return { data: row, error: null }; },
});
const deps = {
  'next/cache': { revalidatePath() {} },
  '@/lib/supabase/admin-auth': { getAdminAuthorization: async () => authorized ? { status: 'authorized', role: 'owner', userId: 'owner' } : { status: 'unauthorized' } },
  '@/lib/supabase/server': { createClient: async () => ({ from: query }) },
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
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://example.invalid';
  assert.equal(await actions.getRemoteCmsMode(), false);
  await assert.rejects(actions.setRemoteProductVisibility('product', true), /disabled/);
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://ncjtivoghlbbqlkfxrzs.supabase.co';
});

test('visibility writes require authorization and do not report success for missing rows', async () => {
  writes.length = 0; authorized = false;
  await assert.rejects(actions.setRemoteProductVisibility('product', true), /administrator/);
  assert.equal(writes.length, 0);
  authorized = true; row = { id: 'remote-id' };
  await actions.setRemoteProductVisibility('product', true);
  assert.equal(writes.at(-1).value.status, 'published');
  await actions.setRemoteProductVisibility('product', false);
  assert.equal(writes.at(-1).value.status, 'draft');
  row = null;
  await assert.rejects(actions.archiveRemoteProduct('missing'), /archive/);
});

test('invalid compare-at prices fail before a product write', async () => {
  writes.length = 0; authorized = true; row = { id: 'remote-id' };
  await assert.rejects(actions.saveRemoteProduct({ price: 10, originalPrice: 9, variants: [] }), /Compare-at/);
  assert.equal(writes.length, 0);
});
