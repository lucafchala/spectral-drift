import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
const html = read('index.html');
const js = read('app.js');
const scriptSrc = read('_headers').match(/script-src ([^;]+);/)[1].split(' ');

// The CSP silently drops script written in the HTML: a new onclick would only stop working in production.
test('no script and no event handler in the HTML', () => {
  assert.ok(!scriptSrc.includes("'unsafe-inline'"));
  for (const f of ['index.html', '404.html']) {
    for (const [tag, src] of read(f).matchAll(/<script\b(?:[^>]*\ssrc="([^"]*)")?[^>]*>/g)) {
      assert.ok(src === 'app.js' || scriptSrc.includes(src), `${f}: ${tag}`);
      assert.match(tag, /data-cfasync="false"/, f);
    }
    assert.doesNotMatch(read(f), /<[^>]+\son[a-z]+\s*=|javascript:/i, f);
  }
});

// A plain <script> holds the first paint (p5.js is 1 MB), and any <script> at all holds `load`, which is when p5.js
// starts: fotos' notice has to stay a preload.
test('the page waits for no other site', () => {
  const tags = [...html.matchAll(/<script\b[^>]*>/g)].map((m) => m[0]);
  assert.equal(tags.length, 2);
  for (const tag of tags) assert.match(tag, /\sdefer[\s>]/);
  assert.match(tags[1], /p5\.min\.js" integrity="sha512-[^"]{88}" crossorigin="anonymous"/);
  assert.match(html, /<link rel="preload" as="script" href="https:\/\/fotos\.lucafchala\.com\/destaque\.js"/);
});

test('every control is wired', () => {
  const list = (s) => [...s.matchAll(/'([^']+)'/g)].map((m) => m[1]);
  const inputs = [...js.matchAll(/^onInput\(\[([^\]]+)\]/gm)].flatMap((m) => list(m[1]));
  const ids = [...html.matchAll(/<input type="(?:range|color)" id="([^"]+)"/g)].map((m) => m[1]);
  assert.equal(ids.length, 9);
  assert.deepEqual(inputs.sort(), ids.sort());
  for (const id of ids) assert.ok(html.includes(`id="${id}-value"`), id);
  const actions = js.match(/const ACTIONS = \{([^}]+)\}/)[1].split(',').map((s) => s.trim());
  const buttons = [...html.matchAll(/<button\b[^>]*>/g)].map((m) => m[0].match(/data-action="([^"]+)"/)?.[1]);
  assert.deepEqual(buttons.sort(), actions.sort());
});

// Without it the page stays on "Initializing wave field…" forever.
test('without JavaScript, the page says it needs it', () => {
  assert.match(html, /<noscript><style>#loading-msg \{ display: none; \}<\/style><div class="loading">[^<]*JavaScript/);
});
