# `page.test.mjs` does not run in CI

Severity: medium. Source: `.planning/audits/drift-2026-12-29.md` D3, checked at `336817d`.

## Evidence
`deploy.yml:43` names only `live-check.test.mjs`.

## Do
Run `node --test .github/deploy/*.test.mjs` there, and rename the step to match.
