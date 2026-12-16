# shopify-ai-tag-cleaner

Merge messy Shopify product tags (`T-Shirt`, `t shirt`, `cotton`, `Cotton`) through a review CSV, without silently breaking the collections that depend on them.

We built this because tags pile up: every import, app and staff member adds a spelling of their own. Cleaning them is risky, since a smart collection matching `summer-sale` can lose or gain products when you rename something. This tool reads your collection conditions first and refuses to remove a tag that one of them uses.

**Free audit for your own store while you're here:** [audit.ecomswiftllc.com](https://audit.ecomswiftllc.com/?utm_source=github&utm_medium=repo&utm_campaign=shopify-ai-tag-cleaner) checks SEO, speed, CRO and AI visibility in one pass.

## Example

The output below comes from a five-product sample catalog with a mock store and a canned model answer. `satc audit` is read-only and needs no AI key:

```
$ satc audit
Scanned 5 product(s): 10 distinct tags, 6 used on one product only.
  rename   cotton -> Cotton  (case-or-spacing, 1 product(s))
  rename   Hoodies -> Hoodie  (plural, 1 product(s))
  rename   Summer Sale -> summer-sale  (punctuation, 1 product(s))
           check: adding "summer-sale" can change what is in Summer Sale
  rename   t shirt -> T-Shirt  (punctuation, 1 product(s))
```

Put the proposals in a CSV, and optionally ask Claude for the synonyms that spelling rules cannot see:

```
$ satc draft --out tags.csv --ai
Wrote 5 row(s) to tags.csv: 4 proposed, 1 blocked.
Review the file, put "yes" in the approve column, then run: satc apply tags.csv
```

The blocked row is the point of the tool. Claude suggested `gray` -> `Grey`, but a collection still matches on `gray`:

```
,gray,Grey,ai,1,blocked,blocked: a collection condition uses this tag (Grey edit); reason given: US and UK spelling
```

Approve the other four and preview the change per product:

```
$ satc apply tags.csv
  change   Ringer Tee: -[cotton, Summer Sale, t shirt] +[Cotton, summer-sale, T-Shirt]
  change   Pullover: -[Hoodies] +[Hoodie]
Dry run: 2 product(s) to change, 0 invalid row(s). Add --write to apply.
```

[`examples/tags.sample.csv`](examples/tags.sample.csv) is the file from this run.

## Features

- **Finds spellings without AI.** Letter case, spaces, punctuation, Latin accents and simple plurals. Differences such as `1-2` and `12`, or `A+` and `A`, are kept apart.
- **Collection-aware.** Reads tag conditions from collection sources (including exclusions) and from older smart collection rules. A tag in use is never removed, and the check runs again at apply time.
- **Warns when a collection would change.** If the tag you are keeping is used by a collection, the row says which one, because products receiving it can enter or leave.
- **Theme check, optional.** `--theme <dir>` flags tags that theme files name as quoted strings, such as `product.tags contains 'gray'`.
- **Claude for synonyms, optional.** `--ai` proposes misspellings and regional spellings. It can only pick from your existing tags, and merges that change a number are dropped.
- **A human approves every change.** `apply` touches only rows with `yes` in the `approve` column, and is a dry run until you add `--write`.
- **Careful writes.** The new tag goes on before the old one comes off. A letter-case change has to remove first, and a failure there names the tag to restore.
- **Backup first.** The previous tags of every product about to change are saved to a CSV before the first write.
- **Built for real catalogs.** Paginates the whole store and retries HTTP 429, 5xx and `THROTTLED` responses.

## Installation

```bash
npm install -g github:Ecom-Swift-LLC/shopify-ai-tag-cleaner
satc --help
```

Or from a clone:

```bash
git clone https://github.com/Ecom-Swift-LLC/shopify-ai-tag-cleaner.git
cd shopify-ai-tag-cleaner
npm install
node bin/satc.js --help
```

Requires Node.js 18+. The only dependency is the official Anthropic SDK (`@anthropic-ai/sdk`), used by `draft --ai`.

### Credentials

You need an Admin API access token for your store with these scopes:

| Scope | Needed for |
| --- | --- |
| `read_products` | `audit`, `draft`, `apply` |
| `write_products` | `apply --write` |

For `draft --ai`, create an API key in the [Claude Console](https://platform.claude.com/).

```bash
export SHOPIFY_STORE_DOMAIN=my-store.myshopify.com
export SHOPIFY_ADMIN_ACCESS_TOKEN=shpat_xxxxxxxxxxxxxxxxxxxxxxxxxxxx
export ANTHROPIC_API_KEY=sk-ant-xxxxxxxx      # draft --ai only
```

In PowerShell, use `$env:SHOPIFY_STORE_DOMAIN = "my-store.myshopify.com"` and the same form for the other two.

## Usage

```
satc audit [--theme <dir>] [--query <search>] [--json]
satc draft --out <tags.csv> [--ai] [--theme <dir>] [--query <search>]
           [--model <id>] [--no-fallback]
satc apply <tags.csv> [--write] [--backup <file>]
```

| Option | Command | What it does |
| --- | --- | --- |
| `--theme` | audit, draft | Flag tags that files in this theme folder mention |
| `--query` | audit, draft | Shopify product search, for example `status:active` |
| `--json` | audit | Machine-readable report |
| `--ai` | draft | Also ask Claude for synonyms and misspellings |
| `--model` | draft | Claude model id, default `claude-opus-5-5` |
| `--no-fallback` | draft | Turn off the server-side refusal fallback |
| `--write` | apply | Actually update the store |
| `--backup` | apply | Where to save the previous tags |

`audit` exits with code `1` when it finds something to rename, so it can run on a schedule.

In the CSV you can change `new_tag` to any spelling you prefer, or add your own rows: only `approve`, `old_tag` and `new_tag` are read. `apply` always works on the whole catalog, even if you drafted with `--query`.

### Cost and privacy

`audit`, `apply` and a plain `draft` make no AI requests. `draft --ai` makes one request, containing your distinct tags and how many products carry each. It sends no product titles, customers or orders. It is limited to 1,500 distinct tags per run. Check current prices on [Anthropic's pricing page](https://www.anthropic.com/pricing); `--model claude-haiku-5-5` costs less than the default.

### As a library

```js
const { ShopifyGraphQLClient, fetchProducts, fetchTagReferences, countTags, clusterTags, buildRows } =
  require('shopify-ai-tag-cleaner');

async function main() {
  const shopify = new ShopifyGraphQLClient({
    shop: process.env.SHOPIFY_STORE_DOMAIN,
    accessToken: process.env.SHOPIFY_ADMIN_ACCESS_TOKEN,
  });
  const counts = countTags(await fetchProducts(shopify));
  const references = await fetchTagReferences(shopify);
  console.log(buildRows(clusterTags(counts, references), counts, references));
}

main();
```

**Messy tags are rarely the only thing hiding products.** If collections, filters or search are not showing what you expect, the [free store audit](https://audit.ecomswiftllc.com/?utm_source=github&utm_medium=repo&utm_campaign=shopify-ai-tag-cleaner) is a quick second look at how your store reads to shoppers and search engines.

## What it does NOT do

- **Doesn't see every use of a tag.** Apps, Shopify Flow, search and filter settings, customer segments, feeds and external scripts may rely on tags. Only collection conditions block a row. Check the rest before approving.
- **The theme check is a text search.** It finds quoted tag names in `.liquid`, `.json` and `.js` files. A tag assembled from parts, or written in a `split` list, is missed. It flags, it does not block.
- **Doesn't touch customer, order or article tags.** Product tags only.
- **Doesn't delete junk tags.** It renames.
- **Doesn't guarantee letter case.** Shopify may keep an earlier spelling's case. Run `audit` again after applying.
- **Doesn't edit collections or themes.** A blocked tag stays blocked until you change the condition yourself.
- **No one-command undo.** The backup CSV lists each product's previous tags.
- **Doesn't judge meaning on its own.** Plurals and AI suggestions can be wrong (`new` and `news` look like a plural pair). Read every row.
- **Has not been run against a live store or the live Claude API.** The tests use a mock Shopify client and canned model answers, plus one check of the request the Anthropic SDK builds. The GraphQL operations were validated against the 2026-07 Admin API schema. Try it on a few rows first.

## FAQ

**Can't I do this in the Shopify admin?**
Yes, the bulk editor can add and remove tags, and for a handful that is the simplest way. This tool is for finding the variants across a whole catalog and checking collections before you change them.

**Why is a row blocked?**
A collection includes or excludes products by that tag. Update the collection to the new spelling, then draft again.

**Does it work without a Claude key?**
Yes. Only `draft --ai` needs one.

**Want to see what else your catalog is missing?** Our [free Shopify tools](https://www.ecomswiftllc.com/free-tools) cover more of the checklist.

## Related Shopify tools

- [`shopify-metafields-manager`](https://github.com/Ecom-Swift-LLC/shopify-metafields-manager): move structured data out of tags and into metafields you can manage in bulk.
- [`shopify-ai-metafield-filler`](https://github.com/Ecom-Swift-LLC/shopify-ai-metafield-filler): fills empty product metafields from the product text.
- [`shopify-ai-product-categorizer`](https://github.com/EcomswiftLLC/shopify-ai-product-categorizer): files uncategorized products into Shopify's taxonomy.
- [`shopify-product-csv-linter`](https://github.com/EcomswiftLLC/shopify-product-csv-linter): checks a product CSV before you import it.
- [`shopify-ai-seo-meta-writer`](https://github.com/Ecom-Swift-LLC/shopify-ai-seo-meta-writer): the same draft, review and apply workflow for SEO titles and descriptions.

## Contributing

Issues and pull requests are welcome, especially tag pairs it merges when it should not.

```bash
npm install
npm test
```

## Roadmap

- Customer and order tags.
- A restore command that reads the backup CSV.

## Need help?

This project is maintained by **Ecom Swift LLC**, a Shopify Partner.

- 🛍️ Shopify Partner Directory: https://www.shopify.com/partners/directory/partner/waowy
- ✉️ Email: support@ecomswiftllc.com
- 💬 WhatsApp: https://wa.me/16312511767

## License

MIT © Ecom Swift LLC

---

Want your catalog cleaned up without breaking collections? [Get a free store audit](https://audit.ecomswiftllc.com/?utm_source=github&utm_medium=repo&utm_campaign=shopify-ai-tag-cleaner) (SEO, speed, CRO, AI visibility) or browse our other [free Shopify tools](https://www.ecomswiftllc.com/free-tools). We're **Ecom Swift LLC**, a Shopify Partner Agency: [www.ecomswiftllc.com](https://www.ecomswiftllc.com).
