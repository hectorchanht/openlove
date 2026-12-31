# No structured data, sitemap or robots file

Severity: low. Source: `.planning/audits/drift-2026-12-29.md` D7, checked at `336817d`.

## Evidence
`index.html` has no `application/ld+json`; `sitemap.xml` and `robots.txt` do not exist.

## Do
Add all three, and add the two files to the copy list at `deploy.yml:41`.
