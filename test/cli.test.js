'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { run } = require('../src/cli');
const { product, tagCollection, fakeShopify, fakeAnthropic, io } = require('./helpers');

const store = () => fakeShopify(
  [
    product(1, ['T-Shirt', 'Summer Sale'], 'Tee'),
    product(2, ['t shirt', 'summer-sale'], 'Polo'),
    product(3, ['T-Shirt', 'sale'], 'Vest'),
  ],
  { collections: [tagCollection('Summer', ['summer-sale'])] },
);

const approveAll = (csv) => csv.replace(/^,/gm, 'yes,');

test('audit reports renames and blocked tags without writing', async () => {
  const shopify = store();
  const t = io();
  assert.strictEqual(await run(['audit'], { ...t.deps, shopify }), 1);
  assert.match(t.text(), /3 product\(s\): 5 distinct tags/);
  assert.match(t.text(), /t shirt -> T-Shirt/);
  assert.match(t.text(), /Summer Sale -> summer-sale/);
  assert.ok(shopify.calls.every((c) => /Products|Collections/.test(c.name)));
});

test('audit exits 0 on a tidy store', async () => {
  const t = io();
  assert.strictEqual(await run(['audit', '--json'], { ...t.deps, shopify: fakeShopify([product(1, ['a'])]) }), 0);
  assert.deepStrictEqual(JSON.parse(t.text()).rows, []);
});

test('draft, dry run, then write with a backup', async () => {
  const shopify = store();
  const t = io();
  const deps = { ...t.deps, shopify };
  assert.strictEqual(await run(['draft', '--out', 'tags.csv'], deps), 0);
  t.files.set('tags.csv', approveAll(t.files.get('tags.csv')));

  assert.strictEqual(await run(['apply', 'tags.csv'], deps), 0);
  assert.match(t.text(), /Dry run: 2 product\(s\) to change/);
  assert.ok(shopify.calls.every((c) => !/Add|Remove/.test(c.name)));

  assert.strictEqual(await run(['apply', 'tags.csv', '--write'], deps), 0);
  assert.deepStrictEqual(shopify.products[0].tags, ['T-Shirt', 'summer-sale']);
  assert.deepStrictEqual(shopify.products[1].tags, ['summer-sale', 'T-Shirt']);
  assert.match(t.files.get('tags-backup-2026-01-02T03-04-05-000Z.csv'), /"T-Shirt, Summer Sale"/);
});

test('a collection added after drafting blocks the row at apply time', async () => {
  const t = io();
  await run(['draft', '--out', 'tags.csv'], { ...t.deps, shopify: store() });
  t.files.set('tags.csv', approveAll(t.files.get('tags.csv')));
  const later = fakeShopify([product(1, ['t shirt'])], { collections: [tagCollection('Basics', ['T Shirt'])] });
  assert.strictEqual(await run(['apply', 'tags.csv', '--write'], { ...t.deps, shopify: later }), 1);
  assert.match(t.text(), /a collection condition uses "t shirt"/);
  assert.deepStrictEqual(later.products[0].tags, ['t shirt']);
});

test('a failed product is reported and the others are still changed', async () => {
  const shopify = fakeShopify([product(1, ['tees'], 'One'), product(2, ['tees'], 'Two')], {
    fail: (name, v) => (v.id.endsWith('/1') && name === 'TagCleanupAdd' ? 'locked' : null),
  });
  const t = io();
  t.files.set('tags.csv', 'approve,old_tag,new_tag\nyes,tees,tee\n');
  assert.strictEqual(await run(['apply', 'tags.csv', '--write'], { ...t.deps, shopify }), 1);
  assert.match(t.text(), /failed {3}One: locked/);
  assert.deepStrictEqual(shopify.products[1].tags, ['tee']);
});

test('nothing is written when the backup cannot be saved', async () => {
  const shopify = fakeShopify([product(1, ['tees'])]);
  const deps = {
    shopify,
    out: () => {},
    readFile: () => 'approve,old_tag,new_tag\nyes,tees,tee\n',
    writeFile: () => {
      throw new Error('disk full');
    },
  };
  await assert.rejects(run(['apply', 'tags.csv', '--write'], deps), /disk full/);
  assert.deepStrictEqual(shopify.products[0].tags, ['tees']);
});

test('draft --ai adds synonyms and --theme flags tags named in the theme', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'satc-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.mkdirSync(path.join(dir, 'snippets'));
  fs.writeFileSync(path.join(dir, 'snippets', 'badge.liquid'), "{% if product.tags contains 'gray' %}x{% endif %}");

  const out = io();
  const shopify = fakeShopify([product(1, ['Grey']), product(2, ['Grey']), product(3, ['gray'])]);
  const anthropic = fakeAnthropic([{ keep: 'Grey', merge: ['gray'], reason: 'spelling' }]);
  await run(['draft', '--out', 'tags.csv', '--ai', '--theme', dir], { ...out.deps, shopify, anthropic });
  assert.match(out.files.get('tags.csv'), /,gray,Grey,ai,1,proposed,check: named in theme file snippets\/badge\.liquid; reason given: spelling/);
});

test('help, version and unknown input', async () => {
  const t = io();
  assert.strictEqual(await run(['-h'], t.deps), 0);
  assert.strictEqual(await run(['--version'], t.deps), 0);
  assert.match(t.text(), /satc audit/);
  await assert.rejects(run(['apply', 'x.csv', '--wrte'], t.deps), /Unknown option/);
  await assert.rejects(run(['delete'], t.deps), /Unknown command/);
  await assert.rejects(run(['audit'], t.deps), /SHOPIFY_STORE_DOMAIN/);
});
