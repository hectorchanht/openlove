// The page's own files and copy, read from the source. Behaviour is tested in a real browser: test/site.test.mjs.
// Run: node --test .github/deploy/page.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const read = (p) => readFileSync(new URL('../../' + p, import.meta.url), 'utf8')
const HTML = read('index.html')

test('every translated element has both languages and starts in English', () => {
  const copy = [...HTML.matchAll(/<\w+\b[^>]*\bdata-en="([^"]*)"([^>]*)>([^<]*)</g)]
  assert.ok(copy.length > 0)
  assert.equal(copy.length, HTML.match(/\bdata-en="/g).length)
  for (const [, en, rest, text] of copy) {
    assert.match(rest, /data-zh="[^"]+"/, `no data-zh for: ${en}`)
    assert.equal(text, en)
  }
})
test('both READMEs carry the status the page shows', () => {
  const [, en, zh] = HTML.match(/class="status" data-en="([^"]+)" data-zh="([^"]+)"/)
  assert.ok(read('README.en.md').includes(en), en)
  assert.ok(read('README.md').includes(zh), zh)
})
test('structured data is valid JSON for this site', () => {
  const data = JSON.parse(HTML.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1])
  assert.equal(data.url, HTML.match(/rel="canonical" href="([^"]+)"/)[1])
})
test('the deploy stages every same-site file the page references', () => {
  const host = HTML.match(/rel="canonical" href="(https:\/\/[^"/]+)\/"/)[1]
  const refs = [...HTML.matchAll(/<(?:link|script|img|source|video|audio|meta)\b[^>]*?\b(?:src|href|content)="([^"]+)"/g)]
    .map((m) => m[1].replace(host, '')).filter((r) => /^\/[^/]/.test(r)).map((r) => r.slice(1).split(/[?#]/)[0])
  assert.ok(refs.includes('favicon.svg') && refs.includes('og.png') && refs.includes('daily.js'))
  const staged = read('.github/workflows/deploy.yml').match(/&& cp (.+) _site\//)[1].split(' ')
  assert.ok(staged.includes('index.html'))
  assert.deepEqual([...new Set(refs)].filter((r) => !staged.includes(r)), [])
})
test('the roadmap lists finished steps, one next step, then planned steps, as the founding brief does', () => {
  const items = [...HTML.match(/ROADMAP<\/h2>\s*<ol>([\s\S]*?)<\/ol>/)[1].matchAll(/data-en="([^"]+)" data-zh="([^"]+)"/g)]
  const kind = (en) => /\(done \d{4}-\d\d-\d\d\)$/.test(en) ? 'done' : /\(next\)$/.test(en) ? 'next' : 'planned'
  const kinds = items.map(([, en]) => kind(en))
  assert.match(kinds.join(' '), /^(done )+next( planned)+$/)
  items.forEach(([, en, zh], i) => assert.equal(/完成）$/.test(zh) ? 'done' : /（下一步）$/.test(zh) ? 'next' : 'planned', kinds[i], en))
  const brief = read('docs/founding-brief.md').match(/## Roadmap\n([\s\S]*?)\n## /)[1].match(/^\d+\. .*$/gm)
  assert.deepEqual(brief.map((l) => /Done \d{4}/.test(l)), kinds.map((k) => k === 'done'))
})
test('Chinese copy keeps one register: written Chinese, no Cantonese words', () => {
  for (const file of ['index.html', 'daily.js', '404.html', 'README.md', 'docs/founding-brief.md']) {
    assert.deepEqual(read(file).match(/[嘅唔咗喺啲嘢冇乜佢嗰睇俾嚟]|(?<!關)係|呢個|呢種|點樣/g), null, file)
  }
})
