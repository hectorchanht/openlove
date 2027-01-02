// Seam: deploy.yml itself. Its shell steps run here exactly as written, with
// curl / node / npx / sleep replaced by recorders on PATH, so nothing leaves this
// machine. Also: the pre-deploy gate against broken copies of the real page.
// Run: node --test .github/deploy/workflow.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { cpSync, existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const YML = readFileSync(join(ROOT, '.github/workflows/deploy.yml'), 'utf8')
const HTML = readFileSync(join(ROOT, 'index.html'), 'utf8')

const steps = YML.slice(YML.indexOf('    steps:\n')).split(/\n {6}- /).slice(1).map((src) => {
  const block = src.match(/^ {8}run: \|\n((?: {10}.*(?:\n|$))+)/m)
  return {
    name: src.match(/^(?:name|uses): (.+)/)[1],
    if: src.match(/^ {8}if: (.+)$/m)?.[1] ?? '',
    run: block ? block[1].replace(/^ {10}/gm, '') : src.match(/^ {8}run: (.+)$/m)?.[1] ?? '',
  }
})
const step = (name) => {
  const s = steps.find((x) => x.name === name) ?? steps.find((x) => x.name.startsWith(name))
  assert.ok(s?.run, `deploy.yml has no run step "${name}"`)
  return s
}
const at = (name) => steps.indexOf(step(name))

const temp = (t) => {
  const d = mkdtempSync(join(tmpdir(), 'deploy-yml-'))
  t.after(() => rmSync(d, { recursive: true, force: true }))
  return d
}
// Same shell as Actions uses for a step with no `shell:` (bash -e, no pipefail).
function sh(t, name, { stubs = {}, env = {} } = {}) {
  const d = temp(t), bin = join(d, 'bin'), log = join(d, 'log'), ghEnv = join(d, 'env')
  mkdirSync(bin); writeFileSync(log, ''); writeFileSync(ghEnv, '')
  const all = { curl: 'exit 97', npx: 'exit 97', sleep: '', ...stubs }
  for (const [cmd, body] of Object.entries(all)) {
    writeFileSync(join(bin, cmd), `#!/bin/bash\necho "${cmd} $*" >> "$LOG"\n${body}\n`, { mode: 0o755 })
  }
  writeFileSync(join(d, 'step.sh'), step(name).run)
  const r = spawnSync('bash', ['-e', join(d, 'step.sh')], {
    cwd: ROOT, encoding: 'utf8', timeout: 30_000,
    env: {
      PATH: bin + delimiter + process.env.PATH, LOG: log, GITHUB_ENV: ghEnv, GITHUB_SHA: 'abc123',
      CLOUDFLARE_API_TOKEN: 'tok', CLOUDFLARE_ACCOUNT_ID: 'acct', PROJECT: 'openlove',
      ORIGIN: 'https://x.test', OUT: '_site', ...env,
    },
  })
  return { code: r.status, text: r.stdout + r.stderr, calls: readFileSync(log, 'utf8').trim().split('\n').filter(Boolean), ghEnv: readFileSync(ghEnv, 'utf8') }
}

test('only main with PROD_DEPLOY on can touch production', () => {
  assert.match(YML, /^ {6}PROD: \$\{\{ github\.ref == 'refs\/heads\/main' && vars\.PROD_DEPLOY == 'on' \}\}$/m)
  const preview = step('Deploy to Cloudflare Pages preview')
  assert.match(preview.if, /^github\.ref == 'refs\/heads\/preview' && /)
  assert.match(preview.run, /--branch preview /)
  assert.doesNotMatch(preview.run, /--branch main|ORIGIN|api\.cloudflare\.com|production|--env=?""/)
  assert.match(preview.run, /vapid-keys\.mjs "\$PROJECT" preview\n[\s\S]*wrangler@4 deploy .*--env preview/)
  const touching = steps.filter((s) => s !== preview && /wrangler|api\.cloudflare\.com|vapid-keys/.test(s.run))
  assert.equal(touching.length, 5)
  for (const s of touching) assert.match(s.if, /(^|&& )env\.PROD == 'true'( &&|$)/, s.name)
})
test('a branch run never carries the deploy check name', () => {
  assert.match(YML, /^ {4}name: \$\{\{ github\.ref == 'refs\/heads\/main' && 'deploy' \|\| 'build-verify' \}\}$/m)
})
test('order: gates, rollback target, deploy, live check, rollback', () => {
  const order = ['Tests (gate)', 'Stage site files', 'Deploy seam tests', 'Browser tests', 'Credentials present', 'Previous production deployment', 'Keys of the daily reminder', 'Deploy to Cloudflare Pages', 'Deploy the clock', 'Live == this build', 'Roll production back'].map(at)
  assert.deepEqual(order, [...order].sort((a, b) => a - b))
  assert.doesNotMatch(YML, /continue-on-error/)
})
test('missing Cloudflare credentials stop the run', (t) => {
  assert.equal(sh(t, 'Credentials present').code, 1)
  const s = step('Credentials present')
  assert.match(s.if, /CLOUDFLARE_API_TOKEN == ''/); assert.match(s.if, /CLOUDFLARE_ACCOUNT_ID == ''/)
})
test('rollback target is the current production deployment', (t) => {
  const r = sh(t, 'Previous production deployment', { stubs: { curl: `echo '{"result":{"canonical_deployment":{"id":"prev-1"},"latest_deployment":{"id":"newest-2"}}}'` } })
  assert.equal(r.code, 0, r.text)
  assert.equal(r.ghEnv, 'PREV_ID=prev-1\n')
  assert.match(r.calls[0], /accounts\/acct\/pages\/projects\/openlove$/)
})
test('an unreadable rollback target stops the run before the deploy', (t) => {
  assert.notEqual(sh(t, 'Previous production deployment', { stubs: { curl: 'exit 22' } }).code, 0)
  assert.notEqual(sh(t, 'Previous production deployment', { stubs: { curl: 'echo "<html>502</html>"' } }).code, 0)
})
test('the deploy sends the staged folder and this commit to production', (t) => {
  const r = sh(t, 'Deploy to Cloudflare Pages', { stubs: { npx: '' } })
  assert.equal(r.code, 0, r.text)
  assert.match(r.calls.join('\n'), /pages deploy _site --project-name openlove --branch main --commit-hash abc123 /)
  assert.notEqual(sh(t, 'Deploy to Cloudflare Pages', { stubs: { npx: 'exit 1' } }).code, 0)
})
test('live check waits for a slow edge, then passes', (t) => {
  const r = sh(t, 'Live == this build', { stubs: { node: '[ "$(grep -c ^node "$LOG")" -ge 3 ]' } })
  assert.equal(r.code, 0, r.text)
  assert.equal(r.calls.filter((c) => c === 'node .github/deploy/live-check.mjs _site https://x.test').length, 3)
})
test('live check gives up red after a bounded number of tries', (t) => {
  const r = sh(t, 'Live == this build', { stubs: { node: 'exit 1' } })
  assert.equal(r.code, 1)
  assert.equal(r.calls.filter((c) => c.startsWith('node ')).length, 6)
})
test('self-heal: a failed run posts a rollback to the previous deployment', (t) => {
  const s = step('Roll production back')
  assert.match(s.if, /failure\(\)/); assert.match(s.if, /env\.PREV_ID != ''/)
  const ok = sh(t, 'Roll production back', { stubs: { curl: '' }, env: { PREV_ID: 'prev-1' } })
  assert.equal(ok.code, 0, ok.text)
  assert.equal(ok.calls.length, 1)
  assert.match(ok.calls[0], /-X POST .*\/pages\/projects\/openlove\/deployments\/prev-1\/rollback$/)
  assert.match(ok.text, /rolled back to prev-1/)
})
test('a refused rollback is red and never reported as done', (t) => {
  const r = sh(t, 'Roll production back', { stubs: { curl: 'exit 22' }, env: { PREV_ID: 'prev-1' } })
  assert.notEqual(r.code, 0)
  assert.doesNotMatch(r.text, /rolled back/)
})
test('auto-deploy off is always red on main, even when live matches', (t) => {
  assert.equal(step('Auto-deploy off').if, "github.ref == 'refs/heads/main' && env.PROD != 'true'")
  const same = sh(t, 'Auto-deploy off', { stubs: { node: 'exit 0' } })
  assert.equal(same.code, 1); assert.match(same.text, /production serves main today/)
  const drift = sh(t, 'Auto-deploy off', { stubs: { node: 'exit 1' } })
  assert.equal(drift.code, 1); assert.match(drift.text, /does NOT serve main/)
})
test('the live check and the smoke check look at the same site', () => {
  const origin = YML.match(/^ {6}ORIGIN: (\S+)$/m)[1]
  assert.equal(HTML.match(/rel="canonical" href="([^"]+)"/)[1], origin + '/')
  assert.equal(HTML.match(/property="og:url" content="([^"]+)"/)[1], origin + '/')
})

// The gate on this repo's own page (script logic is tested in dawn-test-kit).
function gate(t, breakIt = () => {}, args = ['--no-live']) {
  const d = temp(t)
  for (const f of ['index.html', 'site.css', 'site.js', 'analytics.js', 'record.js', 'account.js', 'reminder.js', 'daily.js', 'favicon.svg', 'og.png', 'site.webmanifest', 'apple-touch-icon.png']) cpSync(join(ROOT, f), join(d, f))
  breakIt(d)
  const r = spawnSync('python3', [join(ROOT, '.smoke/check-site.py'), '--json', '--repo', d, ...args], {
    encoding: 'utf8', timeout: 60_000, env: { ...process.env, CHECK_SITE_CHROME: 'none' },
  })
  const failed = JSON.parse(r.stdout).targets.flatMap((x) => x.checks).filter((c) => !c.pass).map((c) => c.check)
  return { code: r.status, failed }
}
const edit = (from, to) => (d) => {
  const next = HTML.replaceAll(from, to)
  assert.notEqual(next, HTML, `nothing matched ${from}`)
  writeFileSync(join(d, 'index.html'), next)
}
test('the gate passes the page as committed', (t) => {
  assert.deepEqual(gate(t), { code: 0, failed: [] })
})
for (const [what, check, breakIt] of [
  ['END GOAL section gone', 'goal', edit(/END GOAL|最終目標/g, 'x')],
  ['ROADMAP section gone', 'roadmap', edit(/roadmap|路線圖/gi, 'x')],
  ['language button gone', 'lang', edit(/<button class="btn" id="langBtn".*?<\/button>/g, '')],
  ['all paragraphs gone', 'text', edit(/<(p|li|span|label|h3|button) (?!class="btn" id="langBtn")[^>]*>[^<]*<\/\1>/g, '')],
  ['og.png missing', 'og', (d) => rmSync(join(d, 'og.png'))],
  ['site.css missing', 'assets', (d) => rmSync(join(d, 'site.css'))],
  ['daily.js missing', 'assets', (d) => rmSync(join(d, 'daily.js'))],
  ['favicon missing', 'assets', (d) => rmSync(join(d, 'favicon.svg'))],
]) {
  test(`the gate stops: ${what}`, (t) => {
    assert.deepEqual(gate(t, breakIt), { code: 1, failed: [check] })
  })
}

test('a dead live site does not block the deploy that would fix it', () => {
  assert.match(step('Tests (gate)').run, /--no-live/)
})
test('the deploy gate runs every node test file', () => {
  assert.equal(step('Deploy seam tests').run, 'node --test .github/deploy/*.test.mjs')
  assert.match(step('Browser tests').run, /npm test --prefix test/)
})
test('an unknown path has a 404 page to serve', () => {
  assert.ok(existsSync(join(ROOT, '404.html')))
  assert.match(step('Stage site files').run, /\b404\.html\b/)
})
test('each clock calls its own site, every minute', () => {
  const clock = JSON.parse(readFileSync(join(ROOT, 'clock/wrangler.jsonc'), 'utf8').replace(/^\s*\/\/.*$/gm, ''))
  assert.equal(clock.vars.SITE, YML.match(/ORIGIN: (\S+)/)[1])
  assert.equal(clock.env.preview.vars.SITE, 'https://preview.openlove.pages.dev')
  assert.deepEqual(clock.triggers.crons, ['* * * * *'])
})
