import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const ROOT = new URL('../../', import.meta.url);
const read = (path) => readFileSync(new URL(path, ROOT), 'utf8');
const pages = ['index.html', 'news/index.html', 'news/kyrgyzstan-courses/index.html', 'about/index.html', 'sveden/index.html'];
const contents = new Map([
  ['about/index.html', ['about-institute-name', 'about-institute-purpose', 'about-institute-history']],
  ['sveden/index.html', ['education-basics', 'education-programs', 'education-documents']],
]);

// Узкие проверки нового HTML, не DOM-парсер и не замена проверки layout/клавиатуры.
function validateContents(html, targets) {
  const nav = html.match(/<nav class="page-contents" aria-labelledby="([^"]+)">([\s\S]*?)<\/nav>/);
  assert.ok(nav, 'gov-design: contents landmark');
  assert.ok(nav[2].includes(`id="${nav[1]}"`), 'gov-design: contents label');
  assert.ok(nav[2].includes('На этой странице'), 'gov-design: meaningful label');
  const links = [...nav[2].matchAll(/<a href="#([^"]+)">([^<]+)<\/a>/g)];
  assert.deepEqual(links.map((m) => m[1]), targets, 'gov-design: exact local anchors');
  for (const id of targets) assert.ok(html.includes(`id="${id}"`), 'gov-design: section exists');
  assert.ok(html.includes('class="page-layout"') && html.includes('class="page-body"'), 'gov-design: responsive wrappers');
  assert.ok(html.indexOf(nav[0]) < html.indexOf('class="page-body"'), 'gov-design: contents before article');
}

for (const [path, targets] of contents) {
  test(`gov-design: оглавление и существующие разделы ${path}`, () => validateContents(read(path), targets));
}
const fixture = '<div class="page-layout"><nav class="page-contents" aria-labelledby="toc"><p id="toc">На этой странице</p><ul><li><a href="#section">Раздел</a></li></ul></nav><div class="page-body"><section id="section"></section></div></div>';
test('gov-design: корректный минимальный пример оглавления', () => validateContents(fixture, ['section']));
for (const [name, mutate] of [
  ['нет оглавления', (s) => s.replace('class="page-contents"', 'class="other"')],
  ['нет подписи', (s) => s.replace('id="toc"', 'id="other"')],
  ['чужой якорь', (s) => s.replace('href="#section"', 'href="#other"')],
  ['нет раздела', (s) => s.replace('id="section"', 'id="other"')],
  ['нет сетки', (s) => s.replace('class="page-layout"', 'class="other"')],
]) test(`gov-design: отклоняет ${name}`, () => assert.throws(() => validateContents(mutate(fixture), ['section'])));

test('gov-design: единая ссылка учреждения ведёт на главную из каждой глубины', () => {
  for (const path of pages) {
    const html = read(path);
    const link = html.match(/<a class="site-identity__home" href="([^"]+)">([^<]+)<\/a>/);
    assert.ok(link, `${path}: identity link`);
    assert.match(link[2], /Микроб/);
    assert.equal(new URL(link[1], `https://prototype.invalid/prototype/${path}`).href, 'https://prototype.invalid/prototype/index.html');
  }
});

test('gov-design: верхний возврат статьи называет родительский раздел', () => {
  const html = read('news/kyrgyzstan-courses/index.html');
  assert.match(html, /<nav class="breadcrumbs" aria-label="Хлебные крошки">/);
  assert.match(html, /<a class="back-link" href="\.\.\/index\.html"><span aria-hidden="true">← <\/span>Новости<\/a>/);
  assert.ok(html.indexOf('class="back-link"') < html.indexOf('<h1 '));
  assert.match(html, /class="article-return"/); // Нижний возврат не удалён.
});

test('gov-design: формат PDF декоративен и не заменяет полное название/метаданные', () => {
  const html = read('sveden/index.html');
  assert.match(html, /<span class="document-format" aria-hidden="true">PDF<\/span>/);
  assert.match(html, /class="document-link" id="DOC-001"/);
  assert.match(html, /<span class="document-meta">PDF — на действующем сайте<\/span>/);
});

test('gov-design: источник, skill и план адаптации доступны локально', () => {
  const skill = read('.agents/skills/gov-design/SKILL.md');
  assert.match(skill, /^---\r?\nname: gov-design\r?\ndescription:/);
  assert.ok(skill.includes('references/sources.md'));
  assert.match(read('.agents/skills/gov-design/references/sources.md'), /standart\.gov\.design/);
  assert.match(read('docs/design/gov-design-adaptation.md'), /Стандарту цифрового государства/);
});

test('gov-design: токены типографики/ритма и прежняя палитра', () => {
  const tokens = read('src/styles/_tokens.scss');
  for (const color of ['#F4F6F8', '#FFFFFF', '#1F2937', '#4B5563', '#183B63', '#9C3B00']) assert.ok(tokens.includes(color));
  assert.match(tokens, /\$font-size-body: 1rem;/);
  assert.match(tokens, /\$font-size-body-desktop: 1\.125rem;/);
  assert.match(tokens, /\$navigation-breakpoint: 48rem;/);
  assert.match(tokens, /\$container-max: 75rem;/);
  assert.match(read('src/styles/_base.scss'), /font-size: 2\.75rem;/);
  assert.match(read('src/styles/_layout.scss'), /grid-template-columns: repeat\(12, minmax\(0, 1fr\)\);/);
});

test('gov-design: нет обрезания, фиксированных текстовых высот и декоративной анимации', () => {
  const css = ['_base.scss', '_layout.scss', 'components/_navigation.scss', 'components/_news.scss', 'components/_documents.scss', 'components/_tables.scss']
    .map((path) => read(`src/styles/${path}`).replace(/\/\/[^\n]*/g, '')).join('\n');
  assert.doesNotMatch(css, /line-clamp|text-overflow|overflow(?:-x)?:\s*hidden|(?:^|[;{}\s])height\s*:|\banimation\s*:|\btransition\s*:/);
});

test('gov-design: новости главной имеют отдельный заголовок и переход к списку', () => {
  const html = read('index.html');
  assert.match(html, /<div class="home-news__header">\s*<h2 id="home-news-heading">Новости<\/h2>\s*<a class="home-news__all" href="\.\/news\/index\.html">К списку новостей<\/a>\s*<\/div>/);
  assert.ok(html.indexOf('id="home-sections"') < html.indexOf('id="home-news"'));
});

test('gov-design: блоки главной полноширинные, три раздела идут в ряд только на широком экране', () => {
  const css = read('src/styles/_layout.scss');
  assert.match(css, /\.home-sections,\s*\.home-news\s*\{\s*grid-column: 1 \/ -1;/);
  assert.match(css, /@media \(min-width: 64rem\)\s*\{\s*\.home-page \.home-sections__list\s*\{\s*grid-template-columns: repeat\(3, minmax\(0, 1fr\)\);/);
});
