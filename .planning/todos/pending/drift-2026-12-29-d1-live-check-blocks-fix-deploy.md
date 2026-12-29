# A broken live site blocks the deploy that would fix it

Severity: high. Source: `.planning/audits/drift-2026-12-29.md` D1, checked at `336817d`.

## Evidence
`.github/workflows/deploy.yml:39` checks the live site before deploying. With a good tree and a dead site, `check-site.py` exits 2 and the job stops.

## Do
Add `--no-live` to the pre-deploy gate. Run the live check after the deploy step, only when `PROD` is true, so that a failure triggers the existing rollback.
