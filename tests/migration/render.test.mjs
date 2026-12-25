import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { extractMain, renderPage, renderNavigation, assertPagePath } from '../../tools/site/render.mjs';

const ROOT = new URL('../../', import.meta.url);
const read = (path) => readFileSync(new URL(path, ROOT), 'utf8').replaceAll('\r\n', '\n');
const manifest = JSON.parse(read('src/content/manifest.json'));
const template = read('src/templates/page.html');
const fields = { title: 'Проверка', rootPrefix: './', navigation: '<li>Раздел</li>', body: '  <main id="main">Текст</main>' };

test('pilot: renderer экранирует текст, но не пересобирает проверенный HTML', () => {
  const html = renderPage(template, { ...fields, title: 'А & Б <В> "Г"' });
  assert.ok(html.includes('<title>А &amp; Б &lt;В&gt; &quot;Г&quot;</title>'));
  assert.ok(html.includes(fields.body));
});

test('pilot: вставки обрабатываются за один проход, литерал в теле не становится кодом', () => {
  const body = '  <main id="main">{{TITLE}}</main>';
  assert.ok(renderPage(template, { ...fields, body }).includes(body));
});

test('registry template: incomplete transfer notice does not cancel full goal or rewrite body quotations', () => {
  const old = 'Содержание неполное. Полная миграция и публичный запуск на этом этапе не выполняются.';
  const body = `  <main id="main"><p>${old}</p></main>`;
  const html = renderPage(template, { ...fields, body, registryPreview: true });
  assert.ok(html.includes('Демонстрационный прототип. Перенос содержания не завершён.'));
  assert.ok(html.includes('Полнота переноса и официальный запуск не подтверждены.'));
  assert.ok(html.includes(body));
  assert.ok(renderPage(template, fields).includes(old));
});

for (const [label, change] of [
  ['неизвестный токен', (s) => s.replace('{{TITLE}}', '{{UNKNOWN}}')],
  ['пропущенный токен', (s) => s.replace('{{BODY}}', '')],
  ['повтор body', (s) => s + '{{BODY}}'],
  ['выражение вместо токена', (s) => s.replace('{{TITLE}}', '{{TITLE + 1}}')],
  ['незакрытый токен', (s) => s + '{{BROKEN'],
]) test(`pilot: renderer отклоняет ${label}`, () => {
  assert.throws(() => renderPage(change(template), fields), /template/);
});

test('pilot: rootPrefix ограничен локальными относительными префиксами', () => {
  for (const rootPrefix of ['/', 'https://example.invalid/', '', '../x/', '\\']) {
    assert.throws(() => renderPage(template, { ...fields, rootPrefix }), /prefix/);
  }
});

for (const path of ['../index.html', '/index.html', 'news\\index.html', 'news/../index.html',
  'news//index.html', 'news/index.html?x=1', '%2e%2e/index.html', 'CON/index.html', 'aux.txt/index.html', 'News/index.html']) {
  test(`pilot: небезопасный путь отклоняется (${path})`, () => assert.throws(() => assertPagePath(path), /path/));
}

test('pilot: неизвестная/повторная страница навигации не принимается', () => {
  assert.throws(() => renderNavigation('home', [...manifest.pages, manifest.pages[0]]), /pages/);
  assert.throws(() => renderNavigation('absent', manifest.pages), /page/);
});

test('pilot: извлечение main требует ровно один именованный блок', () => {
  for (const html of ['<div>Нет main</div>', '  <main></main>\n  <main></main>', '  <main>Не закрыт']) {
    assert.throws(() => extractMain(html), /main/);
  }
});

for (const page of manifest.pages) {
  test(`pilot: общий шаблон сохраняет весь ${page.path}`, () => {
    const original = read(page.path);
    const rootPrefix = '../'.repeat(page.path.split('/').length - 1) || './';
    const generated = renderPage(template, {
      title: `${page.title} — демонстрационный прототип института «Микроб»`,
      rootPrefix,
      navigation: renderNavigation(page.id, manifest.pages),
      body: extractMain(original),
    });
    assert.equal(generated, original, 'весь HTML, не только фрагмент/число страниц');
    assert.equal((generated.match(/aria-current="page"/g) ?? []).length, page.id === 'news-kyrgyzstan' ? 0 : 1);
  });
}
