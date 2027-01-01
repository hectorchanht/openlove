# OpenLove

**[繁體中文](README.md) | [English](README.en.md)**

Love is the highest level of everything.

Live: https://openlove.dawnstudio.app/

Status: The daily loop, seven lessons and the weekly question are live (2027-01-01). Next: one record on your Dawn account; it is built and not switched on yet.

## The record and the account

Signed out, the record lives in the browser (`openlove-log`, `record.js`). Signed in, OpenLove's own D1 owns it: one row per user, day and act (`schema.sql`). Each row counts its changes, odd = ticked and even = taken back, and copies merge by the larger number. So two devices give a union, and a tick that was taken back never returns. The carried act and the weekly answer (`openlove-carry`) never leave the device.

- API: `functions/api/[[path]].js`. Sign-in: `@dawn-studio/auth`, as a generated copy in `functions/_vendor/` (update: `test/vendor.mjs`).
- Bindings on the Pages project: `ACCOUNTS_DB` (D1, with the auth package's `schema.sql`, then this repo's) and `RESEND_API_KEY` (secret). Preview and production each have their own. Without them the page hides sign-in and works from the device.
- Push to the branch `preview` to try a change on https://preview.openlove.pages.dev before `main`.
- Tests: `cd test && npm ci && npm test`.

Source: founding idea file in Dawn's records (2026-11-21).
