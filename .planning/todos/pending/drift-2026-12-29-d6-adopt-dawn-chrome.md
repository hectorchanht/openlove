# Header and footer are copies of a shared module

Severity: medium. Source: `.planning/audits/drift-2026-12-29.md` D6, checked at `336817d`.

## Evidence
`index.html:23-24,37,50`. The adoption is on `origin/dawn-chrome` (`78d0c86`), unmerged since 2026-12-10.

## Do
Bring `origin/dawn-chrome` up to date with main (keep the `.btn` class from `fa9a29b` in `dawn-chrome.json`), run `node scripts/dawn-chrome.mjs sync`, then `check`, and merge.
