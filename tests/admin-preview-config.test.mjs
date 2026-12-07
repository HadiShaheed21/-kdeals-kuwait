import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import ts from 'typescript';

const fallback = createRequire(import.meta.url);
let origin = null;
let host = null;
let forwardedHost = null;
let sent;
let authError = null;
let authCalls = 0;
let passwordCalls = 0;
let signOutCalls = 0;
let adminStatus = 'authorized';
let destination;
const deps = {
  'next/navigation': { redirect(value) { destination = value; } },
  'next/headers': { headers: async () => ({ get: name => name === 'origin' ? origin : name === 'host' ? host : name === 'x-forwarded-host' ? forwardedHost : null }), cookies: async () => ({}) },
  '@/lib/supabase/admin-auth': { getAdminAuthorization: async () => ({ status: adminStatus }) },
  '@/lib/supabase/recovery-auth': {},
  '@/lib/supabase/recovery': {},
  '@/lib/supabase/server': { createClient: async () => ({ auth: { signInWithOtp: async value => { authCalls++; sent = value; return { error: authError }; }, signInWithPassword: async () => { passwordCalls++; return { error: authError }; }, signOut: async () => { signOutCalls++; } } }), SupabaseConfigurationError: class extends Error {} },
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

test('password login is staging-only, checks HTTPS origin and verifies admin authorization', async () => {
  const passwordForm = new FormData(); passwordForm.set('email', 'owner@example.test'); passwordForm.set('password', 'example-password');
  process.env.KDEALS_ADMIN_REMOTE_WRITES = 'staging'; process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://ncjtivoghlbbqlkfxrzs.supabase.co';
  process.env.NEXT_PUBLIC_SITE_URL = 'https://localhost:3443'; origin = 'https://localhost:3443'; passwordCalls = 0; signOutCalls = 0;
  adminStatus = 'authorized'; destination = undefined;
  await actions.signInAdmin({}, passwordForm);
  assert.equal(passwordCalls, 1); assert.equal(destination, '/admin');
  adminStatus = 'unauthorized'; assert.match((await actions.signInAdmin({}, passwordForm)).error, /not authorized/); assert.equal(signOutCalls, 1);
  origin = 'https://attacker.example'; assert.match((await actions.signInAdmin({}, passwordForm)).error, /site address/); assert.equal(passwordCalls, 2);
  origin = 'https://localhost:3443'; process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://lxqwlxnysrsryprqnbxq.supabase.co';
  assert.match((await actions.signInAdmin({}, passwordForm)).error, /unavailable/); assert.equal(passwordCalls, 2);
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://ncjtivoghlbbqlkfxrzs.supabase.co'; process.env.NEXT_PUBLIC_SITE_URL = 'http://localhost:3443';
  assert.match((await actions.signInAdmin({}, passwordForm)).error, /site address/); assert.equal(passwordCalls, 2);
  adminStatus = 'authorized'; authError = null;
});

test('one login action makes one OTP request and reports email service limits', async () => {
  process.env.NODE_ENV = 'development'; process.env.NEXT_PUBLIC_SITE_URL = 'https://localhost:3443';
  delete process.env.VERCEL_ENV; origin = 'https://localhost:3443'; authCalls = 0;
  authError = { status: 429, code: 'over_email_send_rate_limit' };
  const result = await actions.requestAdminMagicLink({}, form);
  assert.equal(authCalls, 1);
  assert.match(result.error, /email service is rate-limited/i);
  assert.equal(sent.options.emailRedirectTo, 'https://localhost:3443/auth/callback?next=%2Fadmin');
  authError = null;
});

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

test('preview accepts only the exact Vercel-provided deployment or branch origin', async () => {
  process.env.NEXT_PUBLIC_SITE_URL = 'https://older-preview.vercel.app';
  process.env.VERCEL_ENV = 'preview';
  process.env.VERCEL_URL = 'current-deployment.vercel.app';
  process.env.VERCEL_BRANCH_URL = 'store-git-preview.vercel.app';
  origin = 'https://current-deployment.vercel.app'; sent = undefined;
  assert.ok((await actions.requestAdminMagicLink({}, form)).message);
  assert.equal(sent.options.emailRedirectTo, 'https://current-deployment.vercel.app/auth/callback?next=%2Fadmin');
  origin = 'https://store-git-preview.vercel.app'; sent = undefined;
  assert.ok((await actions.requestAdminMagicLink({}, form)).message);
  assert.equal(sent.options.emailRedirectTo, 'https://store-git-preview.vercel.app/auth/callback?next=%2Fadmin');
  origin = 'https://attacker.vercel.app'; sent = undefined;
  assert.match((await actions.requestAdminMagicLink({}, form)).error, /site address/);
  assert.equal(sent, undefined);
  process.env.VERCEL_ENV = 'production'; origin = 'https://current-deployment.vercel.app';
  assert.match((await actions.requestAdminMagicLink({}, form)).error, /site address/);
});

test('invalid configured URLs and non-preview environments fail closed', async () => {
  origin = null; process.env.NEXT_PUBLIC_SITE_URL = 'not-a-url';
  assert.match((await actions.requestAdminMagicLink({}, form)).error, /valid HTTPS site URL/);
  delete process.env.NEXT_PUBLIC_SITE_URL; process.env.VERCEL_ENV = 'production';
  assert.match((await actions.requestAdminMagicLink({}, form)).error, /valid HTTPS site URL/);
  process.env.VERCEL_ENV = 'preview'; process.env.VERCEL_URL = 'attacker.example';
  assert.match((await actions.requestAdminMagicLink({}, form)).error, /valid HTTPS site URL/);
});

test('production accepts only the two configured K DEALS HTTPS origins', async () => {
  process.env.NODE_ENV = 'production'; process.env.VERCEL_ENV = 'production';
  process.env.NEXT_PUBLIC_SITE_URL = 'https://kdealskuwait.com';
  origin = 'https://www.kdealskuwait.com'; host = 'www.kdealskuwait.com'; forwardedHost = 'www.kdealskuwait.com'; sent = undefined;
  assert.ok((await actions.requestAdminMagicLink({}, form)).message);
  assert.equal(sent.options.emailRedirectTo, 'https://www.kdealskuwait.com/auth/callback?next=%2Fadmin');
  process.env.NEXT_PUBLIC_SITE_URL = 'https://www.kdealskuwait.com'; origin = 'https://kdealskuwait.com';
  assert.ok((await actions.requestAdminMagicLink({}, form)).message);
  assert.equal(sent.options.emailRedirectTo, 'https://kdealskuwait.com/auth/callback?next=%2Fadmin');
  origin = 'https://attacker.example'; host = 'www.kdealskuwait.com'; forwardedHost = 'www.kdealskuwait.com'; sent = undefined;
  assert.match((await actions.requestAdminMagicLink({}, form)).error, /site address/);
  assert.equal(sent, undefined);
  origin = 'http://www.kdealskuwait.com';
  assert.match((await actions.requestAdminMagicLink({}, form)).error, /site address/);
  process.env.NEXT_PUBLIC_SITE_URL = 'https://other.example'; origin = 'https://www.kdealskuwait.com';
  assert.match((await actions.requestAdminMagicLink({}, form)).error, /site address/);
  process.env.VERCEL_ENV = 'preview'; process.env.NEXT_PUBLIC_SITE_URL = 'https://kdealskuwait.com';
  assert.match((await actions.requestAdminMagicLink({}, form)).error, /site address/);
});

test('public config accepts publishable and legacy anon keys', () => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://example.supabase.co';
  process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_example';
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'legacy-anon-example';
  assert.equal(config.getSupabasePublicConfig().publishableKey, 'sb_publishable_example');
  delete process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  assert.equal(config.getSupabasePublicConfig().publishableKey, 'legacy-anon-example');
});
