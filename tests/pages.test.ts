import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import { renderPage } from '../scripts/write-pages';

const template = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const page = renderPage(template, {
  title: 'Sigulda, 01 — "9139" <Rukitis>',
  description: 'January 2025 & Konica',
  path: '/g/9139/rr-1',
  image: { path: 'generated/social/9139/RR (1).jpg?v=abc', width: 1200, height: 800 }
});
const tag = (name: string) => page.match(new RegExp(`<meta (?:property|name)="${name}" content="([^"]*)"`))?.[1];

test('a photograph page carries its own title, text and picture', () => {
  assert.match(page, /<title>Sigulda, 01 — &quot;9139&quot; &lt;Rukitis&gt;<\/title>/);
  assert.equal(tag('og:title'), 'Sigulda, 01 — &quot;9139&quot; &lt;Rukitis&gt;');
  assert.equal(tag('twitter:title'), tag('og:title'));
  assert.equal(tag('description'), 'January 2025 &amp; Konica');
  assert.equal(tag('og:url'), 'https://gallery.rukitis.com/g/9139/rr-1');
  assert.equal(tag('og:image'), 'https://gallery.rukitis.com/generated/social/9139/RR%20(1).jpg?v=abc');
  assert.equal(tag('twitter:image'), tag('og:image'));
  assert.equal(tag('og:image:width'), '1200');
  assert.equal(tag('og:image:height'), '800');
  assert.equal(tag('twitter:card'), 'summary_large_image');
});

test('text that looks like a replacement pattern is kept as written', () => {
  const odd = renderPage(template, { title: "$& $1 $'", description: 'x', path: '/' });
  assert.ok(odd.includes("<title>$&amp; $1 $'</title>"));
});

test('pages without a picture keep the small card and an absolute image address', () => {
  const plain = renderPage(template, { title: 'Collections', description: 'x', path: '/collections' });
  assert.match(plain, /<meta property="og:image" content="https:\/\/gallery\.rukitis\.com\/favicon-dr\.png"/);
  assert.match(plain, /<meta name="twitter:card" content="summary"/);
});

test('the upload page is hidden from search engines', () => {
  const hidden = renderPage(template, { title: 'Upload', description: 'x', path: '/admin', hidden: true });
  assert.match(hidden, /<meta name="robots" content="noindex"/);
});
