import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, writeFileSync, mkdirSync, symlinkSync, readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { decodeSnapshot, projectContent, importBatch, parseImportArgs, writeImportResult } from '../../tools/migration/import.mjs';
import { readBoundedFile } from '../../tools/migration/files.mjs';
import { PROJECT_ROOT, ensureDirectory } from '../../tools/site/prepare.mjs';

const URL = 'https://www.microbe.ru/synthetic/';
const TEXT = '\u041f\u0440\u0438\u0432\u0435\u0442';
const CP1251 = Buffer.from([207, 240, 232, 226, 229, 242]);
const BODY = Buffer.from('<main id="content"><h1>Synthetic</h1><p>Local evidence only</p></main>');
const element = (tag, children = [], attrs = {}) => ({ type: 'element', tag, attrs: Object.entries(attrs).map(([name, value]) => ({ name, value })), children });
const text = (value) => ({ type: 'text', value });
const document = (root) => ({ title: 'Synthetic title', lang: 'ru', root, references: [], issues: [], activeBodyNodes: 0 });
const parsed = () => document(element('main', [element('h1', [text('Synthetic')]), element('p', [text('Local evidence only')])], { id: 'content' }));

function fixture(bytes = BODY) {
  const capture = { id: 'synthetic-cap', addressId: 'synthetic-address', batchId: 'synthetic-batch',
    requestedUrl: URL, finalUrl: URL, retrievedAt: '2026-12-24T11:00:00.000Z', httpStatus: 200,
    contentType: 'text/html', declaredCharset: 'utf-8', representation: 'http-decoded-bytes',
    localEvidencePath: '.migration/snapshots/synthetic-cap/body.bin', evidenceSize: bytes.length,
    evidenceSha256: createHash('sha256').update(bytes).digest('hex'), transportState: 'received', decodeState: 'pending',
    verificationScope: 'Synthetic only', readMethod: 'fixture', issueIds: [], discoveredAddressIds: [], linkExtractionState: 'pending' };
  const registry = { snapshot: { sourceOrigins: ['https://www.microbe.ru'] },
    batches: [{ id: 'synthetic-batch' }], addresses: [{ id: 'synthetic-address', originalUrl: URL }], captures: [capture] };
  const calls = [];
  const input = { registry, batchId: 'synthetic-batch', selections: { 'synthetic-cap': '#content' },
    readEvidence: (path, budget) => { calls.push({ path, budget }); return bytes; },
    parseHtml: async (html, selector) => { calls.push({ html, selector }); return parsed(); } };
  return { input, capture, calls };
}

test('import decode: cp1251 и UTF-8 побайтово соответствуют явно указанному представлению', () => {
  const cp = fixture(CP1251); cp.capture.declaredCharset = 'cp1251';
  assert.equal(decodeSnapshot(CP1251, cp.capture).html, TEXT);
  assert.equal(decodeSnapshot(Buffer.from(TEXT), fixture().capture).html, TEXT);
  cp.capture.representation = 'browser-decoded-utf8';
  const transformed = decodeSnapshot(Buffer.from(TEXT), cp.capture);
  assert.equal(transformed.html, TEXT); assert.equal(transformed.encoding, 'utf-8');
  assert.ok(transformed.notes.includes('not-original-source-bytes'));
});

for (const [label, bytes, change, reason] of [
  ['нет charset', BODY, (c) => { c.declaredCharset = null; }, /charset-required/],
  ['неизвестный charset', BODY, (c) => { c.declaredCharset = 'made-up'; }, /unsupported-charset/],
  ['невалидный UTF-8', CP1251, () => {}, /decode-failed/],
  ['замена UFFFD', Buffer.from('\uFFFD'), () => {}, /replacement-character/],
  ['контрольный символ', Buffer.from([0]), () => {}, /control-character/],
  ['потерянный байт cp1251', Buffer.from([152]), (c) => { c.declaredCharset = 'cp1251'; }, /control-character/],
  ['конфликт meta/header', Buffer.from('<meta charset="windows-1251"><p>test</p>'), () => {}, /charset-conflict/],
  ['UTF-8 BOM против cp1251', Buffer.from([239, 187, 191, 65]), (c) => { c.declaredCharset = 'cp1251'; }, /charset-conflict/],
  ['неизвестное представление', BODY, (c) => { c.representation = 'original'; }, /representation/],
]) test(`import decode: ${label} не исправляется догадкой`, () => {
  const f = fixture(bytes); change(f.capture);
  assert.throws(() => decodeSnapshot(bytes, f.capture), reason);
});

test('import decode: BOM определяет UTF-8, meta без подтверждённого charset не становится догадкой', () => {
  const c = fixture().capture; c.declaredCharset = null;
  assert.equal(decodeSnapshot(Buffer.from([239, 187, 191, 65]), c).html, 'A');
  assert.throws(() => decodeSnapshot(Buffer.concat([Buffer.from('<meta charset=cp1251>'), CP1251]), c), /charset-required/);
  c.declaredCharset = 'cp1251';
  assert.equal(decodeSnapshot(CP1251, c).encoding, 'windows-1251');
  c.representation = 'redacted'; c.declaredCharset = 'utf-8';
  assert.ok(decodeSnapshot(BODY, c).notes.includes('redacted-manual-review'));
});

test('import projection: семантика, таблицы/ссылки/якоря и экранирование сохраняются, без повышения готовности', () => {
  const tree = document(element('div', [
    element('h2', [text('A < B & "C"')], { id: 'heading' }),
    element('table', [element('caption', [text('Table')]), element('tbody', [element('tr', [
      element('th', [text('Name')], { id: 'name', scope: 'col' }), element('td', [text(TEXT)], { headers: 'name', colspan: '2' }),
    ])])]),
    element('a', [text('Source')], { href: '../other/?v=2#part', title: '"quoted"' }),
  ]));
  const result = projectContent(tree, URL);
  assert.match(result.html, /A &lt; B &amp; &quot;C&quot;/);
  assert.match(result.html, /<td headers="name" colspan="2">/);
  assert.match(result.html, /https:\/\/www\.microbe\.ru\/other\/\?v=2#part/);
  assert.equal(result.uses[0].originalHref, '../other/?v=2#part');
  assert.equal(result.uses[0].state, 'observed');
  assert.ok(result.html.includes(TEXT));
  assert.equal(result.reviewRequired, true);
});

for (const [label, node, code] of [
  ['script', element('script', [text('globalThis.untrusted = true')]), 'active-element-omitted'],
  ['обработчик', element('p', [text('kept')], { onclick: 'private active code' }), 'active-attribute-omitted'],
  ['javascript URL', element('a', [text('kept')], { href: 'javascript:privateCode()' }), 'unsafe-url'],
  ['credentials', element('a', [text('kept')], { href: 'https://name:password@other.invalid/' }), 'unsafe-url'],
  ['srcdoc', element('iframe', [text('fallback')], { srcdoc: '<script>privateCode()</script>' }), 'unsupported-element'],
  ['image', element('img', [], { src: '/image.png', alt: 'meaningful alt' }), 'image-review-required'],
  ['неизвестный embed', element('object', [text('fallback')], { data: '/synthetic.bin' }), 'unsupported-element'],
  ['style/hidden', element('p', [text('kept')], { style: 'display:none', hidden: '' }), 'presentation-review-required'],
  ['неизвестный tag', element('custom-element', [text('kept')]), 'unsupported-element'],
  ['неверный span', element('td', [text('kept')], { colspan: '0' }), 'invalid-table-attribute'],
]) test(`import projection: ${label} → issue, не активный HTML`, () => {
  const result = projectContent(document(element('div', [node])), URL);
  assert.ok(result.issues.some((issue) => issue.code === code));
  assert.ok(!/onclick|<script|<iframe|<img|<object|javascript:|privateCode|password|display:none/.test(result.html));
  if (node.children?.[0]?.value === 'kept') assert.ok(result.html.includes('kept'));
});

test('import projection: повтор ID, неизвестный anchor/header и parser issue остаются открытыми', () => {
  const tree = document(element('div', [element('p', [text('One')], { id: 'same' }), element('p', [text('Two')], { id: 'same' }),
    element('a', [text('Missing')], { href: '#missing' }), element('td', [text('Value')], { headers: 'absent' })]));
  tree.issues = [{ code: 'unresolved-entity', state: 'open' }];
  const result = projectContent(tree, URL);
  for (const code of ['duplicate-id', 'unresolved-local-fragment', 'unresolved-table-header', 'unresolved-entity']) {
    assert.ok(result.issues.some((issue) => issue.code === code));
  }
});

test('import projection: пустой фрагмент, CSS/скрытый текст и секретная ссылка не становятся готовым содержанием', () => {
  assert.ok(projectContent(document(element('div')), URL).issues.some((i) => i.code === 'empty-selected-content'));
  const tree = document(element('p', [text('Hidden but significant')], { hidden: '', style: 'display:none' }));
  assert.ok(projectContent(tree, URL).html.includes('Hidden but significant'));
  const secret = projectContent(document(element('a', [text('Kept')], { href: '/file?token=synthetic-secret-marker' })), URL);
  assert.ok(!JSON.stringify(secret).includes('synthetic-secret-marker'));
  const duplicate = element('p', [text('text')]); duplicate.attrs = [{ name: 'id', value: 'a' }, { name: 'ID', value: 'b' }];
  assert.throws(() => projectContent(document(duplicate), URL), /duplicate/);
});

test('import projection: repeated legacy table attributes are counted, not a reason to lose the whole material', async () => {
  const tree = document(element('table', Array.from({ length: 1500 }, (_, index) =>
    element('tr', [element('td', [text(`Cell ${index}`)], { width: '100', style: 'color:black' })]))));
  const projected = projectContent(tree, URL);
  assert.ok(projected.html.includes('Cell 1499'));
  assert.equal(projected.issues.find(i => i.code === 'unsupported-attribute').occurrences, 1500);
  const presentation = projected.issues.find(i => i.code === 'presentation-review-required');
  assert.equal(presentation.occurrences, 1500); assert.equal(presentation.state, 'open');
  assert.ok(presentation.sampleNodes.length <= 16); assert.equal(presentation.nodesTruncated, true);
  assert.ok(projected.issues.length < 10);
  const f = fixture(); f.input.parseHtml = async () => tree;
  const result = await importBatch(f.input);
  assert.equal(result.candidates.length, 1); assert.equal(result.summary.openIssueOccurrences, 3000);
  assert.equal(result.summary.openIssues, 2);
  assert.ok(result.candidates[0].reviewRequired);
});

test('import projection: explicit legacy layout root normalization preserves text, IDs and inner data tables', () => {
  const tree = document(element('td', [element('h1',[text('Heading')]),element('table',[element('tbody',[element('tr',[element('td',[text('Cell')],{colspan:'2'})])])])], {class:'main',id:'source-anchor'}));
  const before=JSON.stringify(tree);
  const normalized=projectContent(tree,URL,{normalizeLayoutRoot:true});
  assert.match(normalized.html,/^<div id="source-anchor">/);assert.match(normalized.html,/<td colspan="2">Cell<\/td>/);
  assert.ok(normalized.normalizations.includes('legacy-layout-td-to-div'));
  assert.match(projectContent(tree,URL).html,/^<td id="source-anchor">/);
  assert.equal(JSON.stringify(tree),before);assert.equal(normalized.reviewRequired,true);
});

test('import projection: normalization is not applied to an arbitrary data cell or an unknown option', () => {
  const tree=document(element('td',[text('Data')],{class:'data'}));
  assert.throws(()=>projectContent(tree,URL,{normalizeLayoutRoot:true}),/layout/);
  assert.throws(()=>projectContent(tree,URL,{normalizeLayoutRoot:'yes'}),/layout/);
  assert.throws(()=>projectContent(tree,URL,{unreviewedOption:true}),/option/);
});

test('import batch: пустой/неоднозначный выбранный корень остаётся проблемой, не кандидатом', async () => {
  const f = fixture(); f.input.parseHtml = async () => ({ root: null, issues: [{ code: 'content-selection-not-unique' }] });
  const result = await importBatch(f.input);
  assert.equal(result.candidates.length, 0);
  assert.equal(result.issues[0].code, 'content-selection-not-unique');
});

test('import batch: даты/представления/хэши сохраняются, вход не меняется и reviewed не возникает', async () => {
  const { input, calls } = fixture(); const original = JSON.stringify(input.registry);
  const result = await importBatch(input);
  assert.equal(result.candidates.length, 1);
  assert.equal(result.candidates[0].source.retrievedAt, '2026-12-24T11:00:00.000Z');
  assert.equal(result.candidates[0].contentState, 'draft');
  assert.equal(result.candidates[0].reviewedAt, null);
  assert.equal(result.candidates[0].contentExtent, null);
  assert.equal(result.candidates[0].source.representation, 'http-decoded-bytes');
  assert.equal(JSON.stringify(input.registry), original);
  assert.equal(calls[0].path, '.migration/snapshots/synthetic-cap/body.bin');
  assert.ok(calls[0].budget > 0);
  assert.equal(result.summary.networkRequests, 0);
});

for (const [label, change, code] of [
  ['пропал файл', (f) => { f.input.readEvidence = () => { throw Error('private disk diagnostic'); }; }, 'evidence-unavailable'],
  ['не тот размер', (f) => { f.capture.evidenceSize++; }, 'evidence-size-mismatch'],
  ['не тот хэш', (f) => { f.capture.evidenceSha256 = '0'.repeat(64); }, 'evidence-hash-mismatch'],
  ['нет выделения', (f) => { f.input.selections = {}; }, 'content-selection-required'],
  ['не HTML', (f) => { f.capture.contentType = 'application/pdf'; }, 'unsupported-content-type'],
  ['частичный HTTP', (f) => { f.capture.httpStatus = 206; }, 'unsuccessful-capture'],
  ['failed transport', (f) => { f.capture.transportState = 'failed'; }, 'unsuccessful-capture'],
  ['неоднозначный адрес', (f) => { f.capture.requestedUrl += 'changed/'; }, 'source-address-mismatch'],
  ['внешняя область', (f) => { f.capture.finalUrl = 'https://other.invalid/'; }, 'source-origin-not-approved'],
  ['недопустимый путь', (f) => { f.capture.localEvidencePath = '.migration/../private'; }, 'unsafe-evidence-path'],
  ['путь Temp вместо разрешённого снимка', (f) => { f.capture.localEvidencePath = 'C:/Temp/body.bin'; }, 'unsafe-evidence-path'],
  ['невозможная дата', (f) => { f.capture.retrievedAt = '2026-02-30'; }, 'invalid-retrieved-at'],
  ['ошибка парсера', (f) => { f.input.parseHtml = async () => { throw Error('private parser diagnostic'); }; }, 'inert-parser-failed'],
]) test(`import batch: ${label} → issue без автозагрузки/готового кандидата`, async () => {
  const f = fixture(); change(f);
  const result = await importBatch(f.input);
  assert.equal(result.candidates.length, 0);
  assert.ok(result.issues.some((issue) => issue.code === code));
  assert.ok(!JSON.stringify(result.summary).includes('private'));
});

test('import batch: историческая порция без Capture не вызывает parser/readEvidence', async () => {
  const f = fixture(); f.input.registry.captures = []; f.input.selections = {};
  f.input.parseHtml = async () => assert.fail('must not launch browser');
  f.input.readEvidence = () => assert.fail('must not guess files');
  const result = await importBatch(f.input);
  assert.equal(result.summary.candidates, 0);
  assert.ok(result.issues.some((issue) => issue.code === 'batch-evidence-not-imported'));
});

test('import batch: неизвестная порция/selection и повтор Capture отклоняются до чтения', async () => {
  for (const change of [
    (f) => { f.input.batchId = 'absent'; },
    (f) => { f.input.selections.absent = 'main'; },
    (f) => { f.input.registry.captures.push(f.capture); },
  ]) {
    const f = fixture(); change(f);
    await assert.rejects(() => importBatch(f.input), /import:/);
    assert.equal(f.calls.length, 0);
  }
});

test('import CLI: точные аргументы, без сети/автопоиска batch/неизвестных параметров', () => {
  assert.deepEqual(parseImportArgs(['--batch=synthetic-batch']), { batchId: 'synthetic-batch', selectionsPath: null });
  assert.deepEqual(parseImportArgs(['--batch', 'synthetic-batch', '--selections', '.migration/import-selections/synthetic.json']),
    { batchId: 'synthetic-batch', selectionsPath: '.migration/import-selections/synthetic.json' });
  for (const args of [[], ['--batch'], ['--batch=x', '--batch=y'], ['--fetch'], ['--batch=x', '--selections', '../private'], ['--batch=CON']]) {
    assert.throws(() => parseImportArgs(args), /import:/);
  }
});

function directory() { return mkdtempSync(join(ensureDirectory(PROJECT_ROOT, '.generated/test-fixtures'), 'import-')); }
test('import files: ограниченное чтение, отказ на большом/необычном файле/junction/выходе пути', () => {
  const root = directory(); writeFileSync(join(root, 'body.bin'), BODY, { flag: 'wx' });
  assert.deepEqual(readBoundedFile(root, 'body.bin', BODY.length), BODY);
  assert.throws(() => readBoundedFile(root, 'body.bin', 3), /limit/);
  assert.throws(() => readBoundedFile(root, '../body.bin', 100), /path/);
  mkdirSync(join(root, 'folder'));
  assert.throws(() => readBoundedFile(root, 'folder', 100), /file/);
  symlinkSync(join(root, 'folder'), join(root, 'linked'), 'junction');
  assert.throws(() => readBoundedFile(root, 'linked/body.bin', 100), /symbolic link/);
});

test('import files: каждый результат отдельный; исходники/соседние файлы/реестр не заменяются', async () => {
  const root = directory(); const f = fixture(); const result = await importBatch(f.input);
  writeFileSync(join(root, 'keep.txt'), 'own fixture marker', { flag: 'wx' });
  const a = writeImportResult(root, result); const b = writeImportResult(root, result);
  assert.notEqual(a, b);
  assert.equal(readFileSync(join(root, 'keep.txt'), 'utf8'), 'own fixture marker');
  assert.ok(existsSync(join(a, 'candidates/000001.json')));
  assert.ok(!existsSync(join(root, 'src')) && !existsSync(join(root, 'dist')));
  const stored = JSON.parse(readFileSync(join(a, 'candidates/000001.json'), 'utf8'));
  assert.equal(stored.reviewedAt, null);
});
