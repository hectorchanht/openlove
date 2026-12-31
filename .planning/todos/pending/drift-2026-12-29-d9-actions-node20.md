# Workflow actions target the deprecated Node.js 20

Severity: low. Source: `.planning/audits/drift-2026-12-29.md` D9, checked at `336817d`.

## Evidence
`actions/checkout@v4` and `actions/setup-node@v4` in `deploy.yml`, `checkout@v4` in `smoke.yml`. GitHub warns on each deploy run inspected.

## Do
Move to current major versions. Change `smoke.yml` in dawn-test-kit first, then re-vendor it.
