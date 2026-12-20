---
title: "EF Core 11 cheat sheet"
description: "Quick reference for EF Core 11: new query features, vector search, performance wins, and migration notes from EF Core 8/9/10."
tagline: "The parts of EF Core 11 worth remembering."
pubDate: 2026-04-18
updatedDate: 2026-12-20
indexTags:
  - "ef-core"
  - "ef-core-11"
  - "efcore"
  - "efcore-11"
  - "entity-framework"
---

This pillar indexes posts about **EF Core 11** - new query features, vector search, performance work, and migration notes from EF Core 8, 9, or 10.

## What to read first

Start with [SQL Server vector search over DiskANN indexes](/2026/04/efcore-11-sql-server-vector-search-diskann-indexes/) and [Cosmos DB transactional batches on by default](/2026/04/efcore-11-cosmos-transactional-batches/); on Cosmos, [the generated id escaping change](/2026/09/migrate-an-ef-core-cosmos-app-after-the-generated-id-escaping-change/) needs a migration before you upgrade. Before you model, [TPH vs TPT vs TPC](/2026/07/tph-vs-tpt-vs-tpc-inheritance-mapping-in-ef-core-11/) and [complex types vs owned entities](/2026/07/complex-types-vs-owned-entities-in-ef-core-11/) settle the schema shape, and [optimistic concurrency with a rowversion token](/2026/08/how-to-implement-optimistic-concurrency-with-a-rowversion-token-in-ef-core-11/) stops lost updates; the failure it prevents is [a 23505 duplicate-key violation](/2026/08/fix-23505-duplicate-key-value-violates-unique-constraint-on-a-concurrent-ef-core-insert/).

For query work, [pruned reference joins in split queries](/2026/04/efcore-11-preview-3-prunes-reference-joins-split-queries/) and [Contains translating to JSON_CONTAINS](/2026/04/efcore-11-json-contains-sql-server-2025/) change the generated SQL, and [native json vs nvarchar(max)](/2026/09/json-vs-nvarchar-max-for-storing-json-in-sql-server-with-ef-core-11/) decides whether you get them. Surprises: [`ThenInclude` navigations null after `ToList()`](/2026/11/why-ef-core-theninclude-navigations-are-null-after-tolist/) point to a non-unique foreign key, [`FromSql` ignores `HasColumnName`](/2026/12/fix-fromsql-ignores-hascolumnname-on-a-complex-property-in-ef-core/) on complex properties, [concurrent reads on one DbContext](/2026/11/why-does-ef-core-forbid-concurrent-reads-on-one-dbcontext-even-with-asnotracking/) fail even with `AsNoTracking`, and [`AddDbContextPool` pools contexts, not connections](/2026/12/when-does-ef-core-open-and-close-the-database-connection/). For hot paths, see [N+1 detection](/2026/05/how-to-detect-n-plus-1-queries-in-ef-core-11/) and [compiled queries](/2026/05/how-to-use-compiled-queries-with-ef-core-for-hot-paths/); [ExecuteUpdate and ExecuteDelete for bulk writes](/2026/05/how-to-use-executeupdate-and-executedelete-for-bulk-writes-in-ef-core-11/) is the set-based path; dynamic setters need [`UpdateSettersBuilder`](/2026/11/migrate-dynamic-executeupdate-setters-to-ef-core-10/) since EF Core 10. On Npgsql, [enums sent as integers](/2026/11/fix-ef-core-npgsql-sends-enum-as-integer-instead-of-postgresql-enum/) need `MapEnum` inside `UseNpgsql`. Upgrading? [Migrate EF Core 6 to EF Core 11](/2026/06/migrate-ef-core-6-to-ef-core-11-breaking-changes/) is the checklist; scaffolding from 7 or earlier, [a SQL Server `date` now becomes `DateOnly`](/2026/10/what-decides-whether-ef-core-scaffolds-a-sql-server-date-as-dateonly-or-datetime/), and [a partial unique index scaffolds as one-to-one](/2026/11/fix-ef-core-scaffold-partial-unique-index-maps-one-to-one/).

## What's on this page

The list below auto-collects posts tagged with any of: `ef-core`, `ef-core-11`, `efcore`, `efcore-11`, `entity-framework`. Newest first.
