'use strict';

const fs = require('fs');
const path = require('path');

const escapeRegExp = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Locale files are translations, not tag logic.
function themeFiles(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    if (entry.name === 'node_modules' || entry.name === 'locales' || entry.name.startsWith('.')) return [];
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return themeFiles(full);
    return /\.(liquid|json|js)$/i.test(entry.name) ? [full] : [];
  });
}

// Which theme files name a tag as a quoted string, for example product.tags contains 'sale'.
// Returns Map(tag -> [relative paths]). A tag built from parts at run time is not found.
function scanTheme(dir, tags) {
  const files = themeFiles(dir).map((file) => ({
    name: path.relative(dir, file).split(path.sep).join('/'),
    text: fs.readFileSync(file, 'utf8'),
  }));
  const mentions = new Map();
  for (const tag of tags) {
    const quoted = new RegExp(`(["'])${escapeRegExp(tag)}\\1`, 'i');
    const hits = files.filter((file) => quoted.test(file.text)).map((file) => file.name);
    if (hits.length) mentions.set(tag, hits);
  }
  return mentions;
}

module.exports = { scanTheme };
