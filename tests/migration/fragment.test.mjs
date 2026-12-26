import test from 'node:test';
import assert from 'node:assert/strict';
import { reviewedFragment } from '../../tools/site/fragment.mjs';

test('reviewed fragment: canonical content, text/entities and IDs without a second h1/main', () => {
  const result = reviewedFragment('<section id="top" class="content-section"><h2>A &amp; B</h2><p>&lt;text&gt; &#x41;</p></section>');
  assert.ok(result.ids.has('top'));
  assert.equal(result.html, '<section id="top" class="content-section"><h2>A &amp; B</h2><p>&lt;text&gt; &#x41;</p></section>');
});

test('reviewed fragment: href/src rewriting only via caller resolver, never raw replacement', () => {
  const calls = [];
  const result = reviewedFragment('<p><a id="use-1" href="../source/?v=2&amp;k=3">A &amp; B</a></p>', (tag) => {
    calls.push(tag); return { href: '../../about/index.html#part' };
  });
  assert.equal(calls[0].attrs.href, '../source/?v=2&k=3');
  assert.match(result.html, /href="\.\.\/\.\.\/about\/index.html#part"/);
});

for (const body of [
  '<script>active()</script>', '<p onclick="active()">text</p>', '<h1>second h1</h1>', '<main>nested landmark</main>',
  '<p style="display:none">text</p>', '<iframe src="https://other.invalid/"></iframe>',
  '<a href="javascript:active()">link</a>', '<a href="java&#x73;cript:active()">link</a>',
  '<img src="https://other.invalid/image.png" alt="test">', '<p id="same">1</p><p id="same">2</p>',
  '<p title=x>unquoted attribute</p>', '<p>unknown &madeup;</p>', '<p>unclosed', '<div><p>x</div></p>',
  '<p>raw < text</p>', '<form action="/">text</form>',
]) test(`reviewed fragment rejects ${body}`, () => assert.throws(() => reviewedFragment(body), /fragment:/));

test('reviewed fragment: no implicit publication of a URL without a resolver', () => {
  assert.throws(() => reviewedFragment('<a href="https://www.microbe.ru/">source</a>'), /resolver/);
});

test('reviewed fragment: external note is generated text, image dimensions cannot be invented', () => {
  const link = reviewedFragment('<a href="https://other.invalid/">External</a>', () => ({ href: 'https://other.invalid/', externalNote: true }));
  assert.match(link.html, /\(внешний сайт\)/);
  assert.throws(() => reviewedFragment('<img src="./image.png" alt="Image">', () => ({ src: './image.png' })), /dimensions/);
});

const tableRegion=(headers='h')=>`<div class="table-scroll" role="group" tabindex="0" aria-labelledby="cap"><table><caption id="cap">Source table</caption><thead><tr><th id="h" scope="col">Value</th></tr></thead><tbody><tr><td headers="${headers}">42</td></tr></tbody></table></div>`;
test('reviewed fragment: narrow named table scroll group and same-table header references accepted',()=>{
  assert.equal(reviewedFragment(tableRegion()).html,tableRegion());
});
for(const [label,html]of[
  ['missing header',tableRegion('missing')],
  ['header points to caption',tableRegion('cap')],
  ['cross table header',tableRegion().replace('</div>','<table><tr><td headers="h">Other</td></tr></table></div>')],
  ['bad scope',tableRegion().replace('scope="col"','scope="bad"')],
  ['missing scroll label',tableRegion().replace('aria-labelledby="cap"','aria-labelledby="missing"')],
  ['arbitrary focusable div','<div tabindex="0">Not table scroll</div>'],
  ['false role',tableRegion().replace('role="group"','role="button"')],
])test('reviewed fragment refuses table '+label,()=>assert.throws(()=>reviewedFragment(html),/fragment:/));
