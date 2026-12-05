import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import ts from 'typescript';

const fallback = createRequire(import.meta.url);
let origin = null;
let sent;
const deps = {
  'next/navigation': { redirect() {} },
  'next/headers': { headers: async () => ({ get: () => origin }), cookies: async () => ({}) },
  '@/lib/supabase/admin-auth': {},
  '@/lib/supabase/recovery-auth': {},
  '@/lib/supabase/recovery': {},
  '@/lib/supabase/server': { createClient: async () => ({ auth: { signInWithOtp: async value => { sent = value; return { error: null }; } } }), SupabaseConfigurationError: class extends Error {} },
};
function load(file) {
  const js = ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText;
  const mod = { exports: {} };
  new Function('require', 'module', 'exports', js)(name => deps[name] ?? fallback(name), mod, mod.exports);
  return mod.exports;
}
const actions = load('src/app/(admin-auth)/admin/login/actions.ts');
const config = load('src/lib/supabase/config.ts');
const form = new FormData(); form.set('email', 'owner@example.test');

test('preview fallback uses the Vercel deployment hostname and preserves origin checking', async () => {
  delete process.env.NEXT_PUBLIC_SITE_URL;
  process.env.VERCEL_ENV = 'preview'; process.env.VERCEL_URL = 'kdeals-test.vercel.app'; origin = 'https://kdeals-test.vercel.app'; sent = undefined;
  const result = await actions.requestAdminMagicLink({}, form);
  assert.ok(result.message);
  assert.equal(sent.options.emailRedirectTo, 'https://kdeals-test.vercel.app/auth/callback?next=%2Fadmin');
  origin = 'https://other.vercel.app'; sent = undefined;
  assert.match((await actions.requestAdminMagicLink({}, form)).error, /site address/);
  assert.equal(sent, undefined);
});

test('invalid configured URLs and non-preview environments fail closed', async () => {
  origin = null; process.env.NEXT_PUBLIC_SITE_URL = 'not-a-url';
  assert.match((await actions.requestAdminMagicLink({}, form)).error, /valid HTTPS site URL/);
  delete process.env.NEXT_PUBLIC_SITE_URL; process.env.VERCEL_ENV = 'production';
  assert.match((await actions.requestAdminMagicLink({}, form)).error, /valid HTTPS site URL/);
  process.env.VERCEL_ENV = 'preview'; process.env.VERCEL_URL = 'attacker.example';
  assert.match((await actions.requestAdminMagicLink({}, form)).error, /valid HTTPS site URL/);
});

test('public config accepts publishable and legacy anon keys', () => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://example.supabase.co';
  process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_example';
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'legacy-anon-example';
  assert.equal(config.getSupabasePublicConfig().publishableKey, 'sb_publishable_example');
  delete process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  assert.equal(config.getSupabasePublicConfig().publishableKey, 'legacy-anon-example');
});
