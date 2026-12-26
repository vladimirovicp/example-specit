import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { renderHomeBody } from '../../tools/site/home.mjs';
import { prepareRegistrySite } from '../../tools/site/prepare-registry.mjs';
import { registryFixture } from './registry-fixture.mjs';

const intro = '<div class="home-introduction"><p>First unchanged paragraph.</p><p>Second unchanged paragraph.</p></div>';
const news = '<section class="content-section home-news"><h2>Новости</h2><ul class="news-list"><li><p>24.12.2026 News</p></li></ul></section>';
const updates = '<section class="content-section home-news"><h2>Последние обновления</h2><ul class="news-list"><li><p>24.12.2026 Update</p></li><li><p>27.11.2026 Update</p></li></ul></section>';
const source = `<div>${intro}${news}${updates}</div>\n`;

test('home layout: reorder whole reviewed components, never rewrite their text, dates or source bytes', () => {
  const result = renderHomeBody(source);
  assert.ok(result.includes(news + updates)); assert.ok(result.includes(intro));
  assert.ok(result.indexOf(updates) < result.indexOf(intro));
  assert.match(result, /<h2>Об институте<\/h2>/);
  assert.match(result, /href="\.\/about\/index.html">Подробнее об институте<\/a>/);
  assert.equal(source, `<div>${intro}${news}${updates}</div>\n`);
  assert.equal((result.match(/Update/g) ?? []).length, 2);
});

test('home layout: ordinary synthetic custom bodies remain unchanged, not interpreted as the source recipe', () => {
  const html = '<p>Independent reviewed body.</p>\n'; assert.equal(renderHomeBody(html), html);
});

for (const [label, change] of [
  ['third section', s => s.replace('</div>\n', '<section>Unknown retained content</section></div>\n')],
  ['nested section', s => s.replace('24.12.2026 News', '<section>Nested text</section>')],
  ['nested div', s => s.replace('First unchanged paragraph.', '<div>Nested text</div>')],
  ['wrong heading', s => s.replace('<h2>Новости</h2>', '<h2>Other</h2>')],
  ['unexpected extra text', s => s.replace('</div>\n', 'Do not discard this text</div>\n')],
  ['different intro class', s => s.replace('class="home-introduction"', 'class="home-introduction other"')],
  ['duplicate introduction', s => s.replace(intro, intro + intro)],
  ['active script', s => s.replace('First unchanged paragraph.', '<script>active()</script>')],
]) test('home layout rejects ' + label + ' instead of dropping or guessing content', () => {
  assert.throws(() => renderHomeBody(change(source)), /home layout|fragment/);
});

test('home layout: external destinations and repeated updates survive unchanged', () => {
  const html = source.replace('24.12.2026 News', '<a href="https://www.microbe.ru/synthetic-news/" id="news-link">News title</a> <span class="external-note">(внешний сайт)</span>');
  const result = renderHomeBody(html);
  assert.match(result, /href="https:\/\/www.microbe.ru\/synthetic-news\/" id="news-link">News title<\/a> <span class="external-note">\(внешний сайт\)<\/span>/);
  assert.ok(result.includes(updates));
});

test('home layout: only canonical baseline About destination is an interface addition', () => {
  assert.throws(() => renderHomeBody(source, { aboutHref: 'https://other.invalid/' }), /home layout/);
});

test('home preparation: compact heading, no duplicate overview/context, full limitations below content', () => {
  const f = registryFixture(), m = f.registry.materials[0];
  writeFileSync(join(f.projectRoot, m.bodyPath), source);
  m.contentExtent = 'excerpt';
  m.processingNotes = 'Synthetic note <not markup> & no files included.'; f.save();
  const old = readFileSync(join(f.projectRoot, 'index.html'));
  const prepared = prepareRegistrySite({ projectRoot: f.projectRoot, mode: 'preview' });
  const html = readFileSync(join(prepared.siteRoot, 'index.html'), 'utf8');
  assert.match(html, /<h1>Институт «Микроб»<\/h1>/);
  assert.doesNotMatch(html, /Разделы прототипа|home-sections__list|class="section-context"/);
  assert.equal((html.match(/class="section-directory container"/g) ?? []).length, 1);
  assert.ok(html.indexOf('<h2>Новости</h2>') < html.indexOf('<h2>Последние обновления</h2>'));
  assert.ok(html.indexOf('<h2>Последние обновления</h2>') < html.indexOf('<h2>Об институте</h2>'));
  assert.ok(html.indexOf(intro) < html.indexOf('О прототипе и источниках'));
  const header = html.match(/<header class="page-header">([\s\S]*?)<\/header>/)[1];
  assert.ok(!header.includes('Дата среза') && !header.includes('Synthetic note'));
  assert.match(html, /Демонстрационный прототип. Перенос содержания не завершён./);
  assert.match(html, /Дата среза ещё не согласована/); assert.match(html, /Показан сокращённый фрагмент материала/);
  assert.match(html, /Synthetic note &lt;not markup&gt; &amp; no files included/);
  assert.deepEqual(readFileSync(join(f.projectRoot, 'index.html')), old);
});

test('home preparation: inner pages retain their title, source/status placement and contextual navigation', () => {
  const f = registryFixture(), prepared = prepareRegistrySite({ projectRoot: f.projectRoot, mode: 'preview' });
  const html = readFileSync(join(prepared.siteRoot, 'about/index.html'), 'utf8');
  const title = f.registry.materials.find(m => m.id === 'about').title;
  assert.ok(html.includes(`<h1>${title}</h1>`)); assert.match(html, /class="section-context"/);
  assert.ok(html.indexOf('Дата среза ещё не согласована') < html.indexOf('class="page-body prose"'));
  assert.match(html, /aria-label="Источники"/); assert.ok(!html.includes('home-provenance'));
});
