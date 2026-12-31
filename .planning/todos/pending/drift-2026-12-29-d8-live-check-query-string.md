# The live check skips references with a query string

Severity: low. Source: `.planning/audits/drift-2026-12-29.md` D8, checked at `336817d`.

## Evidence
`.github/deploy/live-check.mjs:16` excludes `?`. Latent: the page has no such reference today.

## Do
Match an optional query string and compare the file by its path. Then drop the `todo` flag from the matching test in `live-check.test.mjs`.
