import assert from 'node:assert/strict';
import { reviewedFragment } from './fragment.mjs';

const keepResources = ({ attrs }) => Object.fromEntries(['href', 'src'].filter(name => Object.hasOwn(attrs, name)).map(name => [name, attrs[name]]));

// Проекция УЖЕ канонического фрагмента, не parser/sanitizer старого HTML.
// Меняются только целые блоки известного домашнего рецепта; исходные bytes и
// квитанции reviewed не переписываются. Любая новая вложенность требует решения.
export function renderHomeBody(html, { aboutHref = './about/index.html' } = {}) {
  assert.equal(aboutHref, './about/index.html', 'home layout: canonical baseline About destination required');
  reviewedFragment(html, keepResources);
  if (!/class="[^"]*\bhome-introduction\b/.test(html)) return html;
  assert.ok((html.match(/<div\b/g) ?? []).length === 2 && (html.match(/<section\b/g) ?? []).length === 2,
    'home layout: exact reviewed component boundaries required');
  const parts = html.match(/^<div>(<div class="home-introduction">[\s\S]*?<\/div>)(<section class="content-section home-news">[\s\S]*?<\/section>)(<section class="content-section home-news">[\s\S]*?<\/section>)<\/div>\n?$/);
  assert.ok(parts, 'home layout: known three-component recipe required, no discarded content');
  const [, intro, news, updates] = parts;
  assert.ok(news.startsWith('<section class="content-section home-news"><h2>Новости</h2>') &&
    updates.startsWith('<section class="content-section home-news"><h2>Последние обновления</h2>'), 'home layout: original news and update headings required');
  const result = `<div class="home-content">${news}${updates}<section class="content-section home-about"><h2>Об институте</h2>${intro}<p class="home-about__link"><a href="${aboutHref}">Подробнее об институте</a></p></section></div>\n`;
  reviewedFragment(result, keepResources);
  return result;
}
