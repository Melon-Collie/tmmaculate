# Contributing

Setup and everyday commands are in the [README](README.md).

## Before you open a pull request

```bash
pnpm check
```

```bash
pnpm test:int
```

CI runs both, plus a production build and a smoke test of the Docker image.

## Conventions

- **TypeScript everywhere, strict.** Import local files with their `.ts`
  extension.
- **Formatting and linting are Biome's job.** Run `pnpm format`; don't argue
  with it by hand.
- **Every API route is declared with `createRoute`** from `@hono/zod-openapi`
  so it is validated and appears in the OpenAPI document. An endpoint that is
  not in the document is a bug.
- **Errors use one shape**: `{ "error": { "code", "message", "issues?" } }`.
- **Scoring math stays in `packages/scoring`**, is pure (no I/O), and is
  computed in integer hundredths so totals are exact.
- **Database changes go through migrations.** Edit
  `apps/api/src/db/schema.ts`, run `pnpm db:generate`, and commit the generated
  SQL. Never edit a migration that has been merged.
- **Tests that need Postgres are named `*.int.test.ts`**; everything else must
  pass with no database.

## Dependencies

pnpm refuses packages published in the last day and blocks install scripts
unless they are allowed in `pnpm-workspace.yaml`. If an install fails for
either reason, prefer a slightly older version over loosening the policy.

## License

Contributions are licensed under [AGPL-3.0](LICENSE), the same as the project.
