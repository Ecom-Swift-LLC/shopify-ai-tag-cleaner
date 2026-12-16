'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { buildRequest, checkGroups, parseJsonResponse, addSynonyms } = require('../src/ai');
const { clusterTags } = require('../src/tags');
const { message, fakeAnthropic } = require('./helpers');

const counts = new Map(Object.entries({ Grey: 6, gray: 2, Grays: 1, 'Size 8': 3, 'Size 9': 1 }));

test('invented tags, repeats and different numbers are dropped', () => {
  const allowed = new Set(['a', 'b', 'c', 'Size 8', 'Size 9']);
  const groups = checkGroups(
    [
      { keep: 'a', merge: ['b', 'invented', 'a'], reason: 'x' },
      { keep: 'c', merge: ['b'], reason: 'b is taken' },
      { keep: 'Size 8', merge: ['Size 9'], reason: 'numbers differ' },
      { keep: 'nope', merge: ['c'], reason: 'unknown keep' },
    ],
    allowed,
  );
  assert.deepStrictEqual(groups, [{ keep: 'a', merge: ['b'], reason: 'x' }]);
});

test('a merged cluster brings its own spellings along', async () => {
  const client = fakeAnthropic([{ keep: 'Grey', merge: ['gray'], reason: 'regional\nspelling' }]);
  const clusters = await addSynonyms(client, clusterTags(counts), counts);
  const grey = clusters.find((c) => c.keep === 'Grey');
  assert.deepStrictEqual(grey.members.map((m) => [m.tag, m.kind, m.reason]), [
    ['gray', 'ai', 'regional spelling'],
    ['Grays', 'ai', 'regional spelling'],
  ]);
  assert.strictEqual(client.requests.length, 1);
  assert.match(client.requests[0].messages[0].content, /\["Grey",6\]/);
});

test('refusals and cut-off answers are errors', () => {
  assert.throws(() => parseJsonResponse(message({}, { stop_reason: 'refusal', stop_details: { category: 'cyber' } })), /declined/);
  assert.throws(() => parseJsonResponse(message({}, { stop_reason: 'max_tokens' })), /cut off/);
  assert.throws(() => parseJsonResponse(message('not json')), /valid JSON/);
});

test('a model without server-side fallback gets no fallback fields', () => {
  const request = buildRequest([['a', 1]], { model: 'claude-haiku-5-5' });
  assert.strictEqual(request.fallbacks, undefined);
  assert.strictEqual(request.betas, undefined);
});

test('the real SDK sends the expected request', async () => {
  const Anthropic = require('@anthropic-ai/sdk');
  const Client = Anthropic.default || Anthropic;
  let seen;
  const client = new Client({
    apiKey: 'test-key',
    maxRetries: 0,
    fetch: async (url, init) => {
      seen = { url: String(url), headers: new Headers(init.headers), body: JSON.parse(init.body) };
      return new Response(JSON.stringify(message({ groups: [{ keep: 'Grey', merge: ['gray'], reason: 'r' }] })), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    },
  });
  const clusters = await addSynonyms(client, clusterTags(counts), counts);
  assert.ok(clusters.some((c) => c.members.some((m) => m.tag === 'gray')));
  assert.match(seen.url, /\/v1\/messages/);
  assert.match(seen.headers.get('anthropic-beta'), /server-side-fallback-2026-07-01/);
  assert.strictEqual(seen.body.fallbacks, 'default');
  assert.strictEqual(seen.body.model, 'claude-opus-5-5');
  assert.strictEqual(seen.body.output_config.format.type, 'json_schema');
});
