import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { validateRegistry, parseCheckArgs } from '../../tools/site/check.mjs';
import { createInitialRegistry, readBatchPaths } from '../../tools/site/seed-registry.mjs';

const SPEC = 'specs/002-expand-site-content/spec.md';
const EVIDENCE = 'docs/content-migration/batch-01-report.md';
const BODY = Buffer.from('synthetic local evidence');

function fixture() {
  return {
    schemaVersion: 1,
    snapshot: { id: 'initial', mode: 'preview', cutoffAt: null, cutoffApprovalRef: null,
      sourceOrigins: ['https://www.microbe.ru'], discoveryState: 'open', specVersionRef: SPEC,
      reviewedAt: '2026-12-24', claim: 'incomplete' },
    sections: ['institute','kns','kspp','consortium'].map((id,order)=>({ id, title:'Synthetic '+id, kind:'direction', order, structureState:'observed',
      parentId: null, landingMaterialId: id==='institute'?'home':null, sourceAddressIds: ['root'], childrenOrder: [], issueIds: [] })),
    materials: [{ id: 'home', sectionId: 'institute', primaryAddressId: 'root', sourceAddressIds: ['root'],
      captureIds: [], assetIds: [], issueIds: [], targetPath: 'index.html', bodyPath: null, contentState: 'metadata-only', contentExtent: 'excerpt',
      kind: 'home', title: 'Synthetic home', publishedAt: null, sourceOrder: null, revisionLabel: null,
      processingNotes: '', reviewedAt: null, reviewEvidenceRefs: [] }],
    addresses: [{ id: 'root', originalUrl: 'https://www.microbe.ru/', relation: 'primary', materialId: 'home', assetId: null,
      discoveredOnCaptureIds: [], classificationState: 'reviewed', inclusion: 'included', decisionRef: null,
      aliasEvidence: null, fragmentMap: {}, issueIds: [],
      observations: [{ kind: 'read', sourceUrl: 'https://www.microbe.ru/', retrievedAt: '2026-12-02', evidenceRef: EVIDENCE }] }],
    captures: [], assets: [], archives: [], archivePages: [], archiveEntries: [], uses: [], batches: [],
    issues: [{ id: 'open-content', objectKind: 'material', objectId: 'home', reason: 'Полный текст ещё не перенесён',
      state: 'open', decisionOwnerRole: 'пользователь', decisionRef: null, scopeImpact: 'Полный перенос не завершён',
      evidenceRefs: [EVIDENCE], resolvedAt: null }],
    discovery: { seedAddressIds: ['root'], visitedCaptureIds: [], frontierAddressIds: ['root'],
      classifiedAddressIds: ['root'], closedArchiveIds: [], boundaryEvidenceRefs: [], pendingIssueIds: ['open-content'] },
  };
}

function withCapture() {
  const data = fixture();
  data.captures.push({ id: 'cap', addressId: 'root', batchId: 'batch', requestedUrl: 'https://www.microbe.ru/',
    finalUrl: 'https://www.microbe.ru/', retrievedAt: '2026-12-24T16:50:40.213Z', httpStatus: 200,
    contentType: 'text/html', declaredCharset: 'cp1251', representation: 'http-decoded-bytes',
    localEvidencePath: '.migration/snapshots/cap/body.bin', evidenceSize: BODY.length,
    evidenceSha256: createHash('sha256').update(BODY).digest('hex'), readMethod: 'fixture',
    verificationScope: 'Синтетический пример, не исходный сайт', transportState: 'received', decodeState: 'decoded',
    discoveredAddressIds: [], linkExtractionState: 'reviewed', issueIds: [] });
  data.batches.push({ id: 'batch', seedAddressIds: ['root'] });
  data.materials[0].captureIds = ['cap'];
  data.discovery.visitedCaptureIds = ['cap'];
  data.discovery.frontierAddressIds = [];
  return data;
}

const readEvidence = (path) => path.startsWith('.migration/') ? BODY : Buffer.from('synthetic review evidence');
const check = (data, options = {}) => validateRegistry(data, { mode: 'preview', readEvidence, ...options });

test('registry: корректный неполный реестр принимается без мутации/повышения готовности', () => {
  const data = fixture();
  const before = JSON.stringify(data);
  const result = check(data);
  assert.equal(result.claim, 'incomplete');
  assert.equal(result.stage, 'foundation');
  assert.equal(result.counts.addresses, 1);
  assert.equal(result.counts.materials, 1);
  assert.equal(result.openIssues, 1);
  assert.equal(result.frontier, 1);
  assert.equal(JSON.stringify(data), before);
});

test('registry: снимок сверяется только с доступными локальными байтами', () => {
  const result = check(withCapture());
  assert.equal(result.verifiedCaptures, 1);
  assert.deepEqual(result.missingEvidenceIds, []);
});

for (const [label, change, error] of [
  ['нет контейнера', () => null, /registry/],
  ['неизвестная версия', (d) => { d.schemaVersion = 2; }, /schemaVersion/],
  ['нет коллекции', (d) => { delete d.captures; }, /captures/],
  ['не массив', (d) => { d.addresses = {}; }, /addresses/],
  ['пустые адреса', (d) => { d.addresses = []; }, /addresses|reference/],
  ['повтор ID', (d) => { d.materials.push({ ...d.materials[0] }); }, /duplicate/],
  ['пустой ID', (d) => { d.addresses[0].id = ''; }, /id/],
  ['неизвестная ссылка', (d) => { d.materials[0].sectionId = 'absent'; }, /reference/],
  ['повтор пути без учёта регистра', (d) => { d.materials.push({ ...d.materials[0], id: 'copy', targetPath: 'INDEX.HTML' }); }, /targetPath/],
  ['неверное состояние среза', (d) => { d.snapshot.discoveryState = 'done'; }, /discoveryState/],
  ['ложная полнота', (d) => { d.snapshot.claim = 'complete'; }, /claim/],
  ['ложная полнота с исключениями', (d) => { d.snapshot.claim = 'complete-with-approved-exclusions'; }, /claim/],
  ['неизвестный режим', (d) => { d.snapshot.mode = 'production'; }, /mode/],
  ['пустые origins', (d) => { d.snapshot.sourceOrigins = []; }, /sourceOrigins/],
  ['несогласованный origin', (d) => { d.snapshot.sourceOrigins.push('https://example.invalid'); }, /sourceOrigins/],
  ['невозможная дата', (d) => { d.snapshot.reviewedAt = '2026-02-30'; }, /reviewedAt/],
  ['время без зоны', (d) => { d.snapshot.reviewedAt = '2026-12-24T10:00:00'; }, /reviewedAt/],
  ['неверный час', (d) => { d.snapshot.reviewedAt = '2026-12-24T24:00:00Z'; }, /reviewedAt/],
  ['нет основания cutoff', (d) => { d.snapshot.cutoffAt = '2026-12-24'; }, /cutoffApprovalRef/],
  ['release без среза', (d) => { d.snapshot.mode = 'release'; }, /cutoff/],
  ['закрытие по одному флагу', (d) => { d.snapshot.discoveryState = 'closed'; }, /closed|frontier/],
  ['скрытая очередь', (d) => { d.discovery.frontierAddressIds = []; }, /frontier/],
  ['пустые seeds', (d) => { d.discovery.seedAddressIds = []; }, /seed/],
  ['фиктивная классификация', (d) => { d.discovery.classifiedAddressIds = []; }, /classified/],
  ['скрытая проблема', (d) => { d.discovery.pendingIssueIds = []; }, /pendingIssue/],
  ['несуществующий visited capture', (d) => { d.discovery.visitedCaptureIds = ['unknown']; }, /reference/],
  ['скрытый внутренний адрес как внешний', (d) => { d.addresses[0].inclusion = 'external-reference'; d.discovery.frontierAddressIds = []; }, /inclusion/],
  ['primary вне источников материала', (d) => { d.materials[0].sourceAddressIds = []; }, /primaryAddressId/],
  ['закрытый неизвестный архив', (d) => { d.discovery.closedArchiveIds = ['unknown']; }, /reference/],
  ['неверное состояние проблемы', (d) => { d.issues[0].state = 'ignored'; }, /Issue.state/],
  ['проблема несуществующего объекта', (d) => { d.issues[0].objectId = 'unknown'; }, /Issue.object/],
  ['решение без основания', (d) => { d.issues[0].state = 'resolved'; }, /decisionRef/],
  ['исключение без согласия', (d) => { d.issues[0].state = 'excluded-approved'; }, /decisionRef/],
  ['невозможная дата источника', (d) => { d.addresses[0].observations[0].retrievedAt = '2026-02-29'; }, /retrievedAt/],
  ['адрес с учётными данными', (d) => { d.addresses[0].originalUrl = 'https://user:example@www.microbe.ru/'; }, /originalUrl/],
  ['не веб-адрес', (d) => { d.addresses[0].originalUrl = 'file:///example'; }, /originalUrl/],
  ['повтор исходного URL', (d) => { d.addresses.push({ ...d.addresses[0], id: 'copy' }); }, /originalUrl/],
  ['ненастоящая ссылка на свидетельство', (d) => { d.issues[0].evidenceRefs = ['https://example.invalid/']; }, /evidence/],
  ['выход пути за проект', (d) => { d.issues[0].evidenceRefs = ['docs/../private.md']; }, /evidence/],
  ['поддельный счётчик', (d) => { d.coverage = 100; }, /unknown/],
]) test(`registry: отклоняется ${label}`, () => {
  const data = fixture();
  const changed = change(data);
  assert.throws(() => check(changed === null ? null : data), error);
});

for (const [field, value] of [
  ['retrievedAt', '2026-02-30'], ['httpStatus', 99], ['declaredCharset', ''],
  ['representation', 'original'], ['evidenceSize', -1], ['evidenceSha256', 'not-a-hash'],
  ['transportState', 'done'], ['decodeState', 'done'], ['linkExtractionState', 'done'],
  ['localEvidencePath', 'dist/body.bin'], ['localEvidencePath', '.migration/../body.bin'],
]) test(`registry: неверное Capture.${field} отклоняется`, () => {
  const data = withCapture(); data.captures[0][field] = value;
  assert.throws(() => check(data), /Capture|evidence/);
});

test('registry: несовпадающий размер/хэш свидетельства не выдаётся за успех', () => {
  assert.throws(() => check(withCapture(), { readEvidence: (path) => path.startsWith('.migration/') ? Buffer.from('changed') : BODY }), /evidence/);
  assert.throws(() => check(withCapture(), { readEvidence: (path) => path.startsWith('.migration/') ? Buffer.from('X'.repeat(BODY.length)) : BODY }), /hash mismatch/);
});

test('registry: потерянный снимок требует открытой проблемы, без автозагрузки', () => {
  const data = withCapture();
  const missing = (path) => { if (path.startsWith('.migration/')) throw new Error('not available'); return BODY; };
  assert.throws(() => check(data, { readEvidence: missing }), /missing evidence/);
  data.issues.push({ ...data.issues[0], id: 'lost', objectKind: 'capture', objectId: 'cap' });
  data.captures[0].issueIds = ['lost'];
  data.discovery.pendingIssueIds.push('lost');
  data.discovery.frontierAddressIds = ['root'];
  const result = check(data, { readEvidence: missing });
  assert.deepEqual(result.missingEvidenceIds, ['cap']);
  assert.equal(result.verifiedCaptures, 0);
});

test('registry: граф извлечённых ссылок проверяется в обоих направлениях', () => {
  const data = withCapture();
  data.captures[0].discoveredAddressIds = ['root'];
  assert.throws(() => check(data), /discovered/);
  data.addresses[0].discoveredOnCaptureIds = ['cap'];
  check(data);
});

test('registry: базовая проверка никогда не разрешает полный release до T038', () => {
  assert.throws(() => validateRegistry(fixture()), /release/);
  assert.throws(() => validateRegistry(fixture(), { mode: 'release' }), /release/);
  assert.equal(parseCheckArgs([]), 'release');
  assert.equal(parseCheckArgs(['--mode=preview']), 'preview');
  for (const args of [['--force'], ['--mode=other'], ['--mode=preview', '--mode=preview']]) {
    assert.throws(() => parseCheckArgs(args), /arguments/);
  }
  const declaredRelease = fixture();
  declaredRelease.snapshot.mode = 'release';
  declaredRelease.snapshot.cutoffAt = '2026-12-24';
  declaredRelease.snapshot.cutoffApprovalRef = EVIDENCE;
  assert.throws(() => check(declaredRelease), /release/);
});

test('registry: календарные даты и ISO timestamp с зоной принимаются без изменения', () => {
  for (const value of ['2024-02-29', '2026-12-24T10:00:00Z', '2026-12-24T10:00:00.123+03:00']) {
    const data = fixture(); data.snapshot.reviewedAt = value;
    check(data);
    assert.equal(data.snapshot.reviewedAt, value);
  }
});

test('registry: исходные варианты URL не нормализуются и не объединяются', () => {
  const data = fixture();
  for (const [index, path] of ['/main/', '/sveden/sveden/paid_edu', '/sveden/grants', '/sveden/grants/', '/sveden/grants/?view=print', '/sveden/grants/#part'].entries()) {
    data.addresses.push({ ...data.addresses[0], id: `variant-${index}`, originalUrl: 'https://www.microbe.ru' + path,
      materialId: null, relation: 'unresolved', classificationState: 'observed', observations: [{
        kind: 'link', sourceUrl: 'https://www.microbe.ru/', retrievedAt: '2026-12-24', evidenceRef: EVIDENCE }] });
    data.discovery.seedAddressIds.push(`variant-${index}`);
    data.discovery.frontierAddressIds.push(`variant-${index}`);
  }
  const before = JSON.stringify(data.addresses);
  check(data);
  assert.equal(JSON.stringify(data.addresses), before);
});

test('registry: стартовый импорт детерминирован и сохраняет все 60 строк отчётов', () => {
  const initial = createInitialRegistry();
  assert.deepEqual(createInitialRegistry(), initial);
  for (const name of ['batch-01-report.md', 'batch-02-report.md']) {
    const text = readFileSync(new URL('../../docs/content-migration/' + name, import.meta.url), 'utf8');
    const paths = readBatchPaths(text);
    assert.equal(paths.length, 30);
    for (const path of paths) assert.ok(initial.addresses.some((a) => a.originalUrl === 'https://www.microbe.ru' + path &&
      a.observations.some((o) => o.kind === 'read' && o.evidenceRef.endsWith(name) && o.retrievedAt === '2026-12-24')));
  }
});

test('registry: неоднозначная таблица начального импорта отклоняется', () => {
  const rows = Array.from({ length: 30 }, (_, index) => '| ' + (index + 1) + ' | `/section-' + index + '/` | Раздел |');
  assert.equal(readBatchPaths(rows.join('\n')).length, 30);
  assert.throws(() => readBatchPaths(rows.slice(1).join('\n')), /30 rows/);
  assert.throws(() => readBatchPaths([...rows.slice(1), rows[1]].join('\n')), /duplicate/);
});

test('registry: начальный реестр хранит исходные даты и честную неполноту', () => {
  const data = createInitialRegistry();
  const result = validateRegistry(data, { mode: 'preview' });
  assert.ok(result.counts.addresses >= 60);
  assert.equal(result.counts.materials, 5);
  assert.equal(result.counts.captures, 0, 'raw ещё не импортирован, отчёт не подменяет снимок');
  assert.equal(result.claim, 'incomplete');
  assert.equal(data.snapshot.cutoffAt, null);
  for (const path of ['/sveden/sveden/paid_edu', '/npd/opisnie_', '/npd/opisnie_/', '/news/page11/', '/update/page11/']) {
    assert.ok(data.addresses.some((a) => a.originalUrl === 'https://www.microbe.ru' + path));
  }
  const home = data.addresses.find((a) => a.originalUrl === 'https://www.microbe.ru/');
  assert.ok(home.observations.some((o) => o.retrievedAt === '2026-12-02'));
  const about = data.addresses.find((a) => a.originalUrl === 'https://www.microbe.ru/about/');
  assert.ok(about.observations.some((o) => o.retrievedAt === '2026-12-08'));
  assert.ok(about.observations.some((o) => o.retrievedAt === '2026-12-24'));
  assert.ok(data.materials.every((m) => m.contentState === 'metadata-only' && m.contentExtent === 'excerpt'));
  assert.ok(data.archives.every((a) => a.boundaryState === 'open'));
});
