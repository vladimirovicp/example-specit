import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

// T006: синтетические примеры; T008: реальный manifest проверяется теми же правилами.
// Правила: specs/001-create-site-prototype/data-model.md; пути — frontend-contract.md.
// Сравнение с HTML и проверки отдельных сценариев добавляются в последующих задачах.
const PAGE_CONTRACT = new Map([
  ['home', { path: 'index.html', sectionId: 'home' }],
  ['news', { path: 'news/index.html', sectionId: 'news' }],
  ['news-kyrgyzstan', { path: 'news/kyrgyzstan-courses/index.html', sectionId: 'news' }],
  ['about', { path: 'about/index.html', sectionId: 'about' }],
  ['education', { path: 'sveden/index.html', sectionId: 'education' }],
]);

function record(value, label) {
  assert.ok(value !== null && typeof value === 'object' && !Array.isArray(value), label);
}

function nonempty(value, label) {
  assert.ok(typeof value === 'string' && value.trim().length > 0, label);
}

function boolean(value, label) {
  assert.equal(typeof value, 'boolean', label);
}

function unique(values, label) {
  assert.equal(new Set(values).size, values.length, `${label}: duplicate`);
}

function indexRecords(records, entity) {
  assert.ok(Array.isArray(records), `${entity}: array required`);
  for (const item of records) {
    record(item, entity);
    nonempty(item.id, `${entity}.id`);
  }
  unique(records.map((item) => item.id), `${entity}.id`);
  return new Map(records.map((item) => [item.id, item]));
}

function calendarDate(value, label) {
  assert.ok(typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value), label);
  const parsed = new Date(`${value}T00:00:00.000Z`);
  assert.ok(
    Number.isFinite(parsed.valueOf()) && parsed.toISOString().slice(0, 10) === value,
    label,
  );
}

function retrievalDate(value, label) {
  nonempty(value, label);
  // В модели не закреплена точность retrievedAt: допускаются дата и ISO timestamp с зоной.
  calendarDate(value.slice(0, 10), label);
  if (value.length !== 10) {
    assert.match(value, /^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/, label);
    assert.ok(Number.isFinite(Date.parse(value)), label);
  }
}

function webUrl(value, label, httpsOnly = false) {
  nonempty(value, label);
  assert.match(value, /^https?:\/\//i, label);
  assert.equal(value, value.trim(), label);
  assert.ok(!/[\u0000-\u0020\\]/.test(value), label);
  let url;
  assert.doesNotThrow(() => { url = new URL(value); }, label);
  assert.ok(url.hostname && !url.username && !url.password, label);
  assert.ok(httpsOnly ? url.protocol === 'https:' : ['http:', 'https:'].includes(url.protocol), label);
  return url.href;
}

function localPath(value, label) {
  nonempty(value, label);
  let decoded;
  assert.doesNotThrow(() => { decoded = decodeURIComponent(value); }, label);
  for (const path of [value, decoded]) {
    assert.ok(!/^[\/]|[\\?#:\u0000-\u001f]/.test(path), label);
    assert.ok(path.split('/').every((part) => part && part !== '.' && part !== '..'), label);
  }
}

function checkedSource(id, sources, label) {
  nonempty(id, label);
  const source = sources.get(id);
  assert.ok(source, `${label}: unknown source`);
  assert.equal(source.status, 'checked', `${label}: source must be checked`);
  return source;
}

function sourceIds(ids, sources, label) {
  assert.ok(Array.isArray(ids), label);
  for (const id of ids) checkedSource(id, sources, label);
}

export function compareNewsItems(left, right) {
  if (left.publishedAt !== right.publishedAt) return left.publishedAt > right.publishedAt ? -1 : 1;
  return left.sourceOrder - right.sourceOrder;
}

// Экспорт позволяет позднее применить те же проверки к реальному эталону без runtime-кода.
// Форма объекта ниже — интерфейс тестового помощника, не новая CMS или генератор HTML.
export function validateContent(content) {
  record(content, 'content');
  const sources = indexRecords(content.sources, 'SourceRecord');
  for (const source of sources.values()) {
    webUrl(source.url, 'SourceRecord.url');
    retrievalDate(source.retrievedAt, 'SourceRecord.retrievedAt');
    nonempty(source.verificationMethod, 'SourceRecord.verificationMethod');
    nonempty(source.verificationScope, 'SourceRecord.verificationScope');
    assert.ok(['checked', 'listed-only', 'unavailable'].includes(source.status), 'SourceRecord.status');
  }

  const pages = indexRecords(content.pages, 'Page');
  assert.equal(pages.size, PAGE_CONTRACT.size, 'Page: exactly five');
  unique(content.pages.map((page) => page.path), 'Page.path');
  for (const page of pages.values()) {
    const expected = PAGE_CONTRACT.get(page.id);
    assert.ok(expected, 'Page.id: unknown page');
    localPath(page.path, 'Page.path');
    assert.equal(page.path, expected.path, 'Page.path: contract mismatch');
    nonempty(page.title, 'Page.title');
    assert.equal(page.sectionId, expected.sectionId, 'Page.sectionId');
    sourceIds(page.sourceIds, sources, 'Page.sourceIds');
  }

  const news = indexRecords(content.newsItems, 'NewsItem');
  assert.ok(news.size >= 3, 'NewsItem: at least three');
  const newsUrls = [];
  let internalCount = 0;
  for (const item of news.values()) {
    nonempty(item.title, 'NewsItem.title');
    calendarDate(item.publishedAt, 'NewsItem.publishedAt');
    const url = webUrl(item.sourceUrl, 'NewsItem.sourceUrl', true);
    newsUrls.push(url);
    checkedSource(item.metadataSourceId, sources, 'NewsItem.metadataSourceId');
    assert.ok(Number.isInteger(item.sourceOrder) && item.sourceOrder >= 0, 'NewsItem.sourceOrder');
    if (item.articleSourceId !== undefined) {
      const source = checkedSource(item.articleSourceId, sources, 'NewsItem.articleSourceId');
      assert.equal(webUrl(source.url, 'SourceRecord.url'), url, 'NewsItem.articleSourceId: URL mismatch');
    }
    if (item.internalPageId !== undefined) {
      internalCount += 1;
      assert.equal(item.internalPageId, 'news-kyrgyzstan', 'NewsItem.internalPageId');
      assert.ok(pages.has(item.internalPageId), 'NewsItem.internalPageId: unknown page');
      checkedSource(item.articleSourceId, sources, 'NewsItem.articleSourceId');
      boolean(item.excerpted, 'NewsItem.excerpted');
    } else if (item.excerpted !== undefined) {
      boolean(item.excerpted, 'NewsItem.excerpted');
    }
  }
  unique(newsUrls, 'NewsItem.sourceUrl');
  assert.equal(internalCount, 1, 'NewsItem.internalPageId: exactly one internal article');
  for (let index = 1; index < content.newsItems.length; index += 1) {
    assert.ok(compareNewsItems(content.newsItems[index - 1], content.newsItems[index]) <= 0, 'NewsItem: sort order');
  }

  const profile = content.instituteProfile;
  record(profile, 'InstituteProfile');
  nonempty(profile.name, 'InstituteProfile.name');
  nonempty(profile.affiliation, 'InstituteProfile.affiliation');
  checkedSource(profile.purposeSourceId, sources, 'InstituteProfile.purposeSourceId');
  checkedSource(profile.historySourceId, sources, 'InstituteProfile.historySourceId');
  boolean(profile.excerpted, 'InstituteProfile.excerpted');

  const assets = indexRecords(content.assets === undefined ? [] : content.assets, 'Asset');
  for (const asset of assets.values()) {
    localPath(asset.localPath, 'Asset.localPath');
    checkedSource(asset.sourceId, sources, 'Asset.sourceId');
    boolean(asset.decorative, 'Asset.decorative');
    assert.equal(typeof asset.alt, 'string', 'Asset.alt');
    if (asset.decorative) assert.equal(asset.alt, '', 'Asset.alt: decorative image');
    else nonempty(asset.alt, 'Asset.alt: meaningful image');
  }

  assert.ok(Array.isArray(content.materialUses), 'MaterialUse: array required');
  for (const use of content.materialUses) {
    record(use, 'MaterialUse');
    checkedSource(use.sourceId, sources, 'MaterialUse.sourceId');
    const page = pages.get(use.pageId);
    assert.ok(page, 'MaterialUse.pageId');
    assert.ok(page.sourceIds.includes(use.sourceId), 'MaterialUse.sourceId: missing in Page.sourceIds');
    nonempty(use.contentId, 'MaterialUse.contentId');
    boolean(use.excerpted, 'MaterialUse.excerpted');
    assert.equal(typeof use.notes, 'string', 'MaterialUse.notes');
  }
  for (const page of pages.values()) {
    for (const id of page.sourceIds) {
      assert.ok(
        content.materialUses.some((use) => use.pageId === page.id && use.sourceId === id),
        'MaterialUse: missing page/source provenance',
      );
    }
  }
}

test('shared: реальный manifest соответствует общим правилам данных T006', async () => {
  const url = new URL('../../src/content/manifest.json', import.meta.url);
  const content = JSON.parse(await readFile(url, 'utf8'));
  validateContent(content);
});

function validFixture() {
  const sources = [
    ['fixture-list', 'https://example.org/news/'],
    ['fixture-article', 'https://example.org/news/one/'],
    ['fixture-profile', 'https://example.org/profile/'],
  ].map(([id, url]) => ({
    id, url, retrievedAt: '2026-12-02', verificationMethod: 'fixture-only',
    verificationScope: 'Синтетический пример; сетевой проверки не было.', status: 'checked',
  }));
  const pages = [...PAGE_CONTRACT].map(([id, route]) => ({
    id, ...route, title: `Тестовая страница: ${id}`,
    sourceIds: [id === 'news-kyrgyzstan' ? 'fixture-article' : 'fixture-profile'],
  }));
  const newsItems = [
    { id: 'fixture-one', title: 'Тестовая новость один', publishedAt: '2026-11-11',
      sourceUrl: 'https://example.org/news/one/', metadataSourceId: 'fixture-list',
      articleSourceId: 'fixture-article', sourceOrder: 0, internalPageId: 'news-kyrgyzstan', excerpted: true },
    { id: 'fixture-two', title: 'Тестовая новость два', publishedAt: '2026-11-11',
      sourceUrl: 'https://example.org/news/two/', metadataSourceId: 'fixture-list', sourceOrder: 1 },
    { id: 'fixture-three', title: 'Тестовая новость три', publishedAt: '2026-10-12',
      sourceUrl: 'https://example.org/news/three/', metadataSourceId: 'fixture-list', sourceOrder: 2 },
  ];
  return {
    pages, newsItems, sources, assets: [],
    instituteProfile: {
      name: 'Тестовое учреждение (не сведения об институте)', affiliation: 'Тестовая принадлежность',
      purposeSourceId: 'fixture-profile', historySourceId: 'fixture-profile', excerpted: true,
    },
    materialUses: pages.flatMap((page) => page.sourceIds.map((sourceId) => ({
      sourceId, pageId: page.id, contentId: `${page.id}-fixture-block`, excerpted: true, notes: '',
    }))),
  };
}

function withAsset(decorative = false) {
  const fixture = validFixture();
  fixture.assets.push({ id: 'fixture-image', localPath: 'src/assets/fixture.svg',
    sourceId: 'fixture-profile', alt: decorative ? '' : 'Описание тестового рисунка', decorative });
  return fixture;
}

test('shared: корректный синтетический набор принимается без изменения входных данных', () => {
  const fixture = validFixture();
  const before = structuredClone(fixture);
  assert.doesNotThrow(() => validateContent(fixture));
  assert.deepEqual(fixture, before);
});

test('shared: изображения необязательны, пустой или отсутствующий assets допустим', () => {
  const fixture = validFixture();
  assert.doesNotThrow(() => validateContent(fixture));
  delete fixture.assets;
  assert.doesNotThrow(() => validateContent(fixture));
});

test('shared: смысловое изображение с alt и декоративное с пустым alt допустимы', () => {
  assert.doesNotThrow(() => validateContent(withAsset()));
  assert.doesNotThrow(() => validateContent(withAsset(true)));
});

test('shared: для равных дат учитывается sourceOrder, сравнение не переставляет исходный массив', () => {
  const fixture = validFixture();
  const reversed = [...fixture.newsItems].reverse();
  const before = structuredClone(reversed);
  assert.deepEqual([...reversed].sort(compareNewsItems), fixture.newsItems);
  assert.deepEqual(reversed, before);
});

test('shared: корректный високосный день принимается, год века проверяется по календарю', () => {
  const fixture = validFixture();
  fixture.newsItems[2].publishedAt = '2000-02-29';
  assert.doesNotThrow(() => validateContent(fixture));
  fixture.newsItems[2].publishedAt = '1900-02-29';
  assert.throws(() => validateContent(fixture), /NewsItem.publishedAt/);
});

test('shared: дата получения допускает ISO timestamp; неиспользованные непроверенные источники сохраняют статус', () => {
  const fixture = validFixture();
  fixture.sources[0].retrievedAt = '2026-12-02T10:15:30Z';
  fixture.sources.push({ ...fixture.sources[0], id: 'fixture-listed', status: 'listed-only' });
  fixture.sources.push({ ...fixture.sources[0], id: 'fixture-unavailable', status: 'unavailable' });
  assert.doesNotThrow(() => validateContent(fixture));
});

const invalidCases = [
  ['не объект данных', () => null, /content/],
  ['отсутствует список страниц', (data) => { delete data.pages; }, /Page: array/],
  ['не пять страниц', (data) => { data.pages.pop(); }, /Page: exactly five/],
  ['повтор Page.id', (data) => { data.pages[1].id = 'home'; }, /Page.id: duplicate/],
  ['нет Page.id', (data) => { delete data.pages[0].id; }, /Page.id/],
  ['неизвестный Page.id', (data) => { data.pages[1].id = 'archive'; }, /Page.id/],
  ['повтор Page.path', (data) => { data.pages[1].path = 'index.html'; }, /Page.path: duplicate/],
  ['неверное соответствие Page.path', (data) => { data.pages[0].path = 'other.html'; }, /Page.path/],
  ...['../index.html', '/index.html', 'https://example.org/page', 'index.html?q=1', 'index.html#main',
    'news/../index.html', 'news\\index.html', '%2e%2e/index.html', '//example.org/index.html',
  ].map((path) => [`недопустимый Page.path ${path}`, (data) => { data.pages[0].path = path; }, /Page.path/]),
  ['пустой Page.title', (data) => { data.pages[0].title = ' '; }, /Page.title/],
  ['неверный раздел статьи', (data) => { data.pages[2].sectionId = 'home'; }, /Page.sectionId/],
  ['нет Page.sourceIds', (data) => { delete data.pages[0].sourceIds; }, /Page.sourceIds/],
  ['неизвестный Page.sourceIds', (data) => { data.pages[0].sourceIds = ['missing']; }, /Page.sourceIds/],
  ['недостаточно новостей', (data) => { data.newsItems.pop(); }, /NewsItem: at least three/],
  ['повтор NewsItem.id', (data) => { data.newsItems[1].id = 'fixture-one'; }, /NewsItem.id: duplicate/],
  ['нет NewsItem.id', (data) => { delete data.newsItems[0].id; }, /NewsItem.id/],
  ['нет NewsItem.title', (data) => { delete data.newsItems[0].title; }, /NewsItem.title/],
  ...['2026-02-30', '2026-02-29', '2026-13-01', '2026-00-01', '2026-11-00', '11.11.2026',
    '2026-1-01', '2026-11-11T00:00:00Z', null,
  ].map((value) => [`неверная NewsItem.publishedAt ${value}`, (data) => { data.newsItems[0].publishedAt = value; }, /NewsItem.publishedAt/]),
  ['нет NewsItem.sourceUrl', (data) => { delete data.newsItems[0].sourceUrl; }, /NewsItem.sourceUrl/],
  ['NewsItem.sourceUrl не HTTPS', (data) => { data.newsItems[1].sourceUrl = 'http://example.org/two'; }, /NewsItem.sourceUrl/],
  ['NewsItem.sourceUrl исполняемый', (data) => { data.newsItems[1].sourceUrl = 'javascript:alert(1)'; }, /NewsItem.sourceUrl/],
  ['повтор NewsItem.sourceUrl', (data) => { data.newsItems[2].sourceUrl = data.newsItems[1].sourceUrl; }, /NewsItem.sourceUrl: duplicate/],
  ['эквивалентные URL одной новости', (data) => { data.newsItems[2].sourceUrl = 'https://example.org:443/news/two/'; }, /NewsItem.sourceUrl: duplicate/],
  ['неизвестный metadataSourceId', (data) => { data.newsItems[0].metadataSourceId = 'missing'; }, /NewsItem.metadataSourceId/],
  ['непрочитанный источник метаданных', (data) => { data.sources[0].status = 'listed-only'; }, /NewsItem.metadataSourceId/],
  ['нет источника внутренней статьи', (data) => { delete data.newsItems[0].articleSourceId; }, /NewsItem.articleSourceId/],
  ['чужой адрес источника статьи', (data) => { data.newsItems[0].articleSourceId = 'fixture-profile'; }, /NewsItem.articleSourceId: URL mismatch/],
  ['неизвестный источник внешней статьи', (data) => { data.newsItems[1].articleSourceId = 'missing'; }, /NewsItem.articleSourceId/],
  ['нет внутренней статьи', (data) => { delete data.newsItems[0].internalPageId; }, /NewsItem.internalPageId/],
  ['две внутренние статьи', (data) => {
    const item = data.newsItems[1];
    item.internalPageId = 'news-kyrgyzstan'; item.excerpted = false; item.articleSourceId = 'fixture-two-article';
    data.sources.push({ ...data.sources[1], id: item.articleSourceId, url: item.sourceUrl });
  }, /NewsItem.internalPageId: exactly one/],
  ['несуществующая внутренняя страница', (data) => { data.newsItems[0].internalPageId = 'missing'; }, /NewsItem.internalPageId/],
  ['null вместо отсутствующей внутренней страницы', (data) => { data.newsItems[1].internalPageId = null; }, /NewsItem.internalPageId/],
  ['нет признака сокращения статьи', (data) => { delete data.newsItems[0].excerpted; }, /NewsItem.excerpted/],
  ['строка вместо boolean excerpted', (data) => { data.newsItems[0].excerpted = 'false'; }, /NewsItem.excerpted/],
  ...[-1, 0.5, '1', undefined].map((value) => [`неверный NewsItem.sourceOrder ${value}`, (data) => {
    data.newsItems[0].sourceOrder = value;
  }, /NewsItem.sourceOrder/]),
  ['даты не по убыванию', (data) => { data.newsItems.reverse(); }, /NewsItem: sort order/],
  ['переставлены новости с одинаковой датой', (data) => {
    [data.newsItems[0], data.newsItems[1]] = [data.newsItems[1], data.newsItems[0]];
  }, /NewsItem: sort order/],
  ['нет профиля', (data) => { delete data.instituteProfile; }, /InstituteProfile/],
  ...['name', 'affiliation', 'purposeSourceId', 'historySourceId', 'excerpted'].map((field) => [
    `нет InstituteProfile.${field}`, (data) => { delete data.instituteProfile[field]; }, new RegExp(`InstituteProfile\\.${field}`),
  ]),
  ['повтор SourceRecord.id', (data) => { data.sources.push({ ...data.sources[0] }); }, /SourceRecord.id: duplicate/],
  ['нет SourceRecord.id', (data) => { delete data.sources[0].id; }, /SourceRecord.id/],
  ['неизвестный статус источника', (data) => { data.sources[0].status = 'verified'; }, /SourceRecord.status/],
  ['неверный URL источника', (data) => { data.sources[0].url = 'file:///local'; }, /SourceRecord.url/],
  ['URL источника с пробелами', (data) => { data.sources[0].url = 'https://example.org/some path'; }, /SourceRecord.url/],
  ['учётные данные в URL', (data) => { data.sources[0].url = 'https://user:password@example.org/'; }, /SourceRecord.url/],
  ...['url', 'retrievedAt', 'verificationMethod', 'verificationScope', 'status'].map((field) => [
    `нет SourceRecord.${field}`, (data) => { delete data.sources[0][field]; }, new RegExp(`SourceRecord\\.${field}`),
  ]),
  ['невозможная дата получения', (data) => { data.sources[0].retrievedAt = '2026-02-30'; }, /SourceRecord.retrievedAt/],
  ...['2026-12-02T24:00:00Z', '2026-12-02T10:60:00Z', '2026-12-02T10:15:30', 'not-a-date'].map((value) => [
    `неверная дата/время получения ${value}`, (data) => { data.sources[0].retrievedAt = value; }, /SourceRecord.retrievedAt/,
  ]),
  ['нет MaterialUse', (data) => { delete data.materialUses; }, /MaterialUse/],
  ['неполное происхождение страницы', (data) => { data.materialUses.pop(); }, /MaterialUse: missing/],
  ...['sourceId', 'pageId', 'contentId', 'excerpted', 'notes'].map((field) => [
    `нет MaterialUse.${field}`, (data) => { delete data.materialUses[0][field]; }, new RegExp(`MaterialUse\\.${field}`),
  ]),
  ['MaterialUse ссылается на чужую страницу', (data) => { data.materialUses[0].pageId = 'missing'; }, /MaterialUse.pageId/],
  ['MaterialUse ссылается на чужой источник', (data) => { data.materialUses[0].sourceId = 'missing'; }, /MaterialUse.sourceId/],
  ['источник MaterialUse не указан у страницы', (data) => { data.materialUses[0].sourceId = 'fixture-list'; }, /MaterialUse.sourceId: missing in Page.sourceIds/],
  ['assets не массив', (data) => { data.assets = null; }, /Asset: array/],
];

for (const [name, mutate, expected] of invalidCases) {
  test(`shared: отклоняет ${name}`, () => {
    const fixture = validFixture();
    const result = mutate(fixture);
    assert.throws(() => validateContent(result === null ? null : fixture), expected);
  });
}

const invalidAssetCases = [
  ['повтор Asset.id', (data) => { data.assets.push({ ...data.assets[0] }); }, /Asset.id: duplicate/],
  ...['id', 'localPath', 'sourceId', 'alt', 'decorative'].map((field) => [
    `нет Asset.${field}`, (data) => { delete data.assets[0][field]; }, new RegExp(`Asset\\.${field}`),
  ]),
  ...['https://example.org/image.svg', '../image.svg', '/image.svg', 'src/../image.svg',
    'src/%2e%2e/image.svg', 'src\\image.svg', 'src/image.svg?q=1', 'src/image.svg#one',
  ].map((path) => [`нелокальный или небезопасный Asset.localPath ${path}`, (data) => {
    data.assets[0].localPath = path;
  }, /Asset.localPath/]),
  ['неизвестный источник изображения', (data) => { data.assets[0].sourceId = 'missing'; }, /Asset.sourceId/],
  ['непроверенный источник изображения', (data) => {
    data.sources.push({ ...data.sources[2], id: 'fixture-image-source', status: 'listed-only' });
    data.assets[0].sourceId = 'fixture-image-source';
  }, /Asset.sourceId/],
  ['пустой alt смыслового изображения', (data) => { data.assets[0].alt = ' '; }, /Asset.alt/],
  ['непустой alt декоративного изображения', (data) => { data.assets[0].decorative = true; }, /Asset.alt/],
  ['строка вместо boolean decorative', (data) => { data.assets[0].decorative = 'false'; }, /Asset.decorative/],
];

for (const [name, mutate, expected] of invalidAssetCases) {
  test(`shared: отклоняет ${name}`, () => {
    const fixture = withAsset();
    mutate(fixture);
    assert.throws(() => validateContent(fixture), expected);
  });
}

// T017: US2 проверяет соответствие выбранной новости независимому сохранённому
// эталону, а не только существование связанных ID. Общие правила T006 не меняются.
function validateNewsSelection(content, expected) {
  validateContent(content);
  const selection = content.newsItems.map((item) => ({
    title: item.title, publishedAt: item.publishedAt, sourceUrl: item.sourceUrl,
    sourceOrder: item.sourceOrder, internalPageId: item.internalPageId,
  }));
  assert.deepEqual(selection, expected, 'US2: selected news/source correspondence');
  const internal = content.newsItems.find((item) => item.internalPageId);
  const page = content.pages.find((item) => item.id === internal.internalPageId);
  assert.equal(page.title, internal.title, 'US2: internal Page.title matches NewsItem');
}

function newsSelectionFixture() {
  const content = validFixture();
  content.pages.find((page) => page.id === 'news-kyrgyzstan').title = content.newsItems[0].title;
  const expected = content.newsItems.map((item) => ({
    title: item.title, publishedAt: item.publishedAt, sourceUrl: item.sourceUrl,
    sourceOrder: item.sourceOrder, internalPageId: item.internalPageId,
  }));
  return { content, expected };
}

test('US2: данные: выбранные новости и единственная внутренняя статья соответствуют эталону', () => {
  const { content, expected } = newsSelectionFixture();
  const before = structuredClone(content);
  validateNewsSelection(content, expected);
  assert.deepEqual(content, before);
});

test('US2: данные: равные даты сортируются численно по sourceOrder, без изменения входа', () => {
  const items = [10, 2, 7].map((sourceOrder) => ({ publishedAt: '2026-11-11', sourceOrder }));
  const before = structuredClone(items);
  assert.deepEqual([...items].sort(compareNewsItems).map((item) => item.sourceOrder), [2, 7, 10]);
  assert.equal(compareNewsItems(items[0], items[0]), 0);
  assert.ok(compareNewsItems(items[0], items[1]) > 0);
  assert.ok(compareNewsItems(items[1], items[0]) < 0);
  assert.ok(compareNewsItems({ publishedAt: '2026-11-12', sourceOrder: 100 }, items[1]) < 0);
  assert.deepEqual(items, before);
});

for (const [name, mutate, error] of [
  ['переставлены равные даты', (d) => { [d.newsItems[0], d.newsItems[1]] = [d.newsItems[1], d.newsItems[0]]; }, /NewsItem: sort order/],
  ['заголовок привязан к чужому внешнему оригиналу', (d) => {
    [d.newsItems[1].sourceUrl, d.newsItems[2].sourceUrl] = [d.newsItems[2].sourceUrl, d.newsItems[1].sourceUrl];
  }, /US2: selected news\/source correspondence/],
  ['источник внутреннего текста от другой статьи', (d) => { d.newsItems[0].articleSourceId = 'fixture-profile'; }, /NewsItem.articleSourceId: URL mismatch/],
  ['две внутренние новости', (d) => {
    Object.assign(d.newsItems[1], { internalPageId: 'news-kyrgyzstan', excerpted: true, articleSourceId: 'fixture-two' });
    d.sources.push({ ...d.sources[1], id: 'fixture-two', url: d.newsItems[1].sourceUrl });
  }, /NewsItem.internalPageId: exactly one/],
  ['внутренней стала другая выбранная новость', (d) => {
    delete d.newsItems[0].internalPageId;
    Object.assign(d.newsItems[1], { internalPageId: 'news-kyrgyzstan', excerpted: true, articleSourceId: 'fixture-two' });
    d.sources.push({ ...d.sources[1], id: 'fixture-two', url: d.newsItems[1].sourceUrl });
    d.pages.find((page) => page.id === 'news-kyrgyzstan').title = d.newsItems[1].title;
  }, /US2: selected news\/source correspondence/],
  ['заголовок Page не соответствует внутренней новости', (d) => {
    d.pages.find((page) => page.id === 'news-kyrgyzstan').title = 'Чужая публикация';
  }, /US2: internal Page.title/],
]) {
  test(`US2: данные: отклоняет ${name}`, () => {
    const { content, expected } = newsSelectionFixture();
    mutate(content);
    assert.throws(() => validateNewsSelection(content, expected), error);
  });
}

test('US2: данные проекта: метаданные и выбор внутренней статьи сверены с сохранённой таблицей T005', async () => {
  const content = JSON.parse(await readFile(new URL('../../src/content/manifest.json', import.meta.url), 'utf8'));
  const registry = await readFile(new URL('../../specs/001-create-site-prototype/sources.md', import.meta.url), 'utf8');
  const section = registry.split('### Зафиксированная выборка трёх новостей')[1]?.split('### ')[0];
  nonempty(section, 'US2: saved news selection');
  const expected = [...section.matchAll(/^\| (\d+) \| (.+) \| (.+) \| (.+) \| (.+) \|$/gm)].map((row) => ({
    title: row[2].trim(), publishedAt: row[3].split('/')[1].trim(),
    sourceUrl: row[4].match(/<(https:\/\/[^>]+)>/)?.[1], sourceOrder: Number(row[1]),
    internalPageId: /Единственная внутренняя статья/.test(row[5]) ? 'news-kyrgyzstan' : undefined,
  }));
  assert.equal(expected.length, 3, 'US2: three saved news records');
  validateNewsSelection(content, expected);
});

// US3/US4: обязательность тематических сущностей проверяется отдельно от shared.
export function validateInstituteMaterials(content) {
  validateContent(content);
  const page = content.pages.find((p) => p.id === 'about');
  for (const [id, sourceId] of [['institute-purpose', content.instituteProfile.purposeSourceId],
    ['institute-history', content.instituteProfile.historySourceId]]) {
    assert.ok(page.sourceIds.includes(sourceId), 'US3: profile source in Page');
    assert.ok(content.materialUses.some((u) => u.pageId === 'about' && u.contentId === id && u.sourceId === sourceId), 'US3: thematic MaterialUse');
  }
}

export function validateEducationMaterials(content) {
  validateContent(content);
  const documents = indexRecords(content.documents, 'DocumentLink');
  assert.ok(documents.size >= 1, 'US4: at least one document');
  const page = content.pages.find((p) => p.id === 'education');
  for (const doc of documents.values()) {
    nonempty(doc.title, 'DocumentLink.title');
    assert.equal(doc.format, 'PDF', 'DocumentLink.format');
    webUrl(doc.sourceUrl, 'DocumentLink.sourceUrl', true);
    assert.match(new URL(doc.sourceUrl).pathname, /\.pdf$/i, 'DocumentLink.pdf path');
    checkedSource(doc.sourceId, new Map(content.sources.map((s) => [s.id, s])), 'DocumentLink.sourceId');
    calendarDate(doc.availabilityCheckedAt, 'DocumentLink.availabilityCheckedAt');
    assert.ok(['available', 'unavailable', 'not-checked'].includes(doc.availabilityStatus), 'DocumentLink.availabilityStatus');
    nonempty(doc.verificationMethod, 'DocumentLink.verificationMethod');
    assert.ok(page.sourceIds.includes(doc.sourceId), 'US4: document source in Page');
  }
  const blocks = indexRecords(content.educationBlocks, 'EducationBlock');
  for (const id of ['education-basics', 'education-programs', 'education-documents']) assert.ok(blocks.has(id), 'US4: three required blocks');
  for (const block of blocks.values()) {
    nonempty(block.title, 'EducationBlock.title');
    assert.ok(block.sourceIds?.length, 'EducationBlock.sourceIds');
    sourceIds(block.sourceIds, new Map(content.sources.map((s) => [s.id, s])), 'EducationBlock.sourceIds');
    for (const id of block.sourceIds) {
      assert.ok(page.sourceIds.includes(id), 'US4: block source in Page');
      assert.ok(content.materialUses.some((u) => u.pageId === 'education' && u.contentId === block.id && u.sourceId === id), 'US4: block MaterialUse');
    }
    for (const id of block.documentIds ?? []) assert.ok(documents.has(id), 'EducationBlock.documentIds');
  }
  assert.ok(blocks.get('education-documents').documentIds?.length, 'US4: document linked from block');
}

function thematicFixture() {
  const data = validFixture();
  for (const id of ['institute-purpose', 'institute-history']) data.materialUses.push({
    pageId: 'about', sourceId: 'fixture-profile', contentId: id, excerpted: true, notes: 'fixture',
  });
  data.documents = [{ id: 'DOC-001', title: 'Синтетический документ', format: 'PDF', sourceUrl: 'https://example.org/doc.pdf',
    sourceId: 'fixture-profile', availabilityCheckedAt: '2026-12-08', availabilityStatus: 'available', verificationMethod: 'fixture-only' }];
  data.educationBlocks = ['education-basics', 'education-programs', 'education-documents'].map((id) => ({
    id, title: id, sourceIds: ['fixture-profile'], documentIds: id === 'education-documents' ? ['DOC-001'] : [],
  }));
  data.materialUses.push(...data.educationBlocks.map((b) => ({ pageId: 'education', sourceId: 'fixture-profile', contentId: b.id, excerpted: true, notes: 'fixture' })));
  return data;
}

test('US3: данные: связи профиля и тематического происхождения', () => validateInstituteMaterials(thematicFixture()));
test('US3: данные: пропущенное использование истории обнаруживается', () => {
  const d = thematicFixture(); d.materialUses = d.materialUses.filter((u) => u.contentId !== 'institute-history');
  assert.throws(() => validateInstituteMaterials(d), /US3: thematic MaterialUse/);
});
test('US4: данные: три блока и документ с происхождением', () => validateEducationMaterials(thematicFixture()));
for (const [name, mutate, error] of [
  ['нет документа', (d) => { d.documents = []; }, /US4: at least one/],
  ['неизвестный статус', (d) => { d.documents[0].availabilityStatus = 'valid-license'; }, /availabilityStatus/],
  ['неверный формат', (d) => { d.documents[0].format = 'HTML'; }, /format/],
  ['неверная дата', (d) => { d.documents[0].availabilityCheckedAt = '2026-02-30'; }, /availabilityCheckedAt/],
  ['неизвестный источник', (d) => { d.documents[0].sourceId = 'absent'; }, /sourceId/],
  ['неизвестный документ блока', (d) => { d.educationBlocks[2].documentIds = ['absent']; }, /documentIds/],
  ['не хватает блока', (d) => { d.educationBlocks.pop(); }, /three required/],
  ['нет использования блока', (d) => { d.materialUses = d.materialUses.filter((u) => u.contentId !== 'education-basics'); }, /block MaterialUse/],
]) test(`US4: данные: отклоняет ${name}`, () => {
  const d = thematicFixture(); mutate(d); assert.throws(() => validateEducationMaterials(d), error);
});

for (const [story, validate] of [['US3', validateInstituteMaterials], ['US4', validateEducationMaterials]]) {
  test(`${story}: данные проекта: тематическое происхождение`, async () => {
    const data = JSON.parse(await readFile(new URL('../../src/content/manifest.json', import.meta.url), 'utf8'));
    validate(data);
  });
}
