'use strict';

const fs = require('fs');
const { ShopifyGraphQLClient } = require('./graphql-client');
const { fetchProducts, fetchTagReferences, changeTags } = require('./catalog');
const { countTags, clusterTags, buildRows } = require('./tags');
const { addSynonyms, DEFAULT_MODEL } = require('./ai');
const { draftsToCsv, parseDraftsCsv, backupToCsv } = require('./drafts');
const { isApproved, planApply } = require('./plan');
const { scanTheme } = require('./theme');
const pkg = require('../package.json');

const HELP = `satc - clean up messy Shopify product tags, with review

Usage:
  satc audit [--theme <dir>] [--query <search>] [--json]
  satc draft --out <tags.csv> [--ai] [--theme <dir>] [--query <search>]
             [--model <id>] [--no-fallback]
  satc apply <tags.csv> [--write] [--backup <file>]
  satc --help | --version

Commands:
  audit  List tags that are spellings of one another. Read-only, no AI.
  draft  Put the proposed renames into a review CSV. Nothing in the store changes.
  apply  Rename the tags you marked "yes" in the approve column.
         Dry run unless --write is given.

Options:
  --theme <dir>     audit, draft: flag tags that theme files mention
  --query <search>  audit, draft: Shopify product search, for example "status:active"
  --json            audit: machine-readable report
  --out <file>      draft: CSV file to write
  --ai              draft: also ask Claude for synonyms and misspellings
  --model <id>      draft: Claude model (default ${DEFAULT_MODEL})
  --no-fallback     draft: do not use the server-side refusal fallback
  --write           apply: actually update the store
  --backup <file>   apply: where to save the old tags (default tags-backup-<time>.csv)

Environment:
  SHOPIFY_STORE_DOMAIN        my-store.myshopify.com
  SHOPIFY_ADMIN_ACCESS_TOKEN  Admin API token (see README for scopes)
  ANTHROPIC_API_KEY           Claude API key (draft --ai only)
`;

const VALUED = new Set(['theme', 'query', 'out', 'model', 'backup']);
const SWITCHES = new Set(['json', 'ai', 'no-fallback', 'write', 'help', 'version']);

// Unknown options are an error, so a typo such as --wrte never silently changes what runs.
function parseArgs(argv) {
  const args = { _: [], flags: {} };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '-h') args.flags.help = true;
    else if (!arg.startsWith('--')) args._.push(arg);
    else {
      const name = arg.slice(2);
      if (VALUED.has(name)) {
        const value = argv[i + 1];
        if (value === undefined || value.startsWith('--')) throw new Error(`--${name} needs a value`);
        args.flags[name] = value;
        i += 1;
      } else if (SWITCHES.has(name)) {
        args.flags[name] = true;
      } else {
        throw new Error(`Unknown option --${name}. Run satc --help.`);
      }
    }
  }
  return args;
}

function shopifyClient(deps) {
  if (deps.shopify) return deps.shopify;
  const { env } = deps;
  if (!env.SHOPIFY_STORE_DOMAIN || !env.SHOPIFY_ADMIN_ACCESS_TOKEN) {
    throw new Error('Set SHOPIFY_STORE_DOMAIN and SHOPIFY_ADMIN_ACCESS_TOKEN first (see README).');
  }
  return new ShopifyGraphQLClient({ shop: env.SHOPIFY_STORE_DOMAIN, accessToken: env.SHOPIFY_ADMIN_ACCESS_TOKEN });
}

function anthropicClient(deps) {
  if (deps.anthropic) return deps.anthropic;
  // Loaded only for `draft --ai`, so everything else works without any AI credentials.
  const Anthropic = require('@anthropic-ai/sdk');
  const AnthropicClient = Anthropic.default || Anthropic;
  return new AnthropicClient();
}

// The proposed renames for the store as it is now. Read-only.
async function propose(args, deps, anthropic = null) {
  const shopify = shopifyClient(deps);
  const products = await fetchProducts(shopify, { query: args.flags.query || null });
  const references = await fetchTagReferences(shopify);
  const counts = countTags(products);
  let clusters = clusterTags(counts, references);
  if (anthropic) {
    const ai = { model: args.flags.model || DEFAULT_MODEL, fallback: !args.flags['no-fallback'] };
    clusters = await addSynonyms(anthropic, clusters, counts, ai);
  }
  const renamed = clusters.flatMap((c) => c.members.map((m) => m.tag));
  const mentions = args.flags.theme ? scanTheme(args.flags.theme, renamed) : new Map();
  return {
    scanned: products.length,
    distinct: counts.size,
    once: [...counts.values()].filter((n) => n === 1).length,
    rows: buildRows(clusters, counts, references, mentions),
  };
}

async function runAudit(args, deps) {
  const report = await propose(args, deps);
  if (args.flags.json) {
    deps.out(`${JSON.stringify(report, null, 2)}\n`);
  } else {
    deps.out(`Scanned ${report.scanned} product(s): ${report.distinct} distinct tags, ${report.once} used on one product only.\n`);
    for (const r of report.rows) {
      const label = r.status === 'blocked' ? 'blocked' : 'rename ';
      deps.out(`  ${label}  ${r.oldTag} -> ${r.newTag}  (${r.kind}, ${r.products} product(s))\n`);
      if (r.notes) deps.out(`           ${r.notes}\n`);
    }
    if (!report.rows.length) deps.out('No two tags look like spellings of one another.\n');
  }
  return report.rows.length ? 1 : 0;
}

async function runDraft(args, deps) {
  const outPath = args.flags.out;
  if (!outPath) throw new Error('draft needs --out <file.csv>');
  const report = await propose(args, deps, args.flags.ai ? anthropicClient(deps) : null);
  deps.writeFile(outPath, draftsToCsv(report.rows));
  const blocked = report.rows.filter((r) => r.status === 'blocked').length;
  deps.out(`Wrote ${report.rows.length} row(s) to ${outPath}: ${report.rows.length - blocked} proposed, ${blocked} blocked.\n`);
  deps.out(`Review the file, put "yes" in the approve column, then run: satc apply ${outPath}\n`);
  return 0;
}

const describe = (c) => `${c.title}: -[${c.remove.join(', ')}]${c.add.length ? ` +[${c.add.join(', ')}]` : ''}`;

async function runApply(args, deps) {
  const file = args._[1];
  if (!file) throw new Error('apply needs a drafts CSV file');
  const { rows, error } = parseDraftsCsv(deps.readFile(file));
  if (error) throw new Error(error);
  if (!rows.some(isApproved)) {
    deps.out('No approved rows. Put "yes" in the approve column for the rows you want to apply.\n');
    return 0;
  }

  const shopify = shopifyClient(deps);
  // The whole catalog, not a search, so no product keeps an old spelling.
  const products = await fetchProducts(shopify);
  const { changes, invalid, unused } = planApply(rows, products, await fetchTagReferences(shopify));
  for (const item of invalid) deps.out(`  invalid  row ${item.line}  ${item.label}: ${item.reason}\n`);
  for (const row of unused) deps.out(`  nothing  row ${row.line}  no product carries "${row.old_tag}"\n`);

  if (!args.flags.write) {
    for (const change of changes) deps.out(`  change   ${describe(change)}\n`);
    deps.out(`Dry run: ${changes.length} product(s) to change, ${invalid.length} invalid row(s). Add --write to apply.\n`);
    return invalid.length ? 1 : 0;
  }
  if (!changes.length) {
    deps.out(`Nothing to change, ${invalid.length} invalid row(s).\n`);
    return invalid.length ? 1 : 0;
  }

  // Saved before the first write. A failure to save stops the run.
  const backup = args.flags.backup || `tags-backup-${deps.now().toISOString().replace(/[:.]/g, '-')}.csv`;
  deps.writeFile(backup, backupToCsv(changes));
  deps.out(`Saved the current tags of ${changes.length} product(s) to ${backup}\n`);

  let failed = 0;
  for (const change of changes) {
    try {
      await changeTags(shopify, change);
      deps.out(`  changed  ${describe(change)}\n`);
    } catch (err) {
      failed += 1;
      deps.out(`  failed   ${change.title}: ${err.message}\n`);
    }
  }
  deps.out(`${changes.length - failed} product(s) changed, ${failed} failed, ${invalid.length} invalid row(s).\n`);
  return failed || invalid.length ? 1 : 0;
}

const COMMANDS = { audit: runAudit, draft: runDraft, apply: runApply };

async function run(argv, overrides = {}) {
  const deps = {
    env: process.env,
    out: (text) => process.stdout.write(text),
    readFile: (file) => fs.readFileSync(file, 'utf8'),
    writeFile: (file, text) => fs.writeFileSync(file, text),
    now: () => new Date(),
    ...overrides,
  };
  const args = parseArgs(argv);
  if (args.flags.version) {
    deps.out(`${pkg.version}\n`);
    return 0;
  }
  const command = args._[0];
  if (args.flags.help || !command) {
    deps.out(HELP);
    return 0;
  }
  if (!COMMANDS[command]) throw new Error(`Unknown command "${command}". Run satc --help.`);
  return COMMANDS[command](args, deps);
}

module.exports = { run, parseArgs };
