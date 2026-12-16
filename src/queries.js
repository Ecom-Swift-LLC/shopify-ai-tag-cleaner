'use strict';

// Every operation here was validated against the 2026-07 Admin GraphQL schema.

const PRODUCTS = `
query TagCleanupProducts($cursor: String, $query: String) {
  products(first: 100, after: $cursor, query: $query) {
    pageInfo { hasNextPage endCursor }
    nodes { id title tags }
  }
}`;

// Collection.sources is the current model. ruleSet is deprecated, but it is read as well so
// that an older tag rule is not missed.
const COLLECTIONS = `
query TagCleanupCollections($cursor: String) {
  collections(first: 50, after: $cursor) {
    pageInfo { hasNextPage endCursor }
    nodes {
      id
      title
      ruleSet { rules { column condition } }
      sources {
        ... on CollectionConditionsSource {
          inclusion {
            conditions {
              ... on CollectionSourceInclusionConditionProductTag { tagValues: values }
              ... on CollectionSourceInclusionConditionUnknown { unknownValues: values }
            }
          }
          exclusion {
            conditions {
              ... on CollectionSourceExclusionConditionProductTag { excludedTagValues: values }
              ... on CollectionSourceExclusionConditionUnknown { excludedUnknownValues: values }
            }
          }
        }
      }
    }
  }
}`;

const PRODUCT_TAGS = `
query TagCleanupProductTags($id: ID!) {
  product(id: $id) { id tags }
}`;

const TAGS_ADD = `
mutation TagCleanupAdd($id: ID!, $tags: [String!]!) {
  tagsAdd(id: $id, tags: $tags) { userErrors { field message } }
}`;

const TAGS_REMOVE = `
mutation TagCleanupRemove($id: ID!, $tags: [String!]!) {
  tagsRemove(id: $id, tags: $tags) { userErrors { field message } }
}`;

module.exports = { PRODUCTS, COLLECTIONS, PRODUCT_TAGS, TAGS_ADD, TAGS_REMOVE };
