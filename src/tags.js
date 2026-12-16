'use strict';

const MAX_TAG_LENGTH = 255;

// How tags are compared here: letter case and surrounding space do not count.
const fold = (tag) => String(tag ?? '').trim().toLowerCase();

const spaced = (tag) => fold(tag).replace(/\s+/g, ' ');

// The spelling-insensitive form of a tag. Accents on Latin letters, spaces and punctuation
// are ignored. Marks in other scripts are kept, as are + # % and any separator between two
// digits, so that "1-2" and "12" or "A+" and "A" stay different.
function looseKey(tag) {
  return fold(tag)
    .normalize('NFKD')
    .replace(/(\p{Script=Latin})\p{M}+/gu, '$1')
    .normalize('NFC')
    .replace(/&/g, ' and ')
    .replace(/(?<=\p{N})[^\p{L}\p{N}+#%]+(?=\p{N})/gu, '\u0001')
    .replace(/[^\p{L}\p{M}\p{N}+#%\u0001]+/gu, '');
}

function pluralForms(key) {
  if (key.length < 3) return [];
  const forms = [`${key}s`];
  if (/(s|x|z|ch|sh)$/.test(key)) forms.push(`${key}es`);
  if (/[^aeiou]y$/.test(key)) forms.push(`${key.slice(0, -1)}ies`);
  return forms;
}

// Map(tag -> number of products carrying it)
function countTags(products) {
  const counts = new Map();
  for (const product of products) {
    for (const tag of product.tags) counts.set(tag, (counts.get(tag) || 0) + 1);
  }
  return counts;
}

// The spelling to keep: one a collection depends on, then the most used, then one with a
// capital letter.
function preferred(tags, counts, references) {
  const score = (tag) => [references.has(fold(tag)) ? 1 : 0, counts.get(tag) || 0, /\p{Lu}/u.test(tag) ? 1 : 0];
  return [...tags].sort((a, b) => {
    const [sa, sb] = [score(a), score(b)];
    for (let i = 0; i < sa.length; i += 1) if (sa[i] !== sb[i]) return sb[i] - sa[i];
    return a < b ? -1 : 1;
  })[0];
}

// Groups the spellings of one word. Returns [{ keep, members: [{ tag, kind }] }], including
// groups of one, which have no members.
function clusterTags(counts, references = new Map()) {
  const byKey = new Map();
  for (const tag of counts.keys()) {
    const key = looseKey(tag) || `\u0002${tag}`;
    if (!byKey.has(key)) byKey.set(key, []);
    byKey.get(key).push(tag);
  }

  const root = new Map([...byKey.keys()].map((key) => [key, key]));
  const find = (key) => (root.get(key) === key ? key : find(root.get(key)));
  for (const key of byKey.keys()) {
    for (const form of pluralForms(key)) {
      if (byKey.has(form) && find(form) !== find(key)) root.set(find(form), find(key));
    }
  }

  const groups = new Map();
  for (const [key, tags] of byKey) {
    const top = find(key);
    if (!groups.has(top)) groups.set(top, []);
    groups.get(top).push(...tags);
  }

  return [...groups.values()].map((tags) => {
    const keep = preferred(tags, counts, references);
    const members = tags.filter((tag) => tag !== keep).map((tag) => {
      let kind = 'plural';
      if (spaced(tag) === spaced(keep)) kind = 'case-or-spacing';
      else if (looseKey(tag) === looseKey(keep)) kind = 'punctuation';
      return { tag, kind };
    });
    return { keep, members };
  });
}

// One row per tag that would be renamed.
function buildRows(clusters, counts, references = new Map(), mentions = new Map()) {
  const rows = [];
  for (const { keep, members } of clusters) {
    for (const { tag, kind, reason } of members) {
      const notes = [];
      const usedBy = references.get(fold(tag));
      if (usedBy) notes.push(`blocked: a collection condition uses this tag (${usedBy.join(', ')})`);
      const joins = references.get(fold(keep));
      if (!usedBy && joins) notes.push(`check: adding "${keep}" can change what is in ${joins.join(', ')}`);
      const files = mentions.get(tag);
      if (files) notes.push(`check: named in theme file ${files.join(', ')}`);
      if (reason) notes.push(`reason given: ${reason}`);
      rows.push({
        oldTag: tag,
        newTag: keep,
        kind,
        products: counts.get(tag) || 0,
        status: usedBy ? 'blocked' : 'proposed',
        notes: notes.join('; '),
      });
    }
  }
  const order = (r) => `${r.status === 'blocked' ? 1 : 0}${fold(r.newTag)}\u0000${r.oldTag}`;
  return rows.sort((a, b) => (order(a) < order(b) ? -1 : 1));
}

function tagProblem(tag) {
  if (!tag) return 'new_tag is empty';
  if (tag.includes(',')) return 'a tag cannot contain a comma';
  if (tag.length > MAX_TAG_LENGTH) return `a tag cannot be longer than ${MAX_TAG_LENGTH} characters`;
  return null;
}

module.exports = { MAX_TAG_LENGTH, fold, looseKey, countTags, preferred, clusterTags, buildRows, tagProblem };
