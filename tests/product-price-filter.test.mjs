import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';

const source = fs.readFileSync('src/lib/price-filter.ts', 'utf8');
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
const moduleValue = { exports: {} };
new Function('module', 'exports', compiled)(moduleValue, moduleValue.exports);
const { priceWithinRange } = moduleValue.exports;

test('price bounds include zero and values above 1000 KWD', () => {
  assert.equal(priceWithinRange(1500, '', '1200'), false);
  assert.equal(priceWithinRange(1200, '', '1200'), true);
  assert.equal(priceWithinRange(0, '', '0'), true);
  assert.equal(priceWithinRange(1, '', '0'), false);
  assert.equal(priceWithinRange(5000, '', ''), true);
  assert.equal(priceWithinRange(5, '10', ''), false);
});
