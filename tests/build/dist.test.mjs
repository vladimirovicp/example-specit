import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { auditOutput } from '../../tools/site/audit.mjs';

const ROOT = new URL('../../', import.meta.url);
const PAGES = ['about/index.html', 'index.html', 'news/index.html', 'news/kyrgyzstan-courses/index.html', 'sveden/index.html'];

// Целевая проверка выходных файлов Vite, не DOM-парсер или секрет-сканер общего назначения.
export function validateDist(files, external = new Set()) {
  return auditOutput(files, { pages: PAGES, external, htmlSetLabel: 'dist: exactly five HTML' });
}

function fixture() {
  const files = new Map(PAGES.map((path) => {
    const up = '../'.repeat(path.split('/').length - 1);
    return [path, `<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="${up}assets/main.css"><script type="module" src="${up}assets/main.js"></script><main id="main"><a href="${up}index.html#main">Главная</a></main>`];
  }));
  files.set('assets/main.css', 'body { color: black; }');
  files.set('assets/main.js', 'export {};');
  return files;
}
test('build: fixture: five pages and relative deep URLs', () => validateDist(fixture()));
test('build: fixture: локальные WOFF2 и TTF доступны из CSS', () => {
  const files = fixture();
  files.set('assets/main.css', '@font-face{font-family:Example;src:url(./font.woff2) format("woff2"),url(./font.ttf) format("truetype")}');
  files.set('assets/font.woff2', Buffer.from('wOF2'));
  files.set('assets/font.ttf', Buffer.from([0, 1, 0, 0]));
  validateDist(files);
  files.delete('assets/font.ttf');
  assert.throws(() => validateDist(files), /missing target/);
});
for (const [name, mutate, error] of [
  ['нет HTML', (f) => f.delete('index.html'), /five HTML/],
  ['шестой HTML', (f) => f.set('extra.html', '<!doctype html>'), /five HTML/],
  ['нет CSS', (f) => f.delete('assets/main.css'), /missing target/],
  ['нет JS', (f) => f.delete('assets/main.js'), /missing target/],
  ['секретоподобный синтетический маркер', (f) => f.set('assets/main.js', 'sk-' + 'a'.repeat(24)), /secret-like/],
  ['внешний url в CSS', (f) => f.set('assets/main.css', 'body { background:url(https://example.org/a.png) }'), /relative local URL/],
  ['служебная история', (f) => f.set('docs/history.md', 'private'), /unexpected file/],
  ['исходный SCSS', (f) => f.set('assets/main.scss', 'body {}'), /unexpected file/],
  ['Node-тест', (f) => f.set('tests/unit.mjs', 'test()'), /unexpected file/],
  ['карта исходников', (f) => f.set('assets/main.js.map', '{}'), /unexpected file/],
  ['лишний asset', (f) => f.set('assets/unused.js', 'export {};'), /unreferenced/],
  ['битый якорь', (f) => f.set('index.html', f.get('index.html').replace('#main', '#absent')), /missing anchor/],
  ['корневой путь', (f) => f.set('index.html', f.get('index.html').replace('assets/main.css', '/assets/main.css')), /relative local URL/],
  ['внешний CSS', (f) => f.set('index.html', f.get('index.html').replace('assets/main.css', 'https://example.org/main.css')), /no external subresource/],
  ['неизвестный внешний URL', (f) => f.set('index.html', f.get('index.html').replace('index.html#main', 'https://example.org/')), /external URL in registry/],
  ['неверная глубина', (f) => f.set('news/kyrgyzstan-courses/index.html', f.get('news/kyrgyzstan-courses/index.html').replace('../../assets/main.css', '../assets/main.css')), /missing target/],
]) test(`build: fixture: rejects ${name}`, () => {
  const files = fixture(); mutate(files); assert.throws(() => validateDist(files), error);
});

test('build: реальный dist — только пять страниц и необходимые локальные ресурсы', () => {
  const root = new URL('dist/', ROOT);
  const files = new Map();
  function walk(dir, prefix = '') {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      assert.ok(!entry.isSymbolicLink(), 'dist: no symlinks');
      const path = prefix + entry.name;
      if (entry.isDirectory()) walk(new URL(entry.name + '/', dir), path + '/');
      else files.set(path, readFileSync(new URL(entry.name, dir), /\.(html|css|js|svg)$/.test(path) ? 'utf8' : undefined));
    }
  }
  walk(root); // Отсутствие dist — реальная ошибка, без skip/пустого прохода.
  const content = JSON.parse(readFileSync(new URL('src/content/manifest.json', ROOT), 'utf8'));
  const external = new Set([...content.sources.filter((s) => s.status === 'checked').map((s) => s.url),
    ...content.documents.filter((d) => d.availabilityStatus === 'available').map((d) => d.sourceUrl)]);
  validateDist(files, external);
  const css = [...files].filter(([path]) => path.endsWith('.css')).map(([, body]) => body).join('\n');
  const embedded = css.match(/\/\*!\s*@license\s*([\s\S]*?)\*\//)?.[1];
  const license = readFileSync(new URL('src/assets/fonts/golos-text/OFL.txt', ROOT), 'utf8');
  const normalize = (text) => text.replace(/\s+/g, ' ').trim();
  assert.equal(normalize(embedded ?? ''), normalize(license), 'dist: full font license preserved');
  const fontFiles = [...files].filter(([path]) => /\.(?:woff2|ttf)$/.test(path));
  assert.equal(fontFiles.length, 6, 'dist: three weights in two formats');
  for (const [path, bytes] of fontFiles) {
    const name = path.match(/^assets\/(GolosText-(?:Regular|SemiBold|Bold))-[\w-]+\.(woff2|ttf)$/);
    assert.ok(name, 'dist: known font');
    assert.deepEqual(bytes, readFileSync(new URL(`src/assets/fonts/golos-text/${name[1]}.${name[2]}`, ROOT)), 'dist: original font bytes');
  }
});
