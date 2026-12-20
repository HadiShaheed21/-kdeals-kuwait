import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import ts from 'typescript';

const fallback = createRequire(import.meta.url);
const product = { id: 'legacy-product', slug: 'new-phone', active: true, nameEn: 'Phone', nameAr: 'هاتف', price: 10, originalPrice: 10, stock: 2, categoryId: 'phones', image: '/phone.svg', variants: [] };
let store = { products: [product] };
let remote = true;
let snapshot = { products: [{ id: 'database-uuid', legacy_id: product.id, slug: product.slug }], variants: [] };
const detail = () => null;
const deps = {
  'next/link': { default: () => null },
  '@/services/products-extended': { getProductBySlug: () => undefined },
  '@/context/StorefrontDataContext': { useStorefrontData: () => store },
  '@/lib/storefront-data-source': { isSupabaseStorefrontEnabled: () => remote },
  '@/lib/supabase/cms/repository': { readPublicCmsSnapshot: async () => snapshot },
  './ProductDetailClient': { __esModule: true, default: detail },
  './CmsProductDetail': { __esModule: true, default: () => null },
};
function load(file) {
  const source = fs.readFileSync(file, 'utf8');
  const js = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } }).outputText;
  const mod = { exports: {} };
  new Function('require', 'module', 'exports', js)(name => deps[name] ?? fallback(name), mod, mod.exports);
  return mod.exports.default;
}
const route = load('src/app/(customer)/products/[slug]/page.tsx');
const resolve = load('src/app/(customer)/products/[slug]/CmsProductDetail.tsx');
const request = async slug => route({ params: Promise.resolve({ slug }), searchParams: Promise.resolve({}) });

test('local CMS products resolve by ID and slug without a demo-catalog 404', async () => {
  remote = false;
  for (const value of [product.id, product.slug]) {
    const page = await request(value);
    const result = resolve(page.props);
    assert.equal(result.type, detail);
    assert.equal(result.props.product.id, product.id);
    assert.equal(result.props.product.nameAr, product.nameAr);
  }
});

test('public Supabase products resolve by slug, legacy ID, and database UUID', async () => {
  remote = true;
  for (const value of [product.id, product.slug, 'database-uuid']) {
    const page = await request(value);
    const result = resolve(page.props);
    assert.equal(result.type, detail);
    assert.equal(result.props.product.id, product.id);
    assert.equal(page.props.variantAvailability, 'available');
  }
});

test('public variant stock controls availability without a service-role lookup', async () => {
  remote = true;
  snapshot = { products: [{ id: 'database-uuid', legacy_id: product.id, slug: product.slug }], variants: [{ product_id: 'database-uuid', enabled: true, stock: 0 }] };
  const page = await request(product.slug);
  assert.equal(page.props.variantAvailability, 'unavailable');
  snapshot = { products: [{ id: 'database-uuid', legacy_id: product.id, slug: product.slug }], variants: [] };
});

test('missing and inactive products never resolve to a product detail', async () => {
  remote = false;
  store = { products: [{ ...product, active: false }] };
  assert.notEqual(resolve((await request(product.slug)).props).type, detail);
  store = { products: [] };
  assert.notEqual(resolve((await request('missing')).props).type, detail);
});
