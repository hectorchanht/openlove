#!/usr/bin/env node
// Dawn rule: deployed == in GitHub. Every built page (<out>/*.html, served
// without the extension; 404.html is answered only on a miss, so it is left out)
// and every same-origin .js/.css/.mjs file a page references must byte-match (md5)
// what the origin serves; any miss = the origin does not serve this commit.
// The record API must answer too, switched on (GET /api/record: `ready: true`): a deploy that lost
// its functions, its database or its mail key would hide sign-in without a word.
// The daily reminder must be ready as well: this calls its clock route once, then asks. Whether the clock itself runs is
// asked without that call (--reminder), by the agent board every five minutes and by .github/workflows/reminder.yml.
// Usage: node .github/deploy/live-check.mjs <outDir> <origin> [origin ...]
//        node .github/deploy/live-check.mjs --reminder <origin>
// Exit 0 = every origin serves this build; 1 = drift (each miss printed).
// --reminder: 0 = reminders go out; 1 = they do not; 75 = no answer at all, which may be this machine's own network.
import { createHash } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const md5 = (b) => createHash('md5').update(b).digest('hex')

export function shellFiles(html) {
  const refs = new Set(['/'])
  for (const m of html.matchAll(/(?:src|href)="(\/[^"?#:]+\.(?:m?js|css))"/g)) if (!m[1].startsWith('//')) refs.add(m[1])
  return [...refs].sort()
}

export function diffBuild(want, got) {
  return Object.keys(want).filter((p) => got[p] !== want[p]).map((p) => ({ path: p, want: want[p], got: got[p] ?? null }))
}

export async function checkOrigin(out, origin, fetchImpl = fetch) {
  const pages = { '/': readFileSync(join(out, 'index.html')) }
  for (const f of readdirSync(out)) if (/\.html$/.test(f) && f !== 'index.html' && f !== '404.html') pages['/' + f.slice(0, -5)] = readFileSync(join(out, f))
  const files = [...new Set(Object.entries(pages).flatMap(([p, html]) => [p, ...shellFiles(html.toString('utf8'))]))].sort()
  const want = {}, got = {}
  for (const p of files) {
    want[p] = md5(pages[p] ?? readFileSync(join(out, p)))
    try {
      const r = await fetchImpl(origin.replace(/\/$/, '') + p, { redirect: 'follow', headers: { 'cache-control': 'no-cache' } })
      got[p] = r.status === 200 ? md5(Buffer.from(await r.arrayBuffer())) : null
    } catch { got[p] = null }
  }
  return { origin, checked: files.length, misses: diffBuild(want, got) }
}

export async function checkApi(origin, fetchImpl = fetch) {
  try {
    const r = await fetchImpl(origin.replace(/\/$/, '') + '/api/record', { headers: { 'cache-control': 'no-cache' } })
    return r.status === 200 && (await r.json()).ready === true
  } catch { return false }
}

const NO_ANSWER = 'no answer from the reminder API'

/** '' when reminders can go out. Without `tick` it also proves that the clock has run by itself. */
export async function checkReminder(origin, { tick = false, fetchImpl = fetch } = {}) {
  const url = origin.replace(/\/$/, '') + '/api/reminder'
  const signal = AbortSignal.timeout(30e3)
  let r
  try {
    if (tick && !(await fetchImpl(url + '/tick', { method: 'POST', signal })).ok) return 'the clock route does not answer'
    r = await fetchImpl(url, { headers: { 'cache-control': 'no-cache' }, signal })
  } catch { return NO_ANSWER }
  try {
    const { ready, failing } = r.status === 200 ? await r.json() : {}
    if (ready !== true) return 'the reminder is not ready: its clock has stopped, or its keys are missing'
    return failing && !tick ? 'the newest reminder was refused by a push service' : ''
  } catch { return 'the reminder API does not answer as an API' }
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const [outArg, ...origins] = process.argv.slice(2)
  if (!outArg || !origins.length) { console.log('usage: live-check.mjs <outDir> <origin> [origin ...]'); process.exit(2) }
  if (outArg === '--reminder') {
    const why = await checkReminder(origins[0])
    console.log(why ? `::error::${origins[0]}: ${why}` : `reminder ok · ${origins[0]}`)
    process.exit(why === NO_ANSWER ? 75 : why ? 1 : 0)
  }
  let bad = 0
  for (const o of origins) {
    const r = await checkOrigin(resolve(outArg), o)
    for (const m of r.misses) console.log(`FAIL ${o}${m.path}  live ${m.got || 'missing'} != build ${m.want}`)
    const api = await checkApi(o)
    if (!api) console.log(`FAIL ${o}/api/record does not answer as the record API, switched on`)
    const reminder = await checkReminder(o, { tick: true })
    if (reminder) console.log(`FAIL ${o}/api/reminder: ${reminder}`)
    if (r.misses.length || !api || reminder) bad++
    else console.log(`live ok · ${o} serves this build (${r.checked} files)`)
  }
  process.exit(bad ? 1 : 0)
}
