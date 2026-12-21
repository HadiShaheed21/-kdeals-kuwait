import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import ts from 'typescript';

const fallback = createRequire(import.meta.url);
let rpcArgs;
const client = {
  from(table) {
    const q = { select() { return q; }, eq() { return q; }, order() { return q; },
      async maybeSingle() { return { data: { id: 'product-uuid', cms_revision: 9 }, error: null }; },
      then(resolve) { resolve({ data: table === 'product_media' ? [] : [], error: null }); } };
    return q;
  },
  async rpc(name, args) { assert.equal(name, 'sync_owner_product_assets'); rpcArgs = args; return { data: 10, error: null }; },
};
const deps = {
  'next/cache': { revalidatePath() {} },
  '@/lib/supabase/admin-auth': { getAdminAuthorization: async () => ({ status: 'authorized', role: 'owner' }) },
  '@/lib/supabase/server': { createClient: async () => client },
  '@/lib/supabase/cms/mappers': {},
  '@/lib/supabase/cms/repository': {},
};
const source = fs.readFileSync('src/app/admin/cms-actions.ts', 'utf8');
const js = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
const mod = { exports: {} };
new Function('require', 'module', 'exports', js)(name => deps[name] ?? fallback(name), mod, mod.exports);

test('attachment uses the editor revision and returns the transaction revision', async () => {
  process.env.KDEALS_ADMIN_REMOTE_WRITES = 'production';
  process.env.KDEALS_PRODUCTION_CMS_RELEASE = 'approved';
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://lxqwlxnysrsryprqnbxq.supabase.co';
  const result = await mod.exports.attachProductMediaResult('item', 'asset', true, 7);
  assert.deepEqual(result, { ok: true, value: 10 });
  assert.equal(rpcArgs.p_revision, 7);
  assert.deepEqual(rpcArgs.p_images, ['asset']);
});
