// Seam: deployed == in GitHub. .github/deploy/live-check.mjs gates every
// deploy run; these fail if it stops catching drift.
// Run: node --test .github/deploy/live-check.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer } from 'node:http'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { shellFiles, diffBuild, checkOrigin } from './live-check.mjs'

const HTML = '<script type="module" src="/assets/a.js"></script><link rel="stylesheet" href="/_app/b.css"><link rel="icon" href="/favicon.svg"><script src="https://cdn.x/c.js"></script>'
function out() {
  const d = mkdtempSync(join(tmpdir(), 'live-check-'))
  mkdirSync(join(d, 'assets')); mkdirSync(join(d, '_app'))
  writeFileSync(join(d, 'index.html'), HTML)
  writeFileSync(join(d, 'assets/a.js'), 'A'); writeFileSync(join(d, '_app/b.css'), 'B')
  return d
}
const served = (files) => async (url) => {
  const body = files[new URL(url).pathname]
  return body === undefined ? new Response('nf', { status: 404 }) : new Response(body)
}

test('checks the shell and each same-origin script/style it loads', () => {
  assert.deepEqual(shellFiles(HTML), ['/', '/_app/b.css', '/assets/a.js'])
})
test('diffBuild reports only differing files', () => {
  assert.deepEqual(diffBuild({ '/': 'a', '/x': 'b' }, { '/': 'a', '/x': 'c' }), [{ path: '/x', want: 'b', got: 'c' }])
})
test('an origin serving this build passes', async () => {
  const r = await checkOrigin(out(), 'https://x.test', served({ '/': HTML, '/assets/a.js': 'A', '/_app/b.css': 'B' }))
  assert.equal(r.misses.length, 0)
})
test('drift (other bundle, missing file, unreachable origin) fails', async () => {
  const r = await checkOrigin(out(), 'https://x.test', served({ '/': HTML, '/assets/a.js': 'other' }))
  assert.deepEqual(r.misses.map((m) => m.path), ['/_app/b.css', '/assets/a.js'])
  const down = await checkOrigin(out(), 'https://x.test', async () => { throw new Error('down') })
  assert.equal(down.misses.length, 3)
})
test('every other page and its scripts are compared too, at its address without .html; 404.html is not', async () => {
  const d = out(), page = '<script src="/lesson.js"></script>'
  writeFileSync(join(d, 'lesson.html'), page); writeFileSync(join(d, 'lesson.js'), 'L'); writeFileSync(join(d, '404.html'), 'nf')
  const site = { '/': HTML, '/assets/a.js': 'A', '/_app/b.css': 'B', '/lesson': page, '/lesson.js': 'L' }
  assert.deepEqual((await checkOrigin(d, 'https://x.test', served(site))).misses, [])
  const old = await checkOrigin(d, 'https://x.test', served({ ...site, '/lesson': 'old', '/lesson.js': 'old' }))
  assert.deepEqual(old.misses.map((m) => m.path), ['/lesson', '/lesson.js'])
})
test('a non-200 answer is drift even when the body matches', async () => {
  const same = served({ '/': HTML, '/assets/a.js': 'A', '/_app/b.css': 'B' })
  const r = await checkOrigin(out(), 'https://x.test', async (url) => new Response(await (await same(url)).arrayBuffer(), { status: 503 }))
  assert.equal(r.misses.length, 3)
  assert.ok(r.misses.every((m) => m.got === null))
})
test('a trailing slash on the origin does not double the path; caches are bypassed', async () => {
  const seen = []
  await checkOrigin(out(), 'https://x.test/', async (url, init) => { seen.push([url, init.headers['cache-control']]); return new Response('') })
  assert.deepEqual(seen, ['/', '/_app/b.css', '/assets/a.js'].map((p) => ['https://x.test' + p, 'no-cache']))
})
test('a referenced file missing from the build throws, never passes', async () => {
  const d = mkdtempSync(join(tmpdir(), 'live-check-'))
  writeFileSync(join(d, 'index.html'), HTML)
  await assert.rejects(checkOrigin(d, 'https://x.test', served({})), { code: 'ENOENT' })
})

// The workflow acts on the CLI exit code alone (0 = done, else retry, then roll back).
const CLI = fileURLToPath(new URL('./live-check.mjs', import.meta.url))
const cli = (...args) => new Promise((done, fail) => {
  const p = spawn(process.execPath, [CLI, ...args])
  let text = ''
  p.stdout.on('data', (d) => { text += d }); p.stderr.on('data', (d) => { text += d })
  p.on('error', fail); p.on('close', (code) => done({ code, text }))
})
async function origin(t, files) {
  const s = createServer((req, res) => {
    const body = files[req.url]
    res.writeHead(body === undefined ? 404 : 200, { connection: 'close' }); res.end(body)
  })
  await new Promise((ok) => s.listen(0, '127.0.0.1', ok))
  t.after(() => s.close())
  return `http://127.0.0.1:${s.address().port}`
}
const GOOD = { '/': HTML, '/assets/a.js': 'A', '/_app/b.css': 'B', '/api/record': '{"ready":true}', '/api/reminder': '{"ready":true}', '/api/reminder/tick': '{}' }

test('CLI exits 2 without an out dir or an origin', async () => {
  assert.equal((await cli()).code, 2)
  assert.equal((await cli('_site')).code, 2)
})
test('CLI exits 0 when the origin serves this build', async (t) => {
  const r = await cli(out(), await origin(t, GOOD))
  assert.equal(r.code, 0, r.text)
  assert.match(r.text, /live ok/)
})
test('CLI exits 1 and names the file when any one origin drifts', async (t) => {
  const good = await origin(t, GOOD), old = await origin(t, { ...GOOD, '/assets/a.js': 'old' })
  const r = await cli(out(), old, good)
  assert.equal(r.code, 1, r.text)
  assert.ok(r.text.includes(`FAIL ${old}/assets/a.js`), r.text)
})

test('CLI exits 1 when the pages are right but the record API is gone', async (t) => {
  const { '/api/record': _, ...pages } = GOOD
  const r = await cli(out(), await origin(t, pages))
  assert.equal(r.code, 1, r.text)
  assert.match(r.text, /FAIL .*\/api\/record/)
})

// Known gap (todo = reported, does not fail the run): a cache-busted ref is skipped,
// so a stale bundle behind it reads as "live ok". index.html has no such ref today.
test('checks scripts/styles referenced with a query string', { todo: 'shellFiles skips /x.js?v=1' }, () => {
  assert.deepEqual(shellFiles('<script src="/a.js?v=1"></script>'), ['/', '/a.js'])
})
test('the live check asks the record API, and a page or an error in its place is a miss', async () => {
  const { checkApi } = await import('./live-check.mjs')
  const answers = (body, status = 200) => async (url) => { assert.equal(url, 'https://x.test/api/record'); return new Response(body, { status }) }
  assert.equal(await checkApi('https://x.test/', answers('{"ready":true}')), true)
  for (const bad of [answers('{"ready":false}'), answers('<html>404</html>', 404), answers('<html>'), answers('{}'), answers('{"ready":true}', 500), async () => { throw new Error('down') }]) assert.equal(await checkApi('https://x.test', bad), false)
})
test('the live check needs the reminder to be ready, and --reminder also reports a refused push', async (t) => {
  for (const [changed, code, says] of [[{}, 0, /live ok/], [{ '/api/reminder': '{"ready":false}' }, 1, /FAIL .*reminder is not ready/], [{ '/api/reminder/tick': undefined }, 1, /clock route/]]) {
    const r = await cli(out(), await origin(t, { ...GOOD, ...changed }))
    assert.equal(r.code, code, r.text); assert.match(r.text, says)
  }
  const { '/api/reminder/tick': _, ...silent } = GOOD // the alarm must not wind the clock it is looking at
  for (const [body, code, says] of [['{"ready":true}', 0, /reminder ok/], ['{"ready":false}', 1, /clock has stopped/], ['{"ready":true,"failing":true}', 1, /refused/], ['<html>', 1, /does not answer/]]) {
    const r = await cli('--reminder', await origin(t, { ...silent, '/api/reminder': body }))
    assert.equal(r.code, code, r.text); assert.match(r.text, says)
  }
  // Nobody there: not the same as a stopped clock. The board reads 75 as "not checked"; in Actions it is red all the same.
  const r = await cli('--reminder', 'http://127.0.0.1:9')
  assert.equal(r.code, 75, r.text); assert.match(r.text, /no answer/)
})
