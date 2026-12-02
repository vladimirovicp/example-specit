import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';

// T011: целевые строковые проверки обычного вручную написанного HTML пяти страниц.
// Не строим DOM/дерево тегов и не проверяем произвольный HTML, CSS или доступное имя.
// Регулярные выражения не заменяют HTML-валидатор и ручную матрицу quickstart.md.
const ROOT = new URL('../../', import.meta.url);
const ROUTES = new Map([
  ['home', 'index.html'],
  ['news', 'news/index.html'],
  ['news-kyrgyzstan', 'news/kyrgyzstan-courses/index.html'],
  ['about', 'about/index.html'],
  ['education', 'sveden/index.html'],
]);
const ORIGIN = 'https://prototype.invalid/demo/';

function entities(value) {
  const named = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
  return value.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos|nbsp);/gi, (_, entity) => {
    if (!entity.startsWith('#')) return named[entity.toLowerCase()];
    const number = entity[1].toLowerCase() === 'x'
      ? Number.parseInt(entity.slice(2), 16) : Number(entity.slice(1));
    assert.ok(number > 0 && number <= 0x10ffff, 'HTML entity: invalid code point');
    return String.fromCodePoint(number);
  });
}

function text(value) {
  return entities(value.replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();
}

// Только извлечение конкретного атрибута из уже найденного opening tag, не HTML-парсер.
function attr(tag, name) {
  const match = tag.match(new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'=<>\x60]+))`, 'i'));
  return match ? entities(match[1] ?? match[2] ?? match[3]) : undefined;
}

function hasAttr(tag, name) {
  return new RegExp(`\\s${name}(?=[\\s=/>])`, 'i').test(tag);
}

function hasClass(tag, name) {
  return (attr(tag, 'class') ?? '').split(/\s+/).includes(name);
}

function nonempty(value, label) {
  assert.ok(typeof value === 'string' && value.trim(), label);
}

function unique(values, label) {
  assert.equal(new Set(values).size, values.length, label);
}

function one(matches, label) {
  assert.equal(matches.length, 1, label);
  return matches[0];
}

function localUrl(value, pagePath) {
  nonempty(value, 'URL: empty');
  assert.equal(value, value.trim(), 'URL: whitespace');
  assert.ok(!/[\u0000-\u0020\\]/.test(value), 'URL: control/space/backslash');
  assert.ok(!value.startsWith('/') && !/^[a-z][a-z\d+.-]*:/i.test(value), 'URL: must be relative');
  assert.ok(!value.includes('?'), 'URL: query forbidden');
  assert.ok(!value.split('#')[0].includes('%'), 'URL: encoded local path unsupported');
  const url = new URL(value, new URL(pagePath, ORIGIN));
  assert.ok(url.href.startsWith(ORIGIN), 'URL: escapes demo subfolder');
  return { path: url.pathname.slice(new URL(ORIGIN).pathname.length), hash: url.hash };
}

export function validatePages(documents, content, shortName, resourceExists) {
  assert.ok(documents instanceof Map, 'Documents: Map required');
  assert.equal(documents.size, ROUTES.size, 'Documents: exactly five');
  assert.equal(content.pages.length, ROUTES.size, 'Page: exactly five');
  const byPath = new Map(content.pages.map((page) => [page.path, page]));
  for (const [id, path] of ROUTES) {
    assert.equal(byPath.get(path)?.id, id, 'Page: route mismatch');
    assert.ok(documents.has(path), `Documents: missing ${path}`);
  }
  const allowedExternal = new Set(content.sources.filter((s) => s.status === 'checked').map((s) => new URL(s.url).href));
  const prepared = new Map();

  for (const [path, original] of documents) {
    assert.ok(ROUTES.has(byPath.get(path)?.id), 'Documents: unexpected path');
    assert.ok(typeof original === 'string' && !original.includes('\ufffd'), 'HTML: UTF-8/replacement character');
    const withoutComments = original.replace(/<!--[\s\S]*?-->/g, '');
    // Маркеры в JS, style и template не должны выдавать себя за готовое содержание.
    const html = withoutComments.replace(/<(script|style|template)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, '');
    const head = one([...html.matchAll(/<head\b[^>]*>([\s\S]*?)<\/head\s*>/gi)], 'HTML: head')[1];
    const body = one([...html.matchAll(/<body\b[^>]*>([\s\S]*?)<\/body\s*>/gi)], 'HTML: body')[1];
    const tags = [...html.matchAll(/<[a-z][^>]*>/gi)].map((m) => m[0]);
    const ids = tags.map((tag) => attr(tag, 'id')).filter((id) => id !== undefined);
    for (const id of ids) assert.match(id, /^\S+$/, 'HTML: nonempty ID without whitespace');
    unique(ids, 'HTML: duplicate ID');
    const title = text(one([...head.matchAll(/<title\b[^>]*>([\s\S]*?)<\/title\s*>/gi)], 'HTML: title')[1]);
    const h1 = text(one([...body.matchAll(/<h1\b[^>]*>([\s\S]*?)<\/h1\s*>/gi)], 'HTML: one h1')[1]);
    nonempty(title, 'HTML: empty title'); nonempty(h1, 'HTML: empty h1');
    assert.ok(title.includes(byPath.get(path).title), 'HTML: title must identify Page');
    const main = one([...body.matchAll(/<main\b([^>]*)>([\s\S]*?)<\/main\s*>/gi)], 'HTML: one main');
    nonempty(text(main[2]), 'HTML: empty main');
    const header = [...body.matchAll(/<header\b[^>]*>([\s\S]*?)<\/header\s*>/gi)][0];
    const footer = [...body.matchAll(/<footer\b[^>]*>([\s\S]*?)<\/footer\s*>/gi)][0];
    assert.ok(header && footer, 'HTML: header/footer');
    const identity = [content.instituteProfile.name, shortName].find((name) => name && text(header[1]).includes(name));
    nonempty(identity, 'HTML: institution identity in header');
    assert.ok(text(header[1]).includes(content.instituteProfile.affiliation), 'HTML: affiliation in header');
    assert.ok(text(body).includes('Демонстрационный прототип'), 'HTML: prototype label');
    const htmlTag = one(tags.filter((tag) => /^<html\b/i.test(tag)), 'HTML: html tag');
    assert.equal(attr(htmlTag, 'lang'), 'ru', 'HTML: lang');
    assert.match(withoutComments, /^\s*<!doctype html\s*>/i, 'HTML: doctype');
    const metas = [...head.matchAll(/<meta\b[^>]*>/gi)].map((m) => m[0]);
    assert.ok(metas.some((tag) => attr(tag, 'charset')?.toLowerCase() === 'utf-8'), 'HTML: charset');
    const viewport = one(metas.filter((tag) => attr(tag, 'name') === 'viewport'), 'HTML: viewport');
    assert.match(attr(viewport, 'content') ?? '', /(?:^|,)\s*width\s*=\s*device-width\s*(?:,|$)/i, 'HTML: viewport width');
    assert.match(attr(viewport, 'content') ?? '', /(?:^|,)\s*initial-scale\s*=\s*1(?:\.0+)?\s*(?:,|$)/i, 'HTML: viewport scale');
    assert.ok(!/user-scalable\s*=\s*no|maximum-scale\s*=/i.test(attr(viewport, 'content')), 'HTML: zoom must not be restricted');
    assert.ok(!/<(?:base|form|input|select|textarea|iframe|object|embed)\b/i.test(html), 'HTML: unsupported active content');
    assert.ok(!/<style\b/i.test(withoutComments), 'HTML: use local SCSS, not inline style');
    for (const tag of tags) {
      assert.ok(!/\son[a-z]+\s*=/i.test(tag) && !hasAttr(tag, 'style'), 'HTML: inline handlers/styles');
      assert.ok(!['menu', 'menuitem', 'dialog'].includes(attr(tag, 'role')), 'HTML: no modal/menu roles');
    }

    const nav = one([...body.matchAll(/<nav\b([^>]*)>([\s\S]*?)<\/nav\s*>/gi)].filter((m) => hasClass(`<nav${m[1]}>`, 'site-navigation')), 'HTML: primary nav');
    assert.ok(!hasAttr(`<nav${nav[1]}>`, 'hidden') && attr(`<nav${nav[1]}>`, 'data-enhanced') !== 'true', 'HTML: nav fallback');
    const toggle = one([...nav[2].matchAll(/<button\b([^>]*)>([\s\S]*?)<\/button\s*>/gi)].filter((m) => hasClass(`<button${m[1]}>`, 'site-navigation__toggle')), 'HTML: toggle');
    assert.equal(text(toggle[2]), 'Меню', 'HTML: toggle label');
    const buttonTag = `<button${toggle[1]}>`;
    assert.equal(attr(buttonTag, 'type'), 'button', 'HTML: button type');
    assert.ok(hasAttr(buttonTag, 'hidden'), 'HTML: toggle hidden before JS');
    const listTag = one([...nav[2].matchAll(/<(?:ul|ol)\b[^>]*>/gi)].map((m) => m[0]).filter((tag) => hasClass(tag, 'site-navigation__links')), 'HTML: nav list');
    nonempty(attr(listTag, 'id'), 'HTML: nav list ID');
    assert.equal(attr(buttonTag, 'aria-controls'), attr(listTag, 'id'), 'HTML: aria-controls');
    assert.ok(['false', undefined].includes(attr(buttonTag, 'aria-expanded')), 'HTML: initial aria-expanded');
    assert.ok(!hasAttr(listTag, 'hidden') && !hasAttr(listTag, 'inert') && attr(listTag, 'aria-hidden') !== 'true', 'HTML: links visible without JS');
    assert.ok(nav[2].indexOf(toggle[0]) < nav[2].indexOf(listTag), 'HTML: toggle before links');
    for (const match of body.matchAll(/<button\b[^>]*>/gi)) {
      assert.ok(hasClass(match[0], 'site-navigation__toggle') || hasAttr(match[0], 'disabled'), 'HTML: fake active button');
    }
    const anchors = [...body.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a\s*>/gi)];
    const skip = one(anchors.filter((m) => hasClass(`<a${m[1]}>`, 'skip-link')), 'HTML: skip-link');
    assert.equal(attr(`<a${skip[1]}>`, 'href'), `#${attr(main[0].slice(0, main[0].indexOf('>') + 1), 'id')}`, 'HTML: skip target must be main');
    nonempty(text(skip[2]), 'HTML: skip label');
    prepared.set(path, { html, body, tags, anchors, ids: new Set(ids), title, h1, identity, nav });

    const styles = tags.filter((tag) => /^<link\b/i.test(tag));
    assert.ok(styles.some((tag) => attr(tag, 'rel') === 'stylesheet' && localUrl(attr(tag, 'href'), path).path === 'src/styles/main.scss'), 'HTML: main stylesheet');
    for (const tag of styles) {
      const target = localUrl(attr(tag, 'href'), path);
      assert.ok(!target.hash && target.path.startsWith('src/') && resourceExists(target.path), 'HTML: local link resource');
    }
    const scripts = [...withoutComments.replace(/<template\b[^>]*>[\s\S]*?<\/template\s*>/gi, '').matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)];
    assert.ok(scripts.length > 0, 'HTML: main module');
    let hasMain = false;
    for (const script of scripts) {
      const tag = `<script${script[1]}>`;
      assert.equal(attr(tag, 'type'), 'module', 'HTML: module type');
      assert.equal(script[2].trim(), '', 'HTML: no inline script');
      const target = localUrl(attr(tag, 'src'), path);
      assert.ok(!target.hash && target.path.startsWith('src/') && resourceExists(target.path), 'HTML: local script');
      hasMain ||= target.path === 'src/scripts/main.js';
    }
    assert.ok(hasMain, 'HTML: main module');
    for (const tag of tags.filter((tag) => /^<img\b/i.test(tag))) {
      const target = localUrl(attr(tag, 'src'), path);
      const asset = content.assets.find((asset) => asset.localPath === target.path);
      assert.ok(asset && resourceExists(target.path), 'HTML: prepared local image');
      assert.equal(attr(tag, 'alt'), asset.alt, 'HTML: image alt');
    }
  }

  unique([...prepared.values()].map((p) => p.title), 'HTML: duplicate titles');
  unique([...prepared.values()].map((p) => p.h1), 'HTML: duplicate h1');
  assert.equal(new Set([...prepared.values()].map((p) => p.identity)).size, 1, 'HTML: inconsistent common identity');
  for (const [path, page] of prepared) {
    const navTargets = [];
    for (const anchor of page.anchors) {
      const tag = `<a${anchor[1]}>`;
      const href = attr(tag, 'href');
      nonempty(href, 'Link: href');
      const image = anchor[2].match(/<img\b[^>]*>/i)?.[0];
      assert.ok(text(anchor[2]) || attr(tag, 'aria-label')?.trim() || (image && attr(image, 'alt')?.trim()), 'Link: label');
      assert.ok(!hasAttr(tag, 'onclick') && attr(tag, 'role') !== 'button', 'Link: fake action');
      let target;
      if (/^https:\/\//i.test(href)) {
        assert.ok(!/[\u0000-\u0020\\]/.test(href), 'Link: external whitespace');
        const url = new URL(href);
        assert.ok(!url.username && !url.password && allowedExternal.has(url.href), 'Link: unrecorded external URL');
        // Для внешней пометки допускается текст ссылки или непосредственно следующий span.
        const after = page.body.slice(anchor.index + anchor[0].length).match(/^\s*<span\b[^>]*>([\s\S]*?)<\/span\s*>/i)?.[1] ?? '';
        const label = text(`${anchor[2]} ${after}`);
        assert.match(label, /на действующем сайте/i, 'Link: external notice');
        if (attr(tag, 'target') === '_blank') {
          assert.ok((attr(tag, 'rel') ?? '').split(/\s+/).includes('noopener'), 'Link: safe rel');
          assert.match(label, /новой вкладке/i, 'Link: new tab notice');
        }
      } else {
        target = localUrl(href, path);
        assert.ok(prepared.has(target.path), 'Link: unknown document');
        if (href.includes('#')) {
          nonempty(target.hash.slice(1), 'Link: empty anchor');
          const id = decodeURIComponent(target.hash.slice(1));
          assert.ok(prepared.get(target.path).ids.has(id), 'Link: missing anchor');
        }
      }
      if (attr(tag, 'aria-current') === 'page') assert.equal(target?.path, path, 'Link: false aria-current');
    }
    const navAnchors = [...page.nav[2].matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a\s*>/gi)];
    for (const anchor of navAnchors) {
      const tag = `<a${anchor[1]}>`;
      const target = localUrl(attr(tag, 'href'), path);
      navTargets.push(target.path);
      if (target.path === path) assert.equal(attr(tag, 'aria-current'), 'page', 'Nav: current page marker');
      else assert.equal(attr(tag, 'aria-current'), undefined, 'Nav: only current document marked');
      assert.ok(!hasAttr(tag, 'tabindex') && attr(tag, 'aria-hidden') !== 'true', 'Nav: native keyboard links');
    }
    for (const id of ['home', 'news', 'about', 'education']) assert.ok(navTargets.includes(ROUTES.get(id)), 'Nav: four main destinations');
  }
}

function fixture() {
  // Только синтетическая оболочка в памяти. Это не HTML-файлы прототипа и не его тексты.
  const content = {
    pages: [...ROUTES].map(([id, path]) => ({ id, path, title: `Тестовая страница ${id}` })),
    instituteProfile: { name: 'Тестовое учреждение', affiliation: 'Тестовая принадлежность' },
    sources: [{ url: 'https://example.org/source/', status: 'checked' }], assets: [],
  };
  const relative = (from, to) => `${'../'.repeat(from.split('/').length - 1)}${to}`;
  const documents = new Map(content.pages.map((page) => [page.path, `<!doctype html>
<html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${page.title}</title><link rel="stylesheet" href="${relative(page.path, 'src/styles/main.scss')}">
<script type="module" src="${relative(page.path, 'src/scripts/main.js')}"></script></head><body>
<a class="skip-link" href="#main">К содержанию</a>
<header>Тестовое учреждение. Тестовая принадлежность. Демонстрационный прототип</header>
<nav class="site-navigation"><button class="site-navigation__toggle" type="button" hidden aria-controls="nav-links" aria-expanded="false">Меню</button>
<ul class="site-navigation__links" id="nav-links">${content.pages.filter((p) => p.id !== 'news-kyrgyzstan').map((p) => `<li><a href="${relative(page.path, p.path)}"${p.id === page.id ? ' aria-current="page"' : ''}>${p.title}</a></li>`).join('')}</ul></nav>
<main id="main"><h1>${page.title}</h1><p>Синтетический пример для проверки правил.</p>
<a href="https://example.org/source/">Источник на действующем сайте</a></main><footer>Тестовые ограничения</footer>
</body></html>`]));
  return { documents, content, resources: new Set(['src/styles/main.scss', 'src/scripts/main.js']) };
}

function checkFixture(data) {
  validatePages(data.documents, data.content, 'Тестовый институт', (path) => data.resources.has(path));
}

test('shared: HTML fixtures: корректные пять оболочек и глубокие относительные пути', () => {
  assert.doesNotThrow(() => checkFixture(fixture()));
});

test('shared: HTML fixtures: существующий межстраничный якорь и безопасная новая вкладка', () => {
  const data = fixture();
  data.documents.set('index.html', data.documents.get('index.html')
    .replace('</main>', '<a href="news/index.html#main">К содержанию списка</a></main>')
    .replace('href="https://example.org/source/"', 'href="https://example.org/source/" target="_blank" rel="noopener noreferrer"')
    .replace('Источник на действующем сайте', 'Источник на действующем сайте (в новой вкладке)'));
  assert.doesNotThrow(() => checkFixture(data));
});

test('shared: HTML fixtures: общая краткая идентичность и внешняя пометка в соседнем span', () => {
  const data = fixture();
  for (const [path, html] of data.documents) data.documents.set(path, html
    .replace('Тестовое учреждение', 'Тестовый институт')
    .replace('Источник на действующем сайте</a>', 'Источник</a><span>на действующем сайте</span>'));
  assert.doesNotThrow(() => checkFixture(data));
});

const invalid = [
  ['нет документа', (s, d) => { d.documents.delete('index.html'); return s; }, /Documents: exactly five/],
  ['нет main', (s) => s.replace('<main id="main">', '<section id="main">').replace('</main>', '</section>'), /HTML: one main/],
  ['нет header', (s) => s.replace(/<header[\s\S]*?<\/header>/, ''), /HTML: header\/footer/],
  ['нет footer', (s) => s.replace(/<footer[\s\S]*?<\/footer>/, ''), /HTML: header\/footer/],
  ['нет doctype', (s) => s.replace('<!doctype html>', ''), /HTML: doctype/],
  ['неверный язык', (s) => s.replace('lang="ru"', 'lang="en"'), /HTML: lang/],
  ['неверная кодировка', (s) => s.replace('charset="utf-8"', 'charset="cp1251"'), /HTML: charset/],
  ['запрет zoom', (s) => s.replace('initial-scale=1', 'initial-scale=1, user-scalable=no'), /HTML: zoom/],
  ['неверный initial-scale', (s) => s.replace('initial-scale=1', 'initial-scale=1.5'), /HTML: viewport scale/],
  ['символ ошибки декодирования', (s) => s.replace('Синтетический', '\ufffdСинтетический'), /HTML: UTF-8/],
  ['пустой title', (s) => s.replace(/<title>.*?<\/title>/, '<title></title>'), /HTML: empty title/],
  ['два h1', (s) => s.replace('</main>', '<h1>Лишний заголовок</h1></main>'), /HTML: one h1/],
  ['h1 только в комментарии', (s) => s.replace(/(<h1>.*?<\/h1>)/, '<!--$1-->'), /HTML: one h1/],
  ['h1 только в template', (s) => s.replace(/(<h1>.*?<\/h1>)/, '<template>$1</template>'), /HTML: one h1/],
  ['чужая идентичность', (s) => s.replace('Тестовое учреждение', 'Другое учреждение'), /HTML: institution identity/],
  ['нет принадлежности', (s) => s.replace('Тестовая принадлежность', ''), /HTML: affiliation/],
  ['нет маркировки', (s) => s.replace('Демонстрационный прототип', ''), /HTML: prototype label/],
  ['разная общая идентичность', (s) => s.replace('Тестовое учреждение', 'Тестовый институт'), /HTML: inconsistent common identity/],
  ['повтор title', (s, d) => {
    const title = d.content.pages.map((p) => p.title).join(' / ');
    for (const [path, html] of d.documents) d.documents.set(path, html.replace(/<title>.*?<\/title>/, `<title>${title}</title>`));
    return d.documents.get('index.html');
  }, /HTML: duplicate titles/],
  ['повтор h1', (s, d) => {
    for (const [path, html] of d.documents) d.documents.set(path, html.replace(/<h1>.*?<\/h1>/, '<h1>Один заголовок</h1>'));
    return d.documents.get('index.html');
  }, /HTML: duplicate h1/],
  ['повтор ID', (s) => s.replace('<footer>', '<footer id="main">'), /HTML: duplicate ID/],
  ['неверная цель skip-link', (s) => s.replace('href="#main"', 'href="#nav-links"'), /HTML: skip target/],
  ['неверный aria-controls', (s) => s.replace('aria-controls="nav-links"', 'aria-controls="absent"'), /HTML: aria-controls/],
  ['скрытый список без JS', (s) => s.replace('id="nav-links"', 'id="nav-links" hidden'), /HTML: links visible/],
  ['заранее включённый enhancement', (s) => s.replace('class="site-navigation"', 'class="site-navigation" data-enhanced="true"'), /HTML: nav fallback/],
  ['кнопка видима без JS', (s) => s.replace('type="button" hidden', 'type="button"'), /HTML: toggle hidden/],
  ['фиктивная активная кнопка', (s) => s.replace('</main>', '<button>Поиск</button></main>'), /HTML: fake active button/],
  ['нет общей ссылки', (s) => s.replace(/<li><a href="about\/index.html"[\s\S]*?<\/li>/, ''), /Nav: four main/],
  ['ложный aria-current', (s) => s.replace('href="news/index.html"', 'href="news/index.html" aria-current="page"'), /Link: false aria-current/],
  ['нет текущего маркера', (s) => s.replace(' aria-current="page"', ''), /Nav: current page/],
  ['нет stylesheet', (s) => s.replace(/<link[^>]*>/, ''), /HTML: main stylesheet/],
  ['чужой JS', (s) => s.replace('src/scripts/main.js', 'src/scripts/absent.js'), /HTML: local script/],
  ['JS без module', (s) => s.replace('type="module"', 'type="text/javascript"'), /HTML: module type/],
  ['inline JS', (s) => s.replace('</script>', 'alert(1)</script>'), /HTML: no inline script/],
  ['внешний CSS', (s) => s.replace('href="src/styles/main.scss"', 'href="https://example.org/style.css"'), /URL: must be relative/],
  ['запрещённый обработчик', (s) => s.replace('<main ', '<main onclick="alert(1)" '), /HTML: inline handlers/],
  ['фиктивная форма', (s) => s.replace('</main>', '<form></form></main>'), /HTML: unsupported active/],
  ...['', '#', '/news/index.html', '//example.org/x', 'javascript:alert(1)', 'java&#x73;cript:alert(1)', 'data:text/html,test', '../index.html', 'index.html?q=1', 'missing/index.html', 'news/index.html#missing'].map((href) => [
    `неверная ссылка ${href}`, (s) => s.replace('</main>', `<a href="${href}">Проверка</a></main>`), /URL:|Link:/,
  ]),
  ['внешний адрес вне реестра', (s) => s.replace('https://example.org/source/', 'https://example.org/unknown/'), /Link: unrecorded/],
  ['непроверенный внешний источник', (s, d) => { d.content.sources[0].status = 'listed-only'; return s; }, /Link: unrecorded/],
  ['нет внешней пометки', (s) => s.replace('Источник на действующем сайте', 'Источник'), /Link: external notice/],
  ['новая вкладка без rel', (s) => s.replace('href="https://example.org/source/"', 'href="https://example.org/source/" target="_blank"'), /Link: safe rel/],
  ['новая вкладка без предупреждения', (s) => s.replace('href="https://example.org/source/"', 'href="https://example.org/source/" target="_blank" rel="noopener"'), /Link: new tab notice/],
];

for (const [name, mutate, expected] of invalid) {
  test(`shared: HTML fixtures: отклоняет ${name}`, () => {
    const data = fixture();
    const html = mutate(data.documents.get('index.html'), data);
    if (data.documents.has('index.html')) data.documents.set('index.html', html);
    assert.throws(() => checkFixture(data), expected);
  });
}

test('shared: HTML проекта: пять документов соответствуют общему контракту', () => {
  const content = JSON.parse(readFileSync(new URL('src/content/manifest.json', ROOT), 'utf8'));
  const registry = readFileSync(new URL('specs/001-create-site-prototype/sources.md', ROOT), 'utf8');
  const shortName = registry.split('\n').find((line) => line.startsWith('| IDENTITY-SHORT |'))?.split('|')[2].trim();
  nonempty(shortName, 'Registry: IDENTITY-SHORT');
  const missing = [...ROUTES.values()].filter((path) => !existsSync(new URL(path, ROOT)));
  assert.deepEqual(missing, [], `HTML пока отсутствует (T012): ${missing.join(', ')}`);
  const documents = new Map([...ROUTES.values()].map((path) => [path, readFileSync(new URL(path, ROOT), 'utf8')]));
  validatePages(documents, content, shortName, (path) => existsSync(new URL(path, ROOT)));
});
