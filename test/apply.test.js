'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { planApply } = require('../src/plan');
const { changeTags } = require('../src/catalog');
const { draftsToCsv, parseDraftsCsv } = require('../src/drafts');
const { product, fakeShopify } = require('./helpers');

const row = (old, next, line = 2, approve = 'yes') => ({ line, approve, old_tag: old, new_tag: next });
const names = (shopify) => shopify.calls.map((c) => c.name.replace('TagCleanup', ''));

test('only approved rows are planned and a product gets one combined change', () => {
  const products = [product(1, ['t shirt', 'tshirt', 'blue']), product(2, ['T-Shirt', 'tshirt'])];
  const rows = [row('t shirt', 'T-Shirt'), row('tshirt', 'T-Shirt', 3), row('blue', 'Blue', 4, '')];
  const { changes, invalid } = planApply(rows, products, new Map());
  assert.deepStrictEqual(invalid, []);
  assert.deepStrictEqual(changes.map((c) => [c.remove, c.add]), [
    [['t shirt', 'tshirt'], ['T-Shirt']],
    [['tshirt'], []],
  ]);
});

test('a tag used by a collection is refused even when approved', () => {
  const { changes, invalid } = planApply([row('sale', 'Sales')], [product(1, ['sale'])], new Map([['sale', ['On sale']]]));
  assert.strictEqual(changes.length, 0);
  assert.match(invalid[0].reason, /collection condition/);
});

test('chains, repeats, no-ops and bad tags are invalid', () => {
  const rows = [row('a', 'b'), row('b', 'c', 3), row('d', 'e', 4), row('d', 'f', 5), row('g', 'g', 6), row('h', 'x,y', 7)];
  const { invalid } = planApply(rows, [], new Map());
  assert.deepStrictEqual(invalid.map((i) => i.line), [2, 5, 6, 7]);
});

test('a case change on top of another case change is a chain', () => {
  const { invalid } = planApply([row('sale', 'Sale'), row('Sale', 'SALE', 3)], [], new Map());
  assert.deepStrictEqual(invalid.map((i) => i.line), [2]);
});

test('two case variants can point at one spelling', () => {
  const products = [product(1, ['SALE']), product(2, ['sale']), product(3, ['Sale'])];
  const { changes, invalid } = planApply([row('SALE', 'Sale'), row('sale', 'Sale', 3)], products, new Map());
  assert.deepStrictEqual(invalid, []);
  assert.deepStrictEqual(changes.map((c) => c.productId), [products[0].id, products[1].id]);
});

test('the new tag goes on before the old one comes off', async () => {
  const shopify = fakeShopify([product(1, ['tshirt'])]);
  await changeTags(shopify, { productId: shopify.products[0].id, remove: ['tshirt'], add: ['T-Shirt'] });
  assert.deepStrictEqual(names(shopify), ['Add', 'Remove', 'ProductTags']);
  assert.deepStrictEqual(shopify.products[0].tags, ['T-Shirt']);
});

test('a change of case removes first, so the tag is not lost', async () => {
  const shopify = fakeShopify([product(1, ['sale', 'blue'])]);
  await changeTags(shopify, { productId: shopify.products[0].id, remove: ['sale'], add: ['Sale'] });
  assert.deepStrictEqual(names(shopify), ['Remove', 'Add', 'ProductTags']);
  assert.deepStrictEqual(shopify.products[0].tags, ['blue', 'Sale']);
});

test('if adding fails, nothing is removed', async () => {
  const shopify = fakeShopify([product(1, ['tshirt'])], { fail: (name) => (name === 'TagCleanupAdd' ? 'nope' : null) });
  await assert.rejects(changeTags(shopify, { productId: shopify.products[0].id, remove: ['tshirt'], add: ['T-Shirt'] }), /nope/);
  assert.deepStrictEqual(shopify.products[0].tags, ['tshirt']);
});

test('if re-adding after a case change fails, the error says what to restore', async () => {
  const shopify = fakeShopify([product(1, ['sale'])], { fail: (name) => (name === 'TagCleanupAdd' ? 'nope' : null) });
  await assert.rejects(
    changeTags(shopify, { productId: shopify.products[0].id, remove: ['sale'], add: ['Sale'] }),
    /add Sale back by hand/,
  );
});

test('the CSV keeps stray spaces in old_tag and guards formula cells', () => {
  const csv = draftsToCsv([{ oldTag: ' =promo', newTag: '-50%', kind: 'ai', products: 1, status: 'proposed', notes: '' }, { oldTag: '+size', newTag: 'Size', kind: 'ai', products: 1, status: 'proposed', notes: '' }]);
  assert.match(csv, /'-50%/);
  assert.match(csv, /'\+size/);
  const { rows, error } = parseDraftsCsv(csv);
  assert.strictEqual(error, null);
  assert.strictEqual(rows[0].old_tag, ' =promo');
  assert.strictEqual(rows[0].new_tag, '-50%');
  assert.strictEqual(rows[1].old_tag, '+size');
  assert.match(parseDraftsCsv('a;b\n1;2').error, /Missing column/);
});
