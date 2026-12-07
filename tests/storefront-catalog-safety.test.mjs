import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import ts from 'typescript';

const requireDependency = createRequire(import.meta.url);
let remote = true;
let failure = false;
const provider = () => null;
const seed = { products: [{ id: 'seed-product' }] };
const deps = {
  'next/headers': { cookies: async () => ({ get: () => undefined }), headers: async () => ({ get: () => 'en' }) },
  '@/lib/i18n': { I18nProvider: provider },
  '@/ui/common/Navbar': { Navbar: provider },
  '@/ui/common/Footer': { Footer: provider },
  '@/context/CartContext': { CartProvider: provider },
  '@/context/WishlistContext': { WishlistProvider: provider },
  '@/context/StorefrontDataContext': { StorefrontDataProvider: provider },
  '@/lib/admin-repository': { createSeedStore: () => seed },
  '@/lib/storefront-data-source': { isSupabaseStorefrontEnabled: () => remote },
  '@/lib/supabase/cms/mappers': { mapCmsSnapshotToLocalShape: snapshot => snapshot },
  '@/lib/supabase/cms/repository': { readPublicCmsSnapshot: async () => { if (failure) throw new Error('catalog unavailable'); return { products: [] }; } },
};
const source = fs.readFileSync('src/app/(customer)/layout.tsx', 'utf8');
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.ReactJSX } }).outputText;
const moduleValue = { exports: {} };
new Function('require', 'module', 'exports', compiled)(name => deps[name] ?? requireDependency(name), moduleValue, moduleValue.exports);
const layout = moduleValue.exports.default;
const providerProps = tree => tree.props.children.props.children.props;

test('Supabase catalog errors do not fall back to seed products', async () => {
  remote = true; failure = true;
  await assert.rejects(layout({ children: null }), /catalog unavailable/);
});

test('an empty Supabase catalog remains empty and local mode remains available', async () => {
  remote = true; failure = false;
  let props = providerProps(await layout({ children: null }));
  assert.deepEqual(props.initialStore.products, []);
  assert.equal(props.source, 'supabase');
  remote = false;
  props = providerProps(await layout({ children: null }));
  assert.equal(props.initialStore, seed);
  assert.equal(props.source, 'local');
});
