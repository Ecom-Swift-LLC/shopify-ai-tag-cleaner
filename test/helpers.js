'use strict';

// Test doubles: a fake Shopify Admin client holding products and collections in memory, and
// a fake Anthropic client that returns canned structured output.

const product = (n, tags, title = `Product ${n}`) => ({ id: `gid://shopify/Product/${n}`, title, tags });

const tagCollection = (title, values) => ({
  id: `gid://shopify/Collection/${title.length}`,
  title,
  ruleSet: null,
  sources: [{ inclusion: { conditions: [{ tagValues: values }] }, exclusion: null }],
});

// Like Shopify, tags on one product are unique regardless of letter case: adding "sale" to
// a product that has "Sale" changes nothing.
function fakeShopify(products, { collections = [], fail = () => null, pageSize = 2 } = {}) {
  const calls = [];
  const same = (a, b) => a.toLowerCase() === b.toLowerCase();
  const page = (items, cursor) => {
    const start = cursor ? Number(cursor) : 0;
    const end = Math.min(start + pageSize, items.length);
    return {
      nodes: structuredClone(items.slice(start, end)),
      pageInfo: { hasNextPage: end < items.length, endCursor: String(end) },
    };
  };
  return {
    calls,
    products,
    async query(query, variables) {
      const name = query.match(/(?:query|mutation) (\w+)/)[1];
      calls.push({ name, variables });
      const record = products.find((p) => p.id === variables.id);
      if (name === 'TagCleanupProducts') return { products: page(products, variables.cursor) };
      if (name === 'TagCleanupCollections') return { collections: page(collections, variables.cursor) };
      if (name === 'TagCleanupProductTags') return { product: structuredClone(record) };
      const field = name === 'TagCleanupAdd' ? 'tagsAdd' : 'tagsRemove';
      const problem = fail(name, variables);
      if (problem) return { [field]: { userErrors: [{ field: ['tags'], message: problem }] } };
      if (name === 'TagCleanupAdd') {
        for (const tag of variables.tags) if (!record.tags.some((t) => same(t, tag))) record.tags.push(tag);
      } else {
        record.tags = record.tags.filter((t) => !variables.tags.some((r) => same(t, r)));
      }
      return { [field]: { userErrors: [] } };
    },
  };
}

function message(json, extra = {}) {
  return {
    id: 'msg_1',
    type: 'message',
    role: 'assistant',
    model: 'claude-opus-5-5',
    stop_reason: 'end_turn',
    content: [{ type: 'text', text: typeof json === 'string' ? json : JSON.stringify(json) }],
    usage: { input_tokens: 10, output_tokens: 10 },
    ...extra,
  };
}

function fakeAnthropic(groups) {
  const requests = [];
  const create = async (request) => {
    requests.push(request);
    return message({ groups });
  };
  return { requests, messages: { create }, beta: { messages: { create } } };
}

function io() {
  const out = [];
  const files = new Map();
  return {
    files,
    text: () => out.join(''),
    deps: {
      env: {},
      out: (t) => out.push(t),
      now: () => new Date('2026-01-02T03:04:05.000Z'),
      readFile: (p) => {
        if (!files.has(p)) throw new Error(`no file ${p}`);
        return files.get(p);
      },
      writeFile: (p, t) => files.set(p, t),
    },
  };
}

module.exports = { product, tagCollection, fakeShopify, message, fakeAnthropic, io };
