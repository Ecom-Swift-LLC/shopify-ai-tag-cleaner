'use strict';

const { parseCsv, toCsv } = require('./csv');

const COLUMNS = ['approve', 'old_tag', 'new_tag', 'kind', 'products', 'status', 'notes'];
const BOM = '﻿';

// A cell starting with one of these runs as a formula in spreadsheet programs. An
// apostrophe is added on the way out and removed on the way back.
const FORMULA = /^[=+\-@\t\r]/;
const guard = (value) => (FORMULA.test(value) ? `'${value}` : value);
const unguard = (value) => (value.startsWith("'") && FORMULA.test(value.slice(1)) ? value.slice(1) : value);

function draftsToCsv(rows) {
  const body = rows.map((r) => ['', r.oldTag, r.newTag, r.kind, r.products, r.status, r.notes]
    .map((cell) => guard(String(cell ?? ''))));
  return BOM + toCsv([COLUMNS, ...body]);
}

// old_tag and new_tag are not trimmed: a stray space is exactly what a row may be fixing.
function parseDraftsCsv(text) {
  const [header, ...lines] = parseCsv(text);
  if (!header) return { rows: [], error: 'The file is empty.' };
  const names = header.map((h) => h.trim().toLowerCase());
  const absent = ['approve', 'old_tag', 'new_tag'].filter((c) => !names.includes(c));
  if (absent.length) {
    return { rows: [], error: `Missing column(s): ${absent.join(', ')}. Keep the comma-separated layout when saving.` };
  }
  const rows = lines.map((cols, i) => {
    const row = { line: i + 2 };
    names.forEach((name, c) => {
      const value = unguard(cols[c] ?? '');
      row[name] = name === 'old_tag' ? value : value.trim();
    });
    return row;
  });
  return { rows, error: null };
}

// The tags each product had before the write, one row per product.
function backupToCsv(changes) {
  const body = changes.map((c) => [c.productId, guard(c.title), guard(c.tags.join(', '))]);
  return BOM + toCsv([['product_id', 'product_title', 'tags_before'], ...body]);
}

module.exports = { COLUMNS, draftsToCsv, parseDraftsCsv, backupToCsv };
