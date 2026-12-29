// Behaviour of the shipped page: the inline scripts of index.html run against
// a minimal DOM stub (stdlib only), plus the deploy's list of staged files.
// Run: node --test .github/deploy/page.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'

const read = (p) => readFileSync(new URL('../../' + p, import.meta.url), 'utf8')
const HTML = read('index.html')
const decode = (s) => s.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&nbsp;/g, '\u00a0').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')

function page() {
  const byId = {}
  for (const [, id] of HTML.matchAll(/<[^>]*\bid="([^"]+)"[^>]*>/g)) {
    const el = { textContent: '', on: {}, addEventListener(type, f) { this.on[type] = f } }
    byId[id] = el
  }
  byId.langBtn.textContent = HTML.match(/id="langBtn"[^>]*>([^<]*)</)[1]
  const copy = [...HTML.matchAll(/<(\w+)\b([^>]*\bdata-en="[^>]*)>([^<]*)<\/\1>/g)].map(([, , a, text]) => ({
    textContent: decode(text),
    dataset: { en: decode(a.match(/data-en="([^"]*)"/)[1]), zh: decode(a.match(/data-zh="([^"]*)"/)?.[1] ?? '') },
  }))
  const boxes = [...HTML.matchAll(/<input type="checkbox" class="lv">/g)].map(() => ({ checked: false }))
  const lists = { '[data-en]': copy, '.lv': boxes }
  const document = {
    getElementById: (id) => byId[id] ?? null,
    querySelectorAll: (q) => { assert.ok(q in lists, `stub has no selector ${q}`); return lists[q] },
  }
  const ctx = vm.createContext({ document })
  for (const [, js] of HTML.matchAll(/<script>([\s\S]*?)<\/script>/g)) vm.runInContext(js, ctx)
  const tick = (i, on) => { boxes[i].checked = on; boxes[i].onchange() }
  return { byId, copy, boxes, tick, toggle: () => byId.langBtn.on.click() }
}

test('every data-en element is seen by the stub, has a zh copy, and starts in English', () => {
  const { copy } = page()
  assert.ok(copy.length > 0)
  assert.equal(copy.length, HTML.match(/\bdata-en="/g).length)
  for (const e of copy) {
    assert.ok(e.dataset.zh, `no data-zh for: ${e.dataset.en}`)
    assert.equal(e.textContent, e.dataset.en)
  }
})
test('language button flips all copy to 繁中 and back', () => {
  const { byId, copy, toggle } = page()
  assert.equal(byId.langBtn.textContent, '繁中')
  toggle()
  assert.equal(byId.langBtn.textContent, 'EN')
  for (const e of copy) assert.equal(e.textContent, e.dataset.zh)
  toggle()
  assert.equal(byId.langBtn.textContent, '繁中')
  for (const e of copy) assert.equal(e.textContent, e.dataset.en)
})
test('Daily Love Process counts ticks, completes on all three, and un-completes', () => {
  const { byId, boxes, tick } = page()
  const msg = () => byId.lvmsg.textContent
  assert.equal(boxes.length, 3)
  tick(1, true); assert.equal(msg(), '1/3 today')
  tick(0, true); assert.equal(msg(), '2/3 today')
  tick(2, true); assert.match(msg(), /^Process complete for today/)
  tick(1, false); assert.equal(msg(), '2/3 today')
})
test('the deploy stages every same-site file the page references', () => {
  const host = HTML.match(/rel="canonical" href="(https:\/\/[^"/]+)\/"/)[1]
  const refs = [...HTML.matchAll(/<(?:link|script|img|source|video|audio|meta)\b[^>]*?\b(?:src|href|content)="([^"]+)"/g)]
    .map((m) => m[1].replace(host, '')).filter((r) => /^\/[^/]/.test(r)).map((r) => r.slice(1).split(/[?#]/)[0])
  assert.ok(refs.includes('favicon.svg') && refs.includes('og.png'))
  const staged = read('.github/workflows/deploy.yml').match(/&& cp (.+) _site\//)[1].split(' ')
  assert.ok(staged.includes('index.html'))
  assert.deepEqual([...new Set(refs)].filter((r) => !staged.includes(r)), [])
})

// Known bug (todo = reported, does not fail the run).
test('the Daily Love Process section has a 繁中 copy', { todo: 'section stays English after the toggle' }, () => {
  const start = HTML.lastIndexOf('<h2', HTML.indexOf('Daily Love Process'))
  assert.match(HTML.slice(start, HTML.indexOf('</main>')), /data-zh="/)
})
