'use strict';

const { fold, tagProblem } = require('./tags');

const isApproved = (row) => ['yes', 'y', 'true'].includes(String(row.approve).toLowerCase());

// Turns approved rows into per-product changes against the live store. Nothing is written
// here, and the status column of the file is ignored: collections are checked again.
function planApply(rows, products, references) {
  const approved = rows.filter(isApproved);
  const invalid = [];
  const accepted = [];
  const seen = new Set();

  for (const row of approved) {
    const reject = (reason) => invalid.push({ line: row.line, label: `${row.old_tag} -> ${row.new_tag}`, reason });
    const usedBy = references.get(fold(row.old_tag));
    const problem = tagProblem(row.new_tag);
    // The target is itself being renamed to something else.
    const chained = approved.find(
      (o) => o !== row
        && (o.old_tag === row.new_tag || (fold(o.old_tag) === fold(row.new_tag) && fold(o.new_tag) !== fold(row.new_tag))),
    );
    if (problem) reject(problem);
    else if (row.old_tag === row.new_tag) reject('old_tag and new_tag are the same');
    else if (usedBy) reject(`a collection condition uses "${row.old_tag}" (${usedBy.join(', ')}). Change the collection first.`);
    else if (seen.has(row.old_tag)) reject('a second approved row for the same old_tag');
    else if (chained) reject(`row ${chained.line} renames "${row.new_tag}" as well. Point both at the final tag.`);
    else {
      seen.add(row.old_tag);
      accepted.push(row);
    }
  }

  const changes = [];
  const used = new Set();
  for (const product of products) {
    const matches = accepted.filter((row) => product.tags.includes(row.old_tag));
    if (!matches.length) continue;
    matches.forEach((row) => used.add(row));
    const remove = matches.map((row) => row.old_tag);
    const staying = new Set(product.tags.filter((tag) => !remove.includes(tag)).map(fold));
    const add = [];
    for (const row of matches) {
      if (!staying.has(fold(row.new_tag))) {
        staying.add(fold(row.new_tag));
        add.push(row.new_tag);
      }
    }
    changes.push({ productId: product.id, title: product.title, tags: product.tags, remove, add });
  }

  const unused = accepted.filter((row) => !used.has(row));
  return { changes, invalid, unused };
}

module.exports = { isApproved, planApply };
