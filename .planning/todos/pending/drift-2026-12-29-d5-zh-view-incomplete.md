# The 繁中 view is incomplete

Severity: medium. Source: `.planning/audits/drift-2026-12-29.md` D5, checked at `336817d`.

## Evidence
`index.html:49` (Daily Love Process) has no Chinese copy. `index.html:44`: the Chinese omits the Dawn Buddha sentence. `index.html:52-53` never changes `<html lang>`.

## Do
Add the missing copy, including the script messages, and set `document.documentElement.lang` in the toggle. Then drop the `todo` flag from the matching test in `page.test.mjs`. The step with the OpenDo link needs care: the toggle sets `textContent`, which would remove the link.
