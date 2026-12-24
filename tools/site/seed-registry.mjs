import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { PROJECT_ROOT, readProjectFile, ensureDirectory, assertRuntime } from './prepare.mjs';
import { validateRegistry } from './check.mjs';

const ORIGIN = 'https://www.microbe.ru';
const SPEC = 'specs/002-expand-site-content/spec.md';
const INVENTORY = 'docs/content-migration/navigation-inventory.md';
const SCOPE = 'specs/002-expand-site-content/scope.md';
const REPORTS = ['docs/content-migration/batch-01-report.md', 'docs/content-migration/batch-02-report.md'];

// Извлекаются только исходные пути из двух фиксированных Markdown-таблиц проекта.
// Это не HTML-импортёр T014 и не чтение raw/внешнего сайта.
export function readBatchPaths(markdown) {
  const paths = [...markdown.matchAll(/^\|\s*\d+\s*\|\s*`([^`]+)`\s*\|/gm)].map((match) => match[1]);
  assert.equal(paths.length, 30, 'seed: expected 30 rows in the saved batch report');
  assert.equal(new Set(paths).size, paths.length, 'seed: duplicate batch URL');
  assert.ok(paths.every((path) => path.startsWith('/') && !path.startsWith('//') && !/[\s\\]/.test(path)), 'seed: exact source paths required');
  return paths;
}

export function createInitialRegistry(projectRoot = PROJECT_ROOT) {
  const read = (path) => readProjectFile(projectRoot, path).toString('utf8');
  const manifest = JSON.parse(read('src/content/manifest.json'));
  const evidenceRefs = new Map();
  const observe = (url, sourceUrl, retrievedAt, evidenceRef, kind = 'read') => {
    if (!evidenceRefs.has(url)) evidenceRefs.set(url, []);
    const observation = { kind, sourceUrl, retrievedAt, evidenceRef };
    const list = evidenceRefs.get(url);
    if (!list.some((item) => JSON.stringify(item) === JSON.stringify(observation))) list.push(observation);
  };
  for (const source of manifest.sources) observe(source.url, source.url, source.retrievedAt, 'specs/001-create-site-prototype/sources.md');
  for (const document of manifest.documents) {
    const source = manifest.sources.find((s) => s.id === document.sourceId);
    observe(document.sourceUrl, source.url, source.retrievedAt, 'specs/001-create-site-prototype/sources.md', 'link');
    if (document.availabilityStatus === 'available') observe(document.sourceUrl, document.sourceUrl, document.availabilityCheckedAt, 'specs/001-create-site-prototype/sources.md');
  }
  const batches = REPORTS.map((path, index) => {
    const markdown = read(path);
    const date = markdown.match(/^\*\*Дата:\*\* (\d{4}-\d{2}-\d{2})/m)?.[1];
    assert.ok(date, 'seed: saved report date required');
    const urls = readBatchPaths(markdown).map((value) => ORIGIN + value);
    for (const url of urls) observe(url, url, date, path);
    return { id: `batch-0${index + 1}`, urls, date, reportPath: path };
  });
  assert.equal(new Set(batches.flatMap((b) => b.urls)).size, 60, 'seed: two saved non-overlapping batches required');
  observe(ORIGIN + '/', ORIGIN + '/', '2026-12-24', INVENTORY);
  observe(ORIGIN + '/sitemap/', ORIGIN + '/sitemap/', '2026-12-24', INVENTORY);
  observe(ORIGIN + '/main/', ORIGIN + '/sitemap/', '2026-12-24', SCOPE, 'link');
  const urls = [...evidenceRefs.keys()].sort();
  const addressId = new Map(urls.map((url, index) => [url, `ADDR-${String(index + 1).padStart(3, '0')}`]));
  const primaryUrls = new Map([
    ['home', ORIGIN + '/'], ['news', ORIGIN + '/news/'], ['news-kyrgyzstan', ORIGIN + '/news/261111_1/'],
    ['about', ORIGIN + '/about/'], ['education', ORIGIN + '/sveden/'],
  ]);
  const materialByUrl = new Map([...primaryUrls].map(([id, url]) => [url, id]));
  const document = manifest.documents[0];
  const section = (id, title, parentId, order, kind, url, landingMaterialId = null, childrenOrder = []) => ({
    id, title, parentId, order, kind, landingMaterialId, sourceAddressIds: [addressId.get(url)], childrenOrder,
    structureState: 'observed', issueIds: ['section-structure-pending'],
  });
  const data = {
    schemaVersion: 1,
    snapshot: { id: 'initial-002', mode: 'preview', cutoffAt: null, cutoffApprovalRef: null,
      sourceOrigins: [ORIGIN], discoveryState: 'open', specVersionRef: SPEC, reviewedAt: '2026-12-24', claim: 'incomplete' },
    sections: [
      section('institute', 'ФКУН Российский противочумный институт «Микроб» Роспотребнадзора', null, 0, 'direction', ORIGIN + '/', 'home', ['news', 'about', 'education']),
      section('kns', 'Координационный научный совет по санитарно-эпидемиологической охране территории Российской Федерации', null, 1, 'direction', ORIGIN + '/kns/'),
      section('kspp', 'Координационный совет по проблемам санитарной охраны территорий государств-участников СНГ', null, 2, 'direction', ORIGIN + '/kspp/'),
      section('consortium', 'Межведомственный научно-образовательный Консорциум «Будущее биологии и медицины»', null, 3, 'direction', ORIGIN + '/consorti/'),
      ...['news', 'about', 'education'].map((id, index) => section(id, manifest.pages.find((p) => p.id === id).title,
        'institute', index, 'section', primaryUrls.get(id), id)),
    ],
    materials: manifest.pages.map((page) => {
      const article = manifest.newsItems.find((item) => item.internalPageId === page.id);
      return { id: page.id, kind: page.id === 'home' ? 'home' : page.id === 'news' ? 'archive' : article ? 'article' : 'section',
        title: page.title, sectionId: page.id === 'home' ? 'institute' : article ? 'news' : page.id,
        targetPath: page.path, bodyPath: null, publishedAt: article?.publishedAt ?? null, sourceOrder: article?.sourceOrder ?? null,
        primaryAddressId: addressId.get(primaryUrls.get(page.id)),
        sourceAddressIds: [...new Set(page.sourceIds.map((id) => addressId.get(manifest.sources.find((source) => source.id === id).url)))],
        captureIds: [], assetIds: page.id === 'education' ? [document.id] : [], revisionLabel: null,
        contentState: 'metadata-only', contentExtent: 'excerpt',
        processingNotes: 'Метаданные из manifest функции 001; прежний демонстрационный HTML сохранён отдельно. Полный текст/фрагмент в состав 002 ещё не импортирован, статус полноты не повышен.',
        reviewedAt: null, reviewEvidenceRefs: [], issueIds: ['content-pending'] };
    }),
    addresses: urls.map((url) => ({ id: addressId.get(url), originalUrl: url, discoveredOnCaptureIds: [],
      relation: materialByUrl.has(url) ? 'primary' : url === document.sourceUrl ? 'file' : 'unresolved',
      materialId: materialByUrl.get(url) ?? null, assetId: url === document.sourceUrl ? document.id : null,
      classificationState: materialByUrl.has(url) ? 'reviewed' : 'observed', inclusion: 'included',
      decisionRef: null, aliasEvidence: null, fragmentMap: {}, issueIds: ['discovery-pending'], observations: evidenceRefs.get(url) })),
    captures: [],
    assets: [{ id: document.id, kind: 'document', title: document.title, format: document.format,
      sourceAddressIds: [addressId.get(document.sourceUrl)], captureId: null, revisionLabel: null,
      rightsState: 'pending', transferState: 'blocked', approvedPath: null, byteSize: null, sha256: null,
      documentTargetPath: null, alt: null, decorative: false, uses: [], issueIds: ['file-pending'] }],
    archives: [
      { id: 'news-archive', title: 'Новости', kind: 'news', sectionId: 'news', rootAddressIds: [addressId.get(ORIGIN + '/news/')],
        pageIds: [], orderingRule: 'source-order', boundaryState: 'open', boundaryEvidenceRefs: [], issueIds: ['news-boundary'] },
      { id: 'updates-archive', title: 'Обновления', kind: 'updates', sectionId: 'institute', rootAddressIds: [addressId.get(ORIGIN + '/update/')],
        pageIds: [], orderingRule: 'source-order', boundaryState: 'open', boundaryEvidenceRefs: [], issueIds: ['updates-boundary'] },
    ],
    archivePages: [], archiveEntries: [], uses: [], issues: [],
    batches: batches.map((batch) => ({ id: batch.id, approvalRef: batch.reportPath, approvedAt: batch.date,
      sourceOrigins: [ORIGIN], seedAddressIds: batch.urls.map((url) => addressId.get(url)), allowedKinds: ['html'],
      maxRequests: 30, maxBodyBytes: 10485760, minIntervalMs: 3000, allowRedirects: false, state: 'completed',
      attemptIds: [], stopReason: null, reportPath: batch.reportPath })),
    discovery: { seedAddressIds: [...addressId.values()], visitedCaptureIds: [], frontierAddressIds: [...addressId.values()],
      classifiedAddressIds: [...materialByUrl.keys()].map((url) => addressId.get(url)), closedArchiveIds: [], boundaryEvidenceRefs: [], pendingIssueIds: [] },
  };
  const issue = (id, objectKind, objectId, reason, refs) => ({ id, objectKind, objectId, reason, state: 'open',
    decisionOwnerRole: 'пользователь и ассистент', decisionRef: null, scopeImpact: 'Блокирует заявление полного переноса', evidenceRefs: refs, resolvedAt: null });
  data.issues = [
    issue('discovery-pending', 'snapshot', data.snapshot.id, 'Импортированы только адреса двух прочитанных порций и источников 001. Все 230 ссылок карты, 240 HTML-подобных ссылок, 40 печатных версий, 162 файловые ссылки и 10 внешних адресов ещё не внесены поштучно. Эти пересекающиеся множества не являются числом материалов; полная очередь остаётся открытой.', [INVENTORY, ...REPORTS]),
    issue('evidence-not-imported', 'snapshot', data.snapshot.id, 'Полные тела и протоколы из Temp не копировались в .migration. Наблюдения из отчётов не являются Capture; даты старых чтений сохранены в Address.observations, attemptIds пока не импортированы.', REPORTS),
    issue('content-pending', 'snapshot', data.snapshot.id, 'Пять прежних страниц содержат демонстрационные сокращения; новый полный состав body ещё не подготовлен и не проверен.', [SPEC]),
    issue('news-boundary', 'archive', 'news-archive', 'Граница новостного архива неизвестна; видны переходы до page19, это не подтверждённый конец.', [REPORTS[1]]),
    issue('updates-boundary', 'archive', 'updates-archive', 'Граница обновлений неизвестна; видны переходы до page21, события ещё не импортированы.', [REPORTS[1]]),
    issue('file-pending', 'asset', document.id, 'Прежняя проверка внешнего PDF не создаёт локальную копию в 002. Права/редакция и локальный перенос остаются открытыми; новых файлов не запрашивали.', ['specs/001-create-site-prototype/sources.md']),
    issue('cutoff-pending', 'snapshot', data.snapshot.id, 'Окончательная дата среза и состав ещё не согласованы; дата подготовки реестра их не заменяет.', [SPEC]),
    issue('section-structure-pending', 'snapshot', data.snapshot.id, 'Четыре направления и три приоритетные рубрики — только начальные метаданные; остальные пункты scope ещё предстоит внести, меню и страницы не сгенерированы.', [SCOPE]),
  ];
  data.discovery.pendingIssueIds = data.issues.map((item) => item.id);
  return data;
}

if (import.meta.main) {
  try {
    assertRuntime();
    assert.deepEqual(process.argv.slice(2), ['--write-new'], 'seed arguments: explicit --write-new required; existing registry is never overwritten');
    const data = createInitialRegistry();
    const result = validateRegistry(data, { mode: 'preview', readEvidence: (path) => readProjectFile(PROJECT_ROOT, path) });
    const directory = ensureDirectory(PROJECT_ROOT, 'src/content/site');
    writeFileSync(join(directory, 'registry.json'), JSON.stringify(data, null, 2) + '\n', { flag: 'wx' });
    console.log(JSON.stringify({ created: 'src/content/site/registry.json', ...result }, null, 2));
  } catch (error) {
    console.error(`Registry seed failed: ${error.message}`);
    process.exitCode = 1;
  }
}
