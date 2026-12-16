'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { looseKey, clusterTags, countTags, buildRows, tagProblem } = require('../src/tags');
const { tagReferences } = require('../src/catalog');
const { product } = require('./helpers');

const counts = (tags) => new Map(Object.entries(tags));
const renames = (clusters) => clusters.flatMap((c) => c.members.map((m) => `${m.tag}>${c.keep}:${m.kind}`)).sort();

test('spacing, punctuation and accents do not count', () => {
  for (const tag of ['T-Shirt', 't shirt', 'tshirt', 'T_shirt ']) assert.strictEqual(looseKey(tag), 'tshirt');
  assert.strictEqual(looseKey('Café'), looseKey('cafe'));
  assert.strictEqual(looseKey('Black & White'), looseKey('black and white'));
});

test('differences that carry meaning are kept', () => {
  assert.notStrictEqual(looseKey('1-2'), looseKey('12'));
  assert.notStrictEqual(looseKey('size 1.5'), looseKey('size 15'));
  assert.notStrictEqual(looseKey('A+'), looseKey('A'));
  assert.notStrictEqual(looseKey('50%'), looseKey('50'));
  assert.notStrictEqual(looseKey('#1'), looseKey('1'));
  // Japanese voicing marks change the word, unlike Latin accents.
  assert.notStrictEqual(looseKey('か'), looseKey('が'));
});

test('clusters case, punctuation and plural variants and keeps the most used', () => {
  const clusters = clusterTags(counts({ Sale: 5, sale: 2, 'T-Shirt': 4, 't shirt': 1, Dresses: 1, Dress: 3, Berries: 2, berry: 1 }));
  assert.deepStrictEqual(renames(clusters), [
    'Dresses>Dress:plural',
    'berry>Berries:plural',
    'sale>Sale:case-or-spacing',
    't shirt>T-Shirt:punctuation',
  ]);
});

test('short and unrelated tags are not merged', () => {
  assert.deepStrictEqual(renames(clusterTags(counts({ XS: 1, X: 1, glass: 1, gloss: 1, '***': 1, '---': 1 }))), []);
});

test('a tag a collection depends on wins over a more used spelling', () => {
  const references = new Map([['summer-sale', ['Summer']]]);
  const [cluster] = clusterTags(counts({ 'Summer Sale': 40, 'summer-sale': 2 }), references);
  assert.strictEqual(cluster.keep, 'summer-sale');
});

test('rows block a tag in use and flag a target that changes a collection', () => {
  const references = new Map([['sale', ['On sale']], ['on-sale', ['Clearance']]]);
  const map = counts({ sale: 3, Sales: 9, 'on-sale': 1, 'On Sale': 2 });
  const rows = buildRows(clusterTags(map, references), map, references, new Map([['Sales', ['sections/a.liquid']]]));
  const bySource = Object.fromEntries(rows.map((r) => [r.oldTag, r]));
  assert.strictEqual(bySource.Sales.newTag, 'sale');
  assert.strictEqual(bySource.Sales.status, 'proposed');
  assert.match(bySource.Sales.notes, /can change what is in On sale/);
  assert.match(bySource.Sales.notes, /sections\/a\.liquid/);
  assert.strictEqual(bySource['On Sale'].newTag, 'on-sale');

  const blocked = buildRows([{ keep: 'x', members: [{ tag: 'sale', kind: 'ai' }] }], map, references);
  assert.strictEqual(blocked[0].status, 'blocked');
});

test('tag references cover sources, exclusions, unknown conditions and ruleSet', () => {
  const references = tagReferences([
    { title: 'A', ruleSet: { rules: [{ column: 'TAG', condition: 'Old Rule' }, { column: 'TITLE', condition: 'no' }] }, sources: [] },
    {
      title: 'B',
      ruleSet: null,
      sources: [
        {
          inclusion: { conditions: [{ tagValues: ['In'] }, { unknownValues: ['Mystery'] }, {}] },
          exclusion: { conditions: [{ excludedTagValues: ['Out'] }, { excludedUnknownValues: null }] },
        },
        {},
      ],
    },
  ]);
  assert.deepStrictEqual([...references.keys()].sort(), ['in', 'mystery', 'old rule', 'out']);
});

test('invalid new tags are named', () => {
  assert.match(tagProblem(''), /empty/);
  assert.match(tagProblem('a,b'), /comma/);
  assert.match(tagProblem('x'.repeat(256)), /longer/);
  assert.strictEqual(tagProblem('Sale'), null);
});

test('countTags counts products per tag', () => {
  assert.deepStrictEqual([...countTags([product(1, ['a', 'b']), product(2, ['a'])])], [['a', 2], ['b', 1]]);
});
