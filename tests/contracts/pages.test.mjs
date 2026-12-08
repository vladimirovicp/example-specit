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
  const allowedExternal = new Set([
    ...content.sources.filter((s) => s.status === 'checked').map((s) => new URL(s.url).href),
    ...(content.documents ?? []).filter((d) => d.availabilityStatus === 'available' && content.sources.some((s) => s.id === d.sourceId && s.status === 'checked')).map((d) => new URL(d.sourceUrl).href),
  ]);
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

// T013: отдельные US1-проверки содержания главной; shared-контракт выше не меняется.
// Это узкая договорённость для ручного HTML T014, не универсальный HTML-парсер:
// home-institute-name (h1/h2/p), home-intro (p), home-sections/home-news (section),
// карточки (article с NewsItem.id). Проверяем плоские блоки, без вложенных section/article.
// Наличие текста/атрибутов не доказывает CSS-видимость, достоверность или доступность.
function homeMain(original) {
  const html = original.replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(script|style|template)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, '');
  return one([...html.matchAll(/<main\b[^>]*>([\s\S]*?)<\/main\s*>/gi)], 'US1: main')[1];
}

function homeBlock(html, id, tags) {
  const block = one([...html.matchAll(new RegExp(`<(${tags})\\b([^>]*)>([\\s\\S]*?)<\\/\\1\\s*>`, 'gi'))]
    .filter((m) => attr(`<${m[1]}${m[2]}>`, 'id') === id), `US1: block ${id}`);
  const tag = `<${block[1]}${block[2]}>`;
  assert.ok(!hasAttr(tag, 'hidden') && !hasAttr(tag, 'inert') && attr(tag, 'aria-hidden') !== 'true', `US1: hidden block ${id}`);
  nonempty(text(block[3]), `US1: empty block ${id}`);
  return block[3];
}

function homeAnchors(html) {
  return [...html.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a\s*>/gi)];
}

function homeExternalNotice(anchor, container) {
  const after = container.slice(anchor.index + anchor[0].length)
    .match(/^\s*<span\b[^>]*>([\s\S]*?)<\/span\s*>/i)?.[1] ?? '';
  assert.match(text(`${anchor[2]} ${after}`), /на действующем сайте/i, 'US1: external notice at link');
}

export function validateHomeIntroduction(original, content, introText) {
  const main = homeMain(original);
  assert.equal(text(homeBlock(main, 'home-institute-name', 'h1|h2|p')), content.instituteProfile.name, 'US1: full institute name');
  assert.equal(text(homeBlock(main, 'home-intro', 'p')), introText, 'US1: saved HOME-INTRO text');
  if (content.instituteProfile.excerpted) {
    assert.match(text(main), /Сокращённое представление; по материалам действующего сайта/, 'US1: introduction excerpt notice');
  }
  // Происхождение HOME-INTRO не меняется при добавлении подробного профиля US3.
  const use = one(content.materialUses.filter((u) => u.pageId === 'home' && u.contentId === 'home-intro'), 'US1: introduction MaterialUse');
  const source = content.sources.find((s) => s.id === use.sourceId);
  assert.equal(source?.status, 'checked', 'US1: introduction source checked');
  const link = one(homeAnchors(main).filter((a) => attr(`<a${a[1]}>`, 'href') === source.url), 'US1: introduction source link');
  homeExternalNotice(link, main);
}

export function validateHomeSections(original, content) {
  const overview = homeBlock(homeMain(original), 'home-sections', 'section');
  nonempty(text(one([...overview.matchAll(/<h2\b[^>]*>([\s\S]*?)<\/h2\s*>/gi)], 'US1: overview heading')[1]), 'US1: overview heading text');
  const links = homeAnchors(overview);
  assert.equal(links.length, 3, 'US1: three overview links');
  for (const id of ['news', 'about', 'education']) {
    const page = content.pages.find((p) => p.id === id);
    const link = one(links.filter((a) => localUrl(attr(`<a${a[1]}>`, 'href'), 'index.html').path === page.path), `US1: overview destination ${id}`);
    assert.equal(text(link[2]), page.title, `US1: overview label ${id}`);
    assert.equal(localUrl(attr(`<a${link[1]}>`, 'href'), 'index.html').hash, '', 'US1: direct overview link');
  }
}

export function validateHomeNews(original, content) {
  const news = homeBlock(homeMain(original), 'home-news', 'section');
  nonempty(text(one([...news.matchAll(/<h2\b[^>]*>([\s\S]*?)<\/h2\s*>/gi)], 'US1: news heading')[1]), 'US1: news heading text');
  assert.match(text(news), /выборк|не полный архив/i, 'US1: limited news selection notice');
  const cards = [...news.matchAll(/<article\b([^>]*)>([\s\S]*?)<\/article\s*>/gi)];
  assert.ok(cards.length >= 3, 'US1: at least three news cards');
  // Эталон уже проверяет сортировку. HTML должен сохранять выбранный набор и его порядок.
  assert.deepEqual(cards.map((m) => attr(`<article${m[1]}>`, 'id')), content.newsItems.map((n) => n.id), 'US1: selected news IDs/order');
  for (const [index, item] of content.newsItems.entries()) {
    const card = homeBlock(news, item.id, 'article');
    const heading = one([...card.matchAll(/<h3\b[^>]*>([\s\S]*?)<\/h3\s*>/gi)], `US1: news heading ${item.id}`)[1];
    const link = one(homeAnchors(heading), `US1: news title link ${item.id}`);
    const tag = `<a${link[1]}>`;
    const label = text(link[2]);
    // Внешняя пометка допустима в ссылке либо в непосредственно следующем span.
    const title = item.internalPageId ? label : label.replace(/\s*[—–-]?\s*на действующем сайте$/i, '').trim();
    assert.equal(title, item.title, `US1: news title ${item.id}`);
    const time = one([...cards[index][2].matchAll(/<time\b([^>]*)>([\s\S]*?)<\/time\s*>/gi)], `US1: news time ${item.id}`);
    assert.equal(attr(`<time${time[1]}>`, 'datetime'), item.publishedAt, `US1: news datetime ${item.id}`);
    const [year, month, day] = item.publishedAt.split('-');
    assert.equal(text(time[2]), `${day}.${month}.${year}`, `US1: visible news date ${item.id}`);
    const href = attr(tag, 'href');
    if (item.internalPageId) {
      const target = localUrl(href, 'index.html');
      assert.equal(target.path, content.pages.find((p) => p.id === item.internalPageId).path, 'US1: internal news target');
      assert.equal(target.hash, '', 'US1: internal news direct link');
      assert.ok(!/на действующем сайте/i.test(text(heading)), 'US1: internal news must not be labelled external');
    } else {
      assert.equal(href, item.sourceUrl, `US1: external news target ${item.id}`);
      homeExternalNotice(link, heading);
    }
  }
}

function savedHomeData() {
  const content = JSON.parse(readFileSync(new URL('src/content/manifest.json', ROOT), 'utf8'));
  const registry = readFileSync(new URL('specs/001-create-site-prototype/sources.md', ROOT), 'utf8');
  const introSection = registry.split('### Выбранный вводный фрагмент для главной')[1]?.split('### ')[0];
  const introText = introSection?.match(/^> (.+)$/m)?.[1];
  nonempty(introText, 'Registry: saved HOME-INTRO');
  return { content, introText };
}

const escapeHtml = (value) => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');

function homeFixture(data = savedHomeData()) {
  // Только HTML-строка в памяти, не наполнение index.html и не публикация текстов.
  const { content, introText } = data;
  const html = `<main id="main"><h1>Главная</h1>
<section><h2 id="home-institute-name">${escapeHtml(content.instituteProfile.name)}</h2>
<p id="home-intro">${escapeHtml(introText)}</p>
<p>Сокращённое представление; по материалам действующего сайта.</p>
<a href="${content.sources.find((s) => s.id === content.materialUses.find((u) => u.pageId === 'home' && u.contentId === 'home-intro').sourceId).url}">Источник на действующем сайте</a></section>
<section id="home-sections"><h2>Разделы</h2>${content.pages.filter((p) => ['news', 'about', 'education'].includes(p.id))
    .map((p) => `<a href="./${p.path}">${escapeHtml(p.title)}</a>`).join('')}</section>
<section id="home-news"><h2>Новости</h2><p>Демонстрационная выборка, не полный архив.</p>${content.newsItems.map((n) => {
    const href = n.internalPageId ? `./${content.pages.find((p) => p.id === n.internalPageId).path}` : n.sourceUrl;
    const [year, month, day] = n.publishedAt.split('-');
    return `<article id="${n.id}"><time datetime="${n.publishedAt}">${day}.${month}.${year}</time>
<h3><a href="${href}">${escapeHtml(n.title)}</a>${n.internalPageId ? '' : '<span>на действующем сайте</span>'}</h3></article>`;
  }).join('')}</section></main>`;
  return { html, content, introText };
}

function checkHomeFixture(data) {
  validateHomeIntroduction(data.html, data.content, data.introText);
  validateHomeSections(data.html, data.content);
  validateHomeNews(data.html, data.content);
}

test('US1: HTML fixtures: полная главная по сохранённому manifest и HOME-INTRO', () => {
  assert.doesNotThrow(() => checkHomeFixture(homeFixture()));
});

test('US1: HTML fixtures: относительные пути без ./ и внешняя пометка внутри ссылки', () => {
  const data = homeFixture();
  data.html = data.html.replaceAll('href="./', 'href="')
    .replaceAll('</a><span>на действующем сайте</span>', ' — на действующем сайте</a>');
  assert.doesNotThrow(() => checkHomeFixture(data));
});

test('US1: HTML fixtures: метаданные читаются из эталона, HTML entities и статическая дата', () => {
  const data = savedHomeData();
  data.content.newsItems[0].title = 'Синтетический заголовок & проверка';
  for (const item of data.content.newsItems) item.publishedAt = '2024-02-29';
  assert.doesNotThrow(() => checkHomeFixture(homeFixture(data)));
});

const invalidHome = [
  ['нет полного названия', (s) => s.replace(/<h2 id="home-institute-name">[\s\S]*?<\/h2>/, ''), /US1: block home-institute-name/],
  ['чужое название', (s) => s.replace(/(<h2 id="home-institute-name">)[\s\S]*?<\/h2>/, '$1Другое учреждение</h2>'), /US1: full institute name/],
  ['нет вводного блока', (s) => s.replace(/<p id="home-intro">[\s\S]*?<\/p>/, ''), /US1: block home-intro/],
  ['пустой вводный блок', (s) => s.replace(/(<p id="home-intro">)[\s\S]*?<\/p>/, '$1 </p>'), /US1: empty block home-intro/],
  ['вместо вводного текста заглушка', (s) => s.replace(/(<p id="home-intro">)[\s\S]*?<\/p>/, '$1Содержание пока неполное</p>'), /US1: saved HOME-INTRO/],
  ['вводный блок только в комментарии', (s) => s.replace(/(<p id="home-intro">[\s\S]*?<\/p>)/, '<!--$1-->'), /US1: block home-intro/],
  ['вводный блок только в template', (s) => s.replace(/(<p id="home-intro">[\s\S]*?<\/p>)/, '<template>$1</template>'), /US1: block home-intro/],
  ['скрытый вводный блок', (s) => s.replace('id="home-intro"', 'id="home-intro" hidden'), /US1: hidden block/],
  ['нет пометки сокращения', (s) => s.replace('Сокращённое представление; по материалам действующего сайта.', ''), /US1: introduction excerpt notice/],
  ['нет ссылки вводного источника', (s) => s.replace(/<a href="https:\/\/www\.microbe\.ru\/">[\s\S]*?<\/a>/, ''), /US1: introduction source link/],
  ['нет обзора разделов', (s) => s.replace(/<section id="home-sections">[\s\S]*?<\/section>/, ''), /US1: block home-sections/],
  ['обзор только вне main', (s) => s.replace(/(<section id="home-sections">[\s\S]*?<\/section>)/, '').replace('</main>', '</main><nav><a href="./news/index.html">Новости</a><a href="./about/index.html">Об институте</a><a href="./sveden/index.html">Сведения об образовательной организации</a></nav>'), /US1: block home-sections/],
  ['нет одного из трёх разделов', (s) => s.replace(/<a href="\.\/about\/index.html">[\s\S]*?<\/a>/, ''), /US1: three overview links/],
  ['в обзоре дублируется направление', (s) => s.replace('href="./about/index.html"', 'href="./news/index.html"'), /US1: overview destination/],
  ['неверное название раздела', (s) => s.replace('>Об институте</a>', '>Другое</a>'), /US1: overview label/],
  ['корневой путь обзора', (s) => s.replace('href="./about/index.html"', 'href="/about/index.html"'), /URL: must be relative/],
  ['нет блока новостей', (s) => s.replace(/<section id="home-news">[\s\S]*?<\/section>/, ''), /US1: block home-news/],
  ['нет пометки выборки', (s) => s.replace('Демонстрационная выборка, не полный архив.', ''), /US1: limited news selection notice/],
  ['меньше трёх новостей', (s) => s.replace(/<article\b[\s\S]*?<\/article>/, ''), /US1: at least three news cards/],
  ['неизвестная новость', (s) => s.replace('id="news-tajikistan"', 'id="unknown-news"'), /US1: selected news IDs\/order/],
  ['повтор карточки вместо другой новости', (s) => s.replace('id="news-tajikistan"', 'id="news-kyrgyzstan"'), /US1: selected news IDs\/order/],
  ['нарушен порядок равных дат', (s) => s.replace(/(<article id="news-kyrgyzstan">[\s\S]*?<\/article>)(<article id="news-tajikistan">[\s\S]*?<\/article>)/, '$2$1'), /US1: selected news IDs\/order/],
  ['заголовок новости изменён', (s, d) => s.replace(escapeHtml(d.content.newsItems[0].title), 'Другой заголовок'), /US1: news title/],
  ['заголовок одной новости под другой карточкой', (s, d) => s.replace(escapeHtml(d.content.newsItems[1].title), escapeHtml(d.content.newsItems[0].title)), /US1: news title/],
  ['нет даты', (s) => s.replace(/<time[\s\S]*?<\/time>/, ''), /US1: news time/],
  ['неверный datetime', (s) => s.replace('datetime="2026-11-11"', 'datetime="2026-11-12"'), /US1: news datetime/],
  ['неверная видимая дата', (s) => s.replace('>11.11.2026</time>', '>12.11.2026</time>'), /US1: visible news date/],
  ['внутренняя новость ведёт в список', (s) => s.replace('./news/kyrgyzstan-courses/index.html', './news/index.html'), /US1: internal news target/],
  ['внутренняя новость ведёт на оригинал', (s, d) => s.replace('./news/kyrgyzstan-courses/index.html', d.content.newsItems[0].sourceUrl), /URL: must be relative/],
  ['внешняя новость ведёт внутрь', (s, d) => s.replace(d.content.newsItems[1].sourceUrl, './news/index.html'), /US1: external news target/],
  ['внешняя новость ведёт на чужой оригинал', (s, d) => s.replace(d.content.newsItems[1].sourceUrl, d.content.newsItems[2].sourceUrl), /US1: external news target/],
  ['нет внешней пометки возле ссылки', (s) => s.replaceAll('<span>на действующем сайте</span>', ''), /US1: external notice at link/],
  ['новости спрятаны в template', (s) => s.replace(/(<section id="home-news">[\s\S]*?<\/section>)/, '<template>$1</template>'), /US1: block home-news/],
];

for (const [name, mutate, expected] of invalidHome) {
  test(`US1: HTML fixtures: отклоняет ${name}`, () => {
    const data = homeFixture();
    data.html = mutate(data.html, data);
    assert.throws(() => checkHomeFixture(data), expected);
  });
}

for (const [name, validate] of [
  ['представление института', validateHomeIntroduction],
  ['обзор трёх разделов', validateHomeSections],
  ['три новости и переходы по manifest', validateHomeNews],
]) {
  test(`US1: HTML проекта: главная — ${name}`, () => {
    const { content, introText } = savedHomeData();
    const html = readFileSync(new URL('index.html', ROOT), 'utf8');
    validate(html, content, introText);
  });
}

// T017: отдельный контракт US2. Существующие shared/US1-проверки не ослабляются.
// Узкие плоские блоки ручного HTML: .news-list (ul/ol), article с NewsItem.id,
// article-heading (h1) и article-fragment (p, уже запланирован в MaterialUse).
// Ни DOM-парсер, ни доказательство CSS-видимости/достоверности/доступности.
function newsShown(tag, label) {
  assert.ok(!hasAttr(tag, 'hidden') && !hasAttr(tag, 'inert') && attr(tag, 'aria-hidden') !== 'true', `US2: hidden ${label}`);
}

function newsMain(original) {
  const html = original.replace(/<!--[^]*?-->/g, '')
    .replace(/<(script|style|template)\b[^>]*>[^]*?<\/\1\s*>/gi, '');
  const main = one([...html.matchAll(/<main\b([^>]*)>([^]*?)<\/main\s*>/gi)], 'US2: main');
  newsShown(`<main${main[1]}>`, 'main');
  return main[2];
}

function newsBlock(html, id, tags) {
  const match = one([...html.matchAll(new RegExp(`<(${tags})\\b([^>]*)>([\\s\\S]*?)<\\/\\1\\s*>`, 'gi'))]
    .filter((m) => attr(`<${m[1]}${m[2]}>`, 'id') === id), `US2: block ${id}`);
  newsShown(`<${match[1]}${match[2]}>`, id);
  nonempty(text(match[3]), `US2: empty ${id}`);
  return match;
}

function newsExternal(anchor, container) {
  const tag = `<a${anchor[1]}>`;
  newsShown(tag, 'external link');
  const after = container.slice(anchor.index + anchor[0].length)
    .match(/^\s*<span\b([^>]*)>([^]*?)<\/span\s*>/i);
  if (after) newsShown(`<span${after[1]}>`, 'external notice');
  const label = text(`${anchor[2]} ${after?.[2] ?? ''}`);
  assert.match(label, /на действующем сайте/i, 'US2: external notice at link');
  if (attr(tag, 'target') === '_blank') {
    assert.ok((attr(tag, 'rel') ?? '').split(/\s+/).includes('noopener'), 'US2: safe external rel');
    assert.match(label, /новой вкладке/i, 'US2: new tab notice');
  }
}

function newsDate(html, item) {
  const time = one([...html.matchAll(/<time\b([^>]*)>([^]*?)<\/time\s*>/gi)], `US2: news time ${item.id}`);
  newsShown(`<time${time[1]}>`, 'time');
  assert.equal(attr(`<time${time[1]}>`, 'datetime'), item.publishedAt, 'US2: news datetime');
  const [year, month, day] = item.publishedAt.split('-');
  assert.equal(text(time[2]), `${day}.${month}.${year}`, 'US2: visible news date');
}

export function validateNewsList(original, content) {
  const main = newsMain(original);
  const list = one([...main.matchAll(/<(ul|ol)\b([^>]*)>([^]*?)<\/\1\s*>/gi)]
    .filter((m) => hasClass(`<${m[1]}${m[2]}>`, 'news-list')), 'US2: news-list');
  newsShown(`<${list[1]}${list[2]}>`, 'news-list');
  const cards = [...list[3].matchAll(/<article\b([^>]*)>([^]*?)<\/article\s*>/gi)];
  assert.ok(cards.length >= 3, 'US2: at least three news cards');
  assert.deepEqual(cards.map((m) => attr(`<article${m[1]}>`, 'id')), content.newsItems.map((n) => n.id), 'US2: selected news IDs/order');
  assert.match(text(main), /выборк|не полный архив/i, 'US2: limited news selection notice');
  for (const item of content.newsItems) {
    const card = newsBlock(list[3], item.id, 'article')[3];
    const heading = one([...card.matchAll(/<(h2|h3)\b([^>]*)>([^]*?)<\/\1\s*>/gi)], 'US2: news heading');
    newsShown(`<${heading[1]}${heading[2]}>`, 'news heading');
    const link = one(homeAnchors(heading[3]), 'US2: news title link');
    const tag = `<a${link[1]}>`;
    newsShown(tag, 'news title link');
    const label = text(link[2]);
    const title = item.internalPageId ? label : label.replace(/\s*[—–-]?\s*на действующем сайте$/i, '').trim();
    assert.equal(title, item.title, 'US2: news title');
    newsDate(card, item);
    const href = attr(tag, 'href');
    if (item.internalPageId) {
      assert.deepEqual(localUrl(href, ROUTES.get('news')), {
        path: content.pages.find((p) => p.id === item.internalPageId).path, hash: '',
      }, 'US2: internal news target');
      assert.ok(!/на действующем сайте/i.test(text(heading[3])), 'US2: internal news labelled external');
    } else {
      assert.equal(href, item.sourceUrl, 'US2: external news target');
      newsExternal(link, heading[3]);
    }
  }
}

export function validateNewsArticle(original, content, articleText) {
  const main = newsMain(original);
  const item = one(content.newsItems.filter((n) => n.internalPageId), 'US2: one internal item');
  assert.equal(text(newsBlock(main, 'article-heading', 'h1')[3]), item.title, 'US2: article title');
  newsDate(main, item);
  const fragment = newsBlock(main, 'article-fragment', 'p');
  nonempty(articleText, 'US2: saved article text');
  assert.equal(text(fragment[3]), articleText, 'US2: saved article text');
  if (item.excerpted) {
    const notice = one([...main.matchAll(/<p\b([^>]*)>([^]*?)<\/p\s*>/gi)]
      .filter((m) => /Фрагмент публикации/i.test(text(m[2]))), 'US2: excerpt notice');
    newsShown(`<p${notice[1]}>`, 'excerpt notice');
    assert.ok(notice.index < fragment.index, 'US2: excerpt notice before text');
  }
  const source = content.sources.find((s) => s.id === item.articleSourceId);
  assert.equal(source?.status, 'checked', 'US2: article source checked');
  assert.equal(source.url, item.sourceUrl, 'US2: article source correspondence');
  const link = one(homeAnchors(main).filter((a) => attr(`<a${a[1]}>`, 'href') === item.sourceUrl), 'US2: exact article source link');
  assert.ok(link.index > fragment.index, 'US2: article source after text');
  newsExternal(link, main);
}

export function validateNewsArticleNavigation(original, content) {
  const main = newsMain(original);
  const item = one(content.newsItems.filter((n) => n.internalPageId), 'US2: one internal item');
  const path = content.pages.find((p) => p.id === item.internalPageId).path;
  const back = one(homeAnchors(main).filter((a) => text(a[2]) === 'Вернуться к списку новостей'), 'US2: explicit return link');
  newsShown(`<a${back[1]}>`, 'return link');
  assert.deepEqual(localUrl(attr(`<a${back[1]}>`, 'href'), path), { path: ROUTES.get('news'), hash: '' }, 'US2: return target');
  const crumbs = one([...main.matchAll(/<nav\b([^>]*)>([^]*?)<\/nav\s*>/gi)]
    .filter((m) => attr(`<nav${m[1]}>`, 'aria-label') === 'Хлебные крошки'), 'US2: breadcrumbs');
  newsShown(`<nav${crumbs[1]}>`, 'breadcrumbs');
  for (const id of ['home', 'news']) {
    const link = one(homeAnchors(crumbs[2]).filter((a) => localUrl(attr(`<a${a[1]}>`, 'href'), path).path === ROUTES.get(id)), `US2: breadcrumb ${id}`);
    newsShown(`<a${link[1]}>`, 'breadcrumb link');
    assert.equal(attr(`<a${link[1]}>`, 'aria-current'), undefined, 'US2: article breadcrumbs must not mark parent current');
  }
}

function savedNewsData() {
  const { content } = savedHomeData();
  const registry = readFileSync(new URL('specs/001-create-site-prototype/sources.md', ROOT), 'utf8');
  const section = registry.split('### Выбранный фрагмент внутренней новости')[1]?.split('### ')[0];
  const articleText = section?.match(/^> (.+)$/m)?.[1];
  nonempty(articleText, 'Registry: saved NEWS-KYRGYZSTAN-FRAGMENT');
  return { content, articleText };
}

function newsFixture(data = savedNewsData()) {
  const { content, articleText } = data;
  const date = (n) => `<time datetime="${n.publishedAt}">${n.publishedAt.split('-').reverse().join('.')}</time>`;
  const list = `<main><h1>Новости</h1><p>Демонстрационная выборка, не полный архив.</p><ul class="news-list">${content.newsItems.map((n) => {
    const href = n.internalPageId ? './kyrgyzstan-courses/index.html' : n.sourceUrl;
    return `<li><article id="${n.id}">${date(n)}<h2><a href="${href}">${escapeHtml(n.title)}</a>${n.internalPageId ? '' : '<span>на действующем сайте</span>'}</h2></article></li>`;
  }).join('')}</ul></main>`;
  const item = content.newsItems.find((n) => n.internalPageId);
  const article = `<main><nav aria-label="Хлебные крошки"><a href="../../index.html">Главная</a><a href="../index.html">Новости</a></nav>
<h1 id="article-heading">${escapeHtml(item.title)}</h1>${date(item)}
<p>Фрагмент публикации</p><p id="article-fragment">${escapeHtml(articleText)}</p>
<p><a href="${item.sourceUrl}">Первоисточник на действующем сайте</a></p>
<a href="../index.html">Вернуться к списку новостей</a></main>`;
  return { list, article, content, articleText };
}

function checkNewsFixture(data) {
  validateNewsList(data.list, data.content);
  validateNewsArticle(data.article, data.content, data.articleText);
  validateNewsArticleNavigation(data.article, data.content);
}

test('US2: HTML fixtures: список и статья по сохранённому эталону, без публикации HTML', () => {
  assert.doesNotThrow(() => checkNewsFixture(newsFixture()));
});

test('US2: HTML fixtures: относительные ссылки без ./, entities и пометка внутри внешней ссылки', () => {
  const saved = savedNewsData();
  saved.content.newsItems[0].title = 'Синтетический заголовок & проверка';
  saved.articleText = 'Синтетический фрагмент & проверка (не сведения об институте).';
  const data = newsFixture(saved);
  data.list = data.list.replaceAll('href="./', 'href="')
    .replaceAll('</a><span>на действующем сайте</span>', ' — на действующем сайте</a>');
  assert.doesNotThrow(() => checkNewsFixture(data));
});

test('US2: HTML fixtures: несокращённый текст не требует пометки фрагмента', () => {
  const data = newsFixture();
  data.content.newsItems[0].excerpted = false;
  data.article = data.article.replace('<p>Фрагмент публикации</p>', '');
  assert.doesNotThrow(() => checkNewsFixture(data));
});

const invalidNews = [
  ['нет списка', 'list', (s) => s.replace(/<ul[^]*?<\/ul>/, ''), /US2: news-list/],
  ['меньше трёх карточек', 'list', (s) => s.replace(/<li>[^]*?<\/li>/, ''), /US2: at least three/],
  ['переставлены равные даты', 'list', (s) => s.replace(/(<li><article id="news-kyrgyzstan">[^]*?<\/li>)(<li><article id="news-tajikistan">[^]*?<\/li>)/, '$2$1'), /US2: selected news IDs\/order/],
  ['повтор карточки', 'list', (s) => s.replace('id="news-tajikistan"', 'id="news-kyrgyzstan"'), /US2: selected news IDs\/order/],
  ['чужой заголовок списка', 'list', (s, d) => s.replace(escapeHtml(d.content.newsItems[1].title), 'Чужой заголовок'), /US2: news title/],
  ['неверная дата списка', 'list', (s) => s.replace('datetime="2026-11-11"', 'datetime="2026-11-12"'), /US2: news datetime/],
  ['неверная видимая дата списка', 'list', (s) => s.replace('>11.11.2026</time>', '>12.11.2026</time>'), /US2: visible news date/],
  ['нет даты списка', 'list', (s) => s.replace(/<time[^]*?<\/time>/, ''), /US2: news time/],
  ['другая новость стала внутренней', 'list', (s, d) => s.replace(d.content.newsItems[1].sourceUrl, './kyrgyzstan-courses/index.html'), /US2: external news target/],
  ['внешняя новость ведёт к чужому оригиналу', 'list', (s, d) => s.replace(d.content.newsItems[1].sourceUrl, d.content.newsItems[2].sourceUrl), /US2: external news target/],
  ['внутренняя новость ведёт на оригинал', 'list', (s, d) => s.replace('./kyrgyzstan-courses/index.html', d.content.newsItems[0].sourceUrl), /URL: must be relative/],
  ['неверная глубина внутреннего пути', 'list', (s) => s.replace('./kyrgyzstan-courses/index.html', './news/kyrgyzstan-courses/index.html'), /US2: internal news target/],
  ['якорь вместо прямого внутреннего перехода', 'list', (s) => s.replace('./kyrgyzstan-courses/index.html', './kyrgyzstan-courses/index.html#main'), /US2: internal news target/],
  ['нет внешней пометки', 'list', (s) => s.replaceAll('<span>на действующем сайте</span>', ''), /US2: external notice/],
  ['нет пометки ограниченной выборки', 'list', (s) => s.replace('Демонстрационная выборка, не полный архив.', ''), /US2: limited news selection/],
  ['список только в template', 'list', (s) => s.replace(/(<ul[^]*?<\/ul>)/, '<template>$1</template>'), /US2: news-list/],
  ['скрытая карточка', 'list', (s) => s.replace('id="news-kyrgyzstan"', 'id="news-kyrgyzstan" hidden'), /US2: hidden/],
  ['скрытая внешняя пометка', 'list', (s) => s.replace('<span>', '<span hidden>'), /US2: hidden external notice/],
  ['чужой заголовок статьи', 'article', (s, d) => s.replace(escapeHtml(d.content.newsItems[0].title), escapeHtml(d.content.newsItems[1].title)), /US2: article title/],
  ['неверная дата статьи', 'article', (s) => s.replace('datetime="2026-11-11"', 'datetime="2026-11-12"'), /US2: news datetime/],
  ['неверная видимая дата статьи', 'article', (s) => s.replace('>11.11.2026</time>', '>12.11.2026</time>'), /US2: visible news date/],
  ['нет даты статьи', 'article', (s) => s.replace(/<time[^]*?<\/time>/, ''), /US2: news time/],
  ['нет текста статьи', 'article', (s) => s.replace(/<p id="article-fragment">[^]*?<\/p>/, ''), /US2: block article-fragment/],
  ['вместо фрагмента заглушка', 'article', (s) => s.replace(/(<p id="article-fragment">)[^]*?<\/p>/, '$1Содержание пока неполное</p>'), /US2: saved article text/],
  ['фрагмент только в комментарии', 'article', (s) => s.replace(/(<p id="article-fragment">[^]*?<\/p>)/, '<!--$1-->'), /US2: block article-fragment/],
  ['скрытый фрагмент', 'article', (s) => s.replace('id="article-fragment"', 'id="article-fragment" hidden'), /US2: hidden/],
  ['нет пометки фрагмента', 'article', (s) => s.replace('<p>Фрагмент публикации</p>', ''), /US2: excerpt notice/],
  ['скрытая пометка фрагмента', 'article', (s) => s.replace('<p>Фрагмент публикации', '<p hidden>Фрагмент публикации'), /US2: hidden excerpt notice/],
  ['пометка фрагмента после текста', 'article', (s) => s.replace('<p>Фрагмент публикации</p>', '').replace('</main>', '<p>Фрагмент публикации</p></main>'), /US2: excerpt notice before/],
  ['нет первоисточника', 'article', (s) => s.replace(/<a href="https:[^]*?<\/a>/, ''), /US2: exact article source link/],
  ['источник от другой новости', 'article', (s, d) => s.replace(d.content.newsItems[0].sourceUrl, d.content.newsItems[1].sourceUrl), /US2: exact article source link/],
  ['нет внешней пометки источника', 'article', (s) => s.replace('Первоисточник на действующем сайте', 'Первоисточник'), /US2: external notice/],
  ['небезопасная новая вкладка источника', 'article', (s) => s.replace('>Первоисточник', ' target="_blank">Первоисточник'), /US2: safe external rel/],
  ['нет возврата', 'article', (s) => s.replace(/<a href="\.\.\/index.html">Вернуться[^]*?<\/a>/, ''), /US2: explicit return link/],
  ['возврат на главную вместо списка', 'article', (s) => s.replace('href="../index.html">Вернуться', 'href="../../index.html">Вернуться'), /US2: return target/],
  ['корневой путь возврата', 'article', (s) => s.replace('href="../index.html">Вернуться', 'href="/news/index.html">Вернуться'), /URL: must be relative/],
  ['нет крошек', 'article', (s) => s.replace(/<nav[^]*?<\/nav>/, ''), /US2: breadcrumbs/],
  ['ложная текущая страница в крошках', 'article', (s) => s.replace('href="../index.html">Новости', 'href="../index.html" aria-current="page">Новости'), /US2: article breadcrumbs/],
];

for (const [name, field, mutate, expected] of invalidNews) {
  test(`US2: HTML fixtures: отклоняет ${name}`, () => {
    const data = newsFixture();
    data[field] = mutate(data[field], data);
    assert.throws(() => checkNewsFixture(data), expected);
  });
}

for (const [name, path, validate] of [
  ['список — карточки, даты и переходы', ROUTES.get('news'), validateNewsList],
  ['статья — заголовок, дата, сохранённый текст и первоисточник', ROUTES.get('news-kyrgyzstan'), validateNewsArticle],
  ['статья — крошки и возврат к списку', ROUTES.get('news-kyrgyzstan'), validateNewsArticleNavigation],
]) {
  test(`US2: HTML проекта: ${name}`, () => {
    const { content, articleText } = savedNewsData();
    validate(readFileSync(new URL(path, ROOT), 'utf8'), content, articleText);
  });
}

function savedThematicText(label) {
  const registry = readFileSync(new URL('specs/001-create-site-prototype/sources.md', ROOT), 'utf8');
  const value = registry.split('\n').find((line) => line.startsWith(`| ${label} |`))?.split('|')[2].trim();
  nonempty(value, `Registry: ${label}`);
  return value;
}

export function validateAbout(original, content, expected) {
  const main = newsMain(original);
  for (const [id, title, sourceId] of [
    ['institute-name', content.instituteProfile.name, content.pages.find((p) => p.id === 'home').sourceIds[0]],
    ['institute-purpose', expected.purpose, content.instituteProfile.purposeSourceId],
    ['institute-history', expected.history, content.instituteProfile.historySourceId],
  ]) {
    const section = newsBlock(main, `about-${id}`, 'section')[3];
    assert.equal(text(newsBlock(section, id, 'p')[3]), title, `US3: text ${id}`);
    if (content.instituteProfile.excerpted && id !== 'institute-name') assert.match(text(section), /Сокращённ/i, 'US3: excerpt notice');
    const source = content.sources.find((s) => s.id === sourceId);
    assert.equal(source?.status, 'checked', 'US3: source checked');
    const link = one(homeAnchors(section).filter((a) => attr(`<a${a[1]}>`, 'href') === source.url), 'US3: source link');
    newsExternal(link, section);
  }
}

export function validateEducation(original, content) {
  const main = newsMain(original);
  assert.match(text(main), /неполн|ограниченн/i, 'US4: demonstration scope');
  assert.match(text(main), /не подтверждает нормативное соответствие/i, 'US4: no compliance claim');
  assert.ok(content.educationBlocks?.length >= 3, 'US4: prepared blocks');
  for (const block of content.educationBlocks) {
    const section = newsBlock(main, block.id, 'section')[3];
    assert.ok(text(section).includes(block.title), 'US4: block heading');
    for (const id of block.documentIds ?? []) {
      const doc = content.documents.find((d) => d.id === id);
      assert.equal(doc.availabilityStatus, 'available', 'US4: available document');
      const link = one(homeAnchors(section).filter((a) => attr(`<a${a[1]}>`, 'id') === id), 'US4: document link');
      assert.equal(text(link[2]), doc.title, 'US4: document title');
      assert.equal(attr(`<a${link[1]}>`, 'href'), doc.sourceUrl, 'US4: exact document URL');
      assert.match(text(section), /PDF/, 'US4: format visible');
      newsExternal(link, section);
    }
  }
}

function aboutFixture() {
  const content = { instituteProfile: { name: 'Тестовое учреждение', purposeSourceId: 's', historySourceId: 's', excerpted: true },
    pages: [{ id: 'home', sourceIds: ['s'] }], sources: [{ id: 's', url: 'https://example.org/about/', status: 'checked' }] };
  const expected = { purpose: 'Тестовое назначение.', history: 'Тестовая история.' };
  const html = '<main>' + [['institute-name', content.instituteProfile.name], ['institute-purpose', expected.purpose], ['institute-history', expected.history]].map(([id, value]) =>
    `<section id="about-${id}"><h2>Сведения</h2><p id="${id}">${value}</p><p>Сокращённое изложение.</p><a href="https://example.org/about/">Источник на действующем сайте</a></section>`).join('') + '</main>';
  return { html, content, expected };
}
test('US3: HTML fixtures: три группы и точные источники', () => { const d = aboutFixture(); validateAbout(d.html, d.content, d.expected); });
for (const id of ['institute-name', 'institute-purpose', 'institute-history']) test(`US3: HTML fixtures: обнаруживает отсутствие ${id}`, () => {
  const d = aboutFixture(); d.html = d.html.replace(new RegExp(`<section id="about-${id}">[^]*?<\/section>`), '');
  assert.throws(() => validateAbout(d.html, d.content, d.expected), /block/);
});
test('US3: HTML fixtures: подмена источника обнаруживается', () => {
  const d = aboutFixture(); d.html = d.html.replaceAll('https://example.org/about/', 'https://example.org/wrong/');
  assert.throws(() => validateAbout(d.html, d.content, d.expected), /source link/);
});
test('US3: HTML fixtures: непомеченное сокращение обнаруживается', () => {
  const d = aboutFixture(); d.html = d.html.replaceAll('Сокращённое изложение.', '');
  assert.throws(() => validateAbout(d.html, d.content, d.expected), /excerpt notice/);
});

function educationFixture() {
  const content = { educationBlocks: ['education-basics', 'education-programs', 'education-documents'].map((id) => ({ id, title: id, documentIds: id === 'education-documents' ? ['DOC-001'] : [] })),
    documents: [{ id: 'DOC-001', title: 'Тестовый документ', sourceUrl: 'https://example.org/document.pdf', availabilityStatus: 'available' }] };
  const html = '<main><p>Неполная демонстрация, не подтверждает нормативное соответствие.</p>' + content.educationBlocks.map((b) => `<section id="${b.id}"><h2>${b.title}</h2><p>Тестовое описание.</p>${b.documentIds.length ? '<a id="DOC-001" href="https://example.org/document.pdf">Тестовый документ</a><span>PDF, на действующем сайте</span>' : ''}</section>`).join('') + '</main>';
  return { html, content };
}
test('US4: HTML fixtures: три блока и внешний PDF', () => { const d = educationFixture(); validateEducation(d.html, d.content); });
for (const [name, mutate, error] of [
  ['нет блока', (s) => s.replace(/<section id="education-basics">[^]*?<\/section>/, ''), /block/],
  ['нет формата', (s) => s.replace('PDF, ', ''), /format visible/],
  ['другой PDF', (s) => s.replace('https://example.org/document.pdf', 'https://example.org/other.pdf'), /exact document URL/],
  ['нет внешней пометки', (s) => s.replace('на действующем сайте', ''), /external notice/],
  ['нет ограничения полноты', (s) => s.replace('Неполная демонстрация, ', ''), /demonstration scope/],
  ['нет нормативной оговорки', (s) => s.replace('не подтверждает нормативное соответствие', ''), /no compliance claim/],
]) test(`US4: HTML fixtures: обнаруживает ${name}`, () => {
  const d = educationFixture(); assert.throws(() => validateEducation(mutate(d.html), d.content), error);
});

test('US3: HTML проекта: представление института по сохранённым фрагментам', () => {
  const { content } = savedHomeData();
  validateAbout(readFileSync(new URL('about/index.html', ROOT), 'utf8'), content,
    { purpose: savedThematicText('ABOUT-PURPOSE'), history: savedThematicText('ABOUT-HISTORY') });
});
test('US4: HTML проекта: образовательные блоки и документ', () => {
  const { content } = savedHomeData();
  validateEducation(readFileSync(new URL('sveden/index.html', ROOT), 'utf8'), content);
});

for (const [id, label] of [['education-basics-text', 'EDUCATION-BASICS'], ['education-programs-text', 'EDUCATION-PROGRAMS']]) {
  test(`US4: HTML проекта: текст ${id} соответствует сохранённой выборке`, () => {
    const main = newsMain(readFileSync(new URL('sveden/index.html', ROOT), 'utf8'));
    assert.equal(text(newsBlock(main, id, 'p')[3]), savedThematicText(label), 'US4: saved educational text');
  });
}
