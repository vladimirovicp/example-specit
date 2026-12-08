import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

const ROOT = new URL('../../', import.meta.url);
const read = (path) => readFileSync(new URL(path, ROOT), 'utf8');
const faces = read('src/styles/_fonts.scss');
const license = read('src/assets/fonts/golos-text/OFL.txt');
const normalize = (value) => value.replace(/\s+/g, ' ').trim();
const weights = new Map([['Regular', 400], ['SemiBold', 600], ['Bold', 700]]);

// Контракт подключения и целостности, не проверка фактической растеризации браузером.
function validateFaces(source) {
  const rules = [...source.matchAll(/@font-face\s*\{([^}]+)\}/g)];
  assert.equal(rules.length, 3, 'fonts: three static faces');
  for (const [index, [name, weight]] of [...weights].entries()) {
    const body = rules[index][1];
    assert.match(body, /font-family:\s*'Golos Text';/, 'fonts: family');
    assert.ok(body.includes(`font-weight: ${weight};`), 'fonts: weight');
    assert.match(body, /font-style:\s*normal;/, 'fonts: style');
    assert.match(body, /font-display:\s*swap;/, 'fonts: display');
    const sources = [...body.matchAll(/url\('([^']+)'\)\s*format\('([^']+)'\)/g)];
    assert.deepEqual(sources.map((m) => [m[1], m[2]]), [
      [`../assets/fonts/golos-text/GolosText-${name}.woff2`, 'woff2'],
      [`../assets/fonts/golos-text/GolosText-${name}.ttf`, 'truetype'],
    ], 'fonts: local WOFF2 then TTF');
    assert.ok(!/local\s*\(|https?:\/\/|data:|unicode-range/i.test(body), 'fonts: no substitution or subset');
  }
}

test('fonts: три локальных начертания с WOFF2/TTF и swap', () => validateFaces(faces));
for (const [name, mutate] of [
  ['нет начертания', (s) => s.replace(/@font-face\s*\{[^}]+\}/, '')],
  ['чужое семейство', (s) => s.replace("font-family: 'Golos Text'", "font-family: 'Other'")],
  ['неверный вес', (s) => s.replace('font-weight: 600;', 'font-weight: 500;')],
  ['блокирование текста', (s) => s.replace('font-display: swap;', 'font-display: block;')],
  ['CDN', (s) => s.replace('../assets/fonts/golos-text/', 'https://example.org/')],
  ['нет TTF', (s) => s.replace(/,\s*url\('[^']+\.ttf'\) format\('truetype'\)/, '')],
  ['системная подмена', (s) => s.replace('src: url(', "src: local('Golos Text'), url(")],
]) test(`fonts: контракт отклоняет ${name}`, () => assert.throws(() => validateFaces(mutate(faces))));

test('fonts: основное семейство и подключение до базовых стилей', () => {
  assert.match(read('src/styles/_tokens.scss'), /\$font-family:\s*'Golos Text',\s*sans-serif;/);
  assert.match(read('src/styles/main.scss'), /@use 'fonts';\s*@use 'base';/);
  assert.match(read('src/styles/_base.scss'), /font-family:\s*t\.\$font-family;/);
  assert.match(read('src/styles/_base.scss'), /:where\(button\)\s*\{\s*font:\s*inherit;/);
});

test('fonts: полный неизменённый текст SIL OFL сохраняется в CSS-комментарии', () => {
  const embedded = faces.match(/\/\*! @license\s*([\s\S]*?)\*\//)?.[1];
  assert.equal(normalize(embedded ?? ''), normalize(license));
});

for (const [file, hash] of [
  ['GolosText-Regular.woff2', '18439faeaaf3f5705a118ab09f7efac983a248164f413cc47c9a1a199769fd17'],
  ['GolosText-Regular.ttf', '8e4432515b22cba0d50ed8c4778d2ecd92f849679afc320e2750dd18f0522fbd'],
  ['GolosText-SemiBold.woff2', '275dd294c96126a542a77e84d8fd5b138e08c08792d8cf024d12d690d68020fe'],
  ['GolosText-SemiBold.ttf', '5f97e852a85def72cd4266cc88289cf0e61a141775973321b0a0821f29e13d51'],
  ['GolosText-Bold.woff2', '4b85fa1070c37cbb804e5588e5d761f7cacbaae3685dcd15b795afd4ac307348'],
  ['GolosText-Bold.ttf', '801bf2fa45eef3665bee25e602df0484ad6b7146c7652966c9281584867b1271'],
]) test(`fonts: оригинальный файл ${file}`, () => {
  const bytes = readFileSync(new URL(`src/assets/fonts/golos-text/${file}`, ROOT));
  assert.equal(bytes.subarray(0, 4).toString('hex'), file.endsWith('.woff2') ? '774f4632' : '00010000');
  assert.equal(createHash('sha256').update(bytes).digest('hex'), hash);
});
