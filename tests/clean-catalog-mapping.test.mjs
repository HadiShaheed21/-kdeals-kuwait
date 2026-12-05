import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';

const source = fs.readFileSync('src/lib/supabase/cms/mappers.ts', 'utf8');
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText;
const mod = { exports: {} };
new Function('module', 'exports', compiled)(mod, mod.exports);
const map = mod.exports.mapCmsSnapshotToLocalShape;

test('clean catalog keeps category visuals and does not invent products', () => {
  const category = { id: 'uuid', legacy_id: 'mobiles', slug: 'mobiles', title_en: 'Mobiles', title_ar: 'الموبايلات', enabled: true };
  const snapshot = { categories: [category], products: [], translations: [], variants: [], productMedia: [], documents: [], banners: [], homepageSections: [], homepageSectionProducts: [], navigation: [], storeSettings: null };
  const result = map(snapshot);
  assert.equal(result.categories[0].image, '/images/product-smartphone.svg');
  assert.deepEqual(result.products, []);
  assert.ok(fs.existsSync('public' + result.categories[0].image));
  category.image_asset_id = 'asset-uuid';
  assert.equal(map(snapshot).categories[0].image, '/api/media/category/uuid/asset-uuid');
});
