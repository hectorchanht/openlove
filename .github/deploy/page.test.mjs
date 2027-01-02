// The page's own files and copy, read from the source. Behaviour is tested in a real browser: test/site.test.mjs.
// Run: node --test .github/deploy/page.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const read = (p) => readFileSync(new URL('../../' + p, import.meta.url), 'utf8')
const HTML = read('index.html')

const LESSONS = Object.fromEntries(['fish-test.html', 'family.html', 'partner.html', 'friends.html', 'strangers.html', 'oneself.html', 'enemies.html'].map((f) => [f, read(f)]))
const PAGES = { 'index.html': HTML, ...LESSONS }

test('every translated element has both languages and starts in English', () => {
  for (const [file, html] of Object.entries(PAGES)) {
    const copy = [...html.matchAll(/<\w+\b[^>]*\bdata-en="([^"]*)"([^>]*)>([^<]*)</g)]
    assert.ok(copy.length > 0)
    assert.equal(copy.length, html.match(/\bdata-en="/g).length, file)
    for (const [, en, rest, text] of copy) {
      assert.match(rest, /data-zh="[^"]+"/, `no data-zh for: ${en}`)
      assert.equal(text, en)
    }
  }
})
test('both READMEs carry the status the page shows', () => {
  const [, en, zh] = HTML.match(/class="status" data-en="([^"]+)" data-zh="([^"]+)"/)
  assert.ok(read('README.en.md').includes(en), en)
  assert.ok(read('README.md').includes(zh), zh)
})
test('each page has its own title, address, media card, structured data and sitemap entry', () => {
  const seen = []
  for (const [file, html] of Object.entries(PAGES)) {
    const url = html.match(/rel="canonical" href="([^"]+)"/)[1]
    const meta = (k) => html.match(new RegExp(`<meta (?:property|name)="${k}" content="([^"]+)"`))[1]
    const data = JSON.parse(html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1])
    assert.equal(new URL(url).pathname, file === 'index.html' ? '/' : '/' + file.replace('.html', ''))
    assert.equal(data.url, url); assert.equal(meta('og:url'), url)
    assert.equal(data.image, meta('og:image')); assert.equal(meta('twitter:image'), meta('og:image'))
    assert.ok(read('sitemap.xml').includes(`<loc>${url}</loc>`), url)
    const png = readFileSync(new URL('../../' + new URL(meta('og:image')).pathname.slice(1), import.meta.url))
    assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [1200, 630], file)
    seen.push(html.match(/<title[^>]*>([^<]+)/)[1], meta('description'), meta('og:image'), meta('og:title'))
  }
  assert.equal(new Set(seen).size, 3 * Object.keys(PAGES).length, 'title and og:title match within a page, and nothing is shared between pages')
})
test('the deploy stages every same-site file a page references', () => {
  const host = HTML.match(/rel="canonical" href="(https:\/\/[^"/]+)\/"/)[1]
  const staged = read('.github/workflows/deploy.yml').match(/&& cp (.+) _site\//)[1].split(' ')
  for (const [file, html] of Object.entries(PAGES)) {
    const refs = [...html.matchAll(/<(?:link|script|img|source|video|audio|meta)\b[^>]*?\b(?:src|href|content)="([^"]+)"/g)]
      .filter((m) => !/rel="canonical"|og:url/.test(m[0]))
      .map((m) => m[1].replace(host, '')).filter((r) => /^\/[^/]/.test(r)).map((r) => r.slice(1).split(/[?#]/)[0])
    assert.ok(['favicon.svg', 'site.css', 'site.js'].every((r) => refs.includes(r)), file)
    assert.ok(refs.some((r) => /^og.*\.png$/.test(r)), file)
    assert.deepEqual([file, ...new Set(refs)].filter((r) => !staged.includes(r)), [])
  }
})
test('the site opens without a network: sw.js saves every staged page, script and style, and every page registers it', () => {
  const staged = read('.github/workflows/deploy.yml').match(/&& cp (.+) _site\//)[1].split(' ')
  const sw = read('sw.js'), saved = JSON.parse(sw.match(/DAWN_OFFLINE = (\[[\s\S]*?\]);/)[1])
  assert.ok(staged.includes('sw.js'))
  assert.ok(sw.includes("importScripts('https://dawnstudio.app/lib/dawn-offline/v1/dawn-offline-sw.js')"))
  for (const f of staged) if (/\.(html|js|css)$/.test(f) && f !== 'sw.js' && f !== '404.html') assert.ok(saved.includes('/' + f.replace(/^index\.html$/, '').replace(/\.html$/, '')), `${f} is not saved`)
  for (const [file, html] of Object.entries(PAGES)) assert.ok(html.includes('<script src="https://dawnstudio.app/lib/dawn-offline/v1/dawn-offline.js" defer></script>'), file)
})
test('every lesson reuses what the home page owns: theme, language carrier and the words of the carried act', () => {
  const theme = (h) => h.match(/<script data-dawn-theme[\s\S]*?<\/script>/)[0]
  const carrier = (h) => h.match(/<script src="https:\/\/dawnstudio\.app\/lib\/dawn-lang[^>]*>/)[0]
  const daily = read('daily.js')
  for (const [file, html] of Object.entries(LESSONS)) {
    assert.equal(theme(html), theme(HTML), file)
    assert.equal(carrier(html), carrier(HTML), file)
    const id = html.match(/id="carry" href="\/\?carry=([\w-]+)#daily"/)[1]
    const [, en, zh] = html.match(/id="actText" data-en="([^"]+)" data-zh="([^"]+)"/)
    assert.ok(daily.includes(`'${id}': '${en}'`), `${file}: daily.js has other English words`)
    assert.ok(daily.includes(`'${id}': '${zh}'`), `${file}: daily.js has other Chinese words`)
    assert.ok(daily.includes(`'${id}': '/${file.replace('.html', '')}'`), `${file}: the act does not link back to its lesson`)
  }
})
test('every lesson judges more than one way: some claims fail, some pass, one cannot be told', () => {
  for (const [file, html] of Object.entries(LESSONS)) {
    const answers = [...html.matchAll(/data-answer="(\w+)"/g)].map((m) => m[1])
    assert.equal(answers.length, 6, file)
    assert.deepEqual([...new Set(answers)].sort(), ['no', 'unsure', 'yes'], file)
  }
})
test('every lesson ends with the same help section', () => {
  const help = (h) => h.match(/<section class="case" id="help">[\s\S]*?<\/section>\n<\/main>/)[0]
  for (const [file, html] of Object.entries(LESSONS)) assert.equal(help(html), help(LESSONS['fish-test.html']), file)
})
test('the roadmap lists finished steps, one next step, then any planned steps, as the founding brief does', () => {
  const items = [...HTML.match(/ROADMAP<\/h2>\s*<ol>([\s\S]*?)<\/ol>/)[1].matchAll(/data-en="([^"]+)" data-zh="([^"]+)"/g)]
  const kind = (en) => /\(done \d{4}-\d\d-\d\d\)$/.test(en) ? 'done' : /\(next\)$/.test(en) ? 'next' : 'planned'
  const kinds = items.map(([, en]) => kind(en))
  assert.match(kinds.join(' '), /^(done )+next( planned)*$/)
  items.forEach(([, en, zh], i) => assert.equal(/完成）$/.test(zh) ? 'done' : /（下一步）$/.test(zh) ? 'next' : 'planned', kinds[i], en))
  const brief = read('docs/founding-brief.md').match(/## Roadmap\n([\s\S]*?)\n## /)[1].match(/^\d+\. .*$/gm)
  assert.deepEqual(brief.map((l) => /Done \d{4}/.test(l)), kinds.map((k) => k === 'done'))
})
test('Chinese copy keeps one register: written Chinese, no Cantonese words', () => {
  for (const file of [...Object.keys(PAGES), 'daily.js', 'record.js', 'account.js', 'reminder.js', 'functions/_lib/reminders.js', 'site.js', 'lesson.js', '404.html', 'README.md', 'docs/founding-brief.md']) {
    assert.deepEqual(read(file).match(/[嘅唔咗喺啲嘢冇乜佢嗰睇俾嚟]|(?<!關)係|呢個|呢種|點樣/g), null, file)
  }
})
