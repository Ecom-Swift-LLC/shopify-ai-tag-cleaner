'use strict';

const { PRODUCTS, COLLECTIONS, PRODUCT_TAGS, TAGS_ADD, TAGS_REMOVE } = require('./queries');
const { fold } = require('./tags');

async function paginate(shopify, query, field, variables = {}) {
  const nodes = [];
  let cursor = null;
  do {
    const data = await shopify.query(query, { ...variables, cursor });
    const page = data[field];
    nodes.push(...page.nodes);
    cursor = page.pageInfo.hasNextPage ? page.pageInfo.endCursor : null;
  } while (cursor);
  return nodes;
}

const fetchProducts = (shopify, { query = null } = {}) => paginate(shopify, PRODUCTS, 'products', { query });

// Every tag value a collection depends on, as Map(folded tag -> [collection titles]).
// Exclusion conditions and condition types this version does not know are included: when in
// doubt the tag is treated as in use.
function tagReferences(collections) {
  const references = new Map();
  const add = (value, title) => {
    const key = fold(value);
    if (!key) return;
    if (!references.has(key)) references.set(key, []);
    if (!references.get(key).includes(title)) references.get(key).push(title);
  };
  for (const collection of collections) {
    for (const rule of collection.ruleSet?.rules || []) {
      if (rule.column === 'TAG') add(rule.condition, collection.title);
    }
    for (const source of collection.sources || []) {
      const conditions = [...(source.inclusion?.conditions || []), ...(source.exclusion?.conditions || [])];
      for (const c of conditions) {
        const values = [c.tagValues, c.unknownValues, c.excludedTagValues, c.excludedUnknownValues];
        for (const value of values.flatMap((v) => v || [])) add(value, collection.title);
      }
    }
  }
  return references;
}

const fetchTagReferences = async (shopify) => tagReferences(await paginate(shopify, COLLECTIONS, 'collections'));

async function mutate(shopify, query, field, id, tags) {
  const errors = (await shopify.query(query, { id, tags }))[field].userErrors;
  if (errors.length) throw new Error(errors.map((e) => e.message).join('; '));
}

// Changes one product. New tags go on before old ones come off, so a failure leaves the
// product with both. The exception is a change of letter case only: Shopify may treat the
// two spellings as one tag, so the old one has to come off first.
async function changeTags(shopify, { productId, remove, add }) {
  const removing = new Set(remove.map(fold));
  const addFirst = add.filter((tag) => !removing.has(fold(tag)));
  const addAfter = add.filter((tag) => removing.has(fold(tag)));

  if (addFirst.length) await mutate(shopify, TAGS_ADD, 'tagsAdd', productId, addFirst);
  await mutate(shopify, TAGS_REMOVE, 'tagsRemove', productId, remove);
  if (addAfter.length) {
    try {
      await mutate(shopify, TAGS_ADD, 'tagsAdd', productId, addAfter);
    } catch (err) {
      throw new Error(`${err.message}. The old tag was removed: add ${addAfter.join(', ')} back by hand.`);
    }
  }

  const tags = (await shopify.query(PRODUCT_TAGS, { id: productId })).product?.tags || [];
  const missing = add.filter((tag) => !tags.some((t) => fold(t) === fold(tag)));
  if (missing.length) throw new Error(`after writing, the product does not carry: ${missing.join(', ')}`);
}

module.exports = { fetchProducts, fetchTagReferences, tagReferences, changeTags };
