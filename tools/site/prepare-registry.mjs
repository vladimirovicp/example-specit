import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { join, posix } from 'node:path';
import { PROJECT_ROOT, RUNTIME_PATHS, assertRuntime, ensureDirectory } from './prepare.mjs';
import { validateRegistry, assertIsoDate } from './check.mjs';
import { renderPage, escapeText, PILOT_ROUTES, assertPagePath } from './render.mjs';
import { reviewedFragment } from './fragment.mjs';
import { safeRelativePath, readBoundedFile } from '../migration/files.mjs';

const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
const RELATIVE = (from, to) => { const path = posix.relative(posix.dirname(from), to); return path.startsWith('../') ? path : './' + (path || posix.basename(to)); };
const PRIMARY = ['home', 'news', 'about', 'education'];
const IMAGE_FORMATS = new Set(['png', 'jpg', 'jpeg', 'webp']);
const DOCUMENT_FORMATS = new Set(['pdf', 'doc', 'docx', 'odt', 'rtf', 'xls', 'xlsx', 'ods']);
const RESERVED_IDS = new Set(['main', 'institute-identity', 'navigation-links']);

export function prepareRegistrySite({ projectRoot = PROJECT_ROOT, mode = 'release' } = {}) {
  assertRuntime(); assert.ok(['preview', 'release'].includes(mode), 'prepare registry: mode');
  const read = (path) => readBoundedFile(projectRoot, path, 32 * 1024 * 1024);
  const utf8 = (bytes) => {
    assert.ok(!(bytes[0] === 239 && bytes[1] === 187 && bytes[2] === 191), 'prepare registry: UTF-8 without BOM required');
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    assert.ok(!text.includes('\ufffd'), 'prepare registry: replacement character'); return text;
  };
  const registryBytes = read('src/content/site/registry.json');
  const registry = JSON.parse(utf8(registryBytes));
  const checked = validateRegistry(registry, { mode, readEvidence: read });
  const maps = Object.fromEntries(['materials', 'sections', 'addresses', 'captures', 'assets', 'issues'].map((name) => [name, new Map(registry[name].map((item) => [item.id, item]))]));
  const ready = registry.materials.filter((material) => material.contentState === 'reviewed');
  const emitted = new Map(ready.map((material) => [material.id, material]));
  for (const [id, path] of Object.entries(PILOT_ROUTES)) assert.equal(emitted.get(id)?.targetPath, path, 'prepare registry: baseline requires ready reviewed materials');
  const inputs = new Map(); const documents = new Map(); const images = new Map(); const external = new Set();
  const assetTargets = new Map(); const usedAssetIds = new Set(); const usedUseIds = new Set();
  for (const material of ready) for (const id of material.assetIds) usedAssetIds.add(id);
  for (const id of usedAssetIds) {
    const asset = maps.assets.get(id);
    assert.ok(asset && asset.rightsState === 'allowed' && asset.transferState === 'verified', 'prepare registry: Asset not approved/verified');
    assert.ok(['document', 'image'].includes(asset.kind), 'prepare registry: executable/media/unknown Asset not supported');
    const formats = asset.kind === 'image' ? IMAGE_FORMATS : DOCUMENT_FORMATS;
    assert.ok(formats.has(asset.format.toLowerCase()), 'prepare registry: unsupported Asset format');
    safeRelativePath(asset.approvedPath);
    assert.ok(asset.approvedPath.startsWith('src/content/site/assets/'), 'prepare registry: approved Asset path');
    assert.equal(posix.extname(asset.approvedPath).slice(1).toLowerCase(), asset.format.toLowerCase(), 'prepare registry: Asset extension mismatch');
    const bytes = read(asset.approvedPath);
    assert.ok(bytes.length === asset.byteSize && sha(bytes) === asset.sha256, 'prepare registry: Asset bytes/hash mismatch');
    const capture = maps.captures.get(asset.captureId);
    assert.ok(capture?.transportState === 'received' && capture.httpStatus === 200 && asset.sourceAddressIds.includes(capture.addressId) &&
      capture.complete !== false && capture.bodyAccounting !== 'uncertain' && capture.representation !== 'redacted' &&
      !capture.issueIds.some((id) => maps.issues.get(id)?.state === 'open') &&
      capture.evidenceSize === bytes.length && capture.evidenceSha256 === asset.sha256, 'prepare registry: Asset capture evidence');
    let target;
    if (asset.kind === 'document') {
      safeRelativePath(asset.documentTargetPath);
      assert.ok(asset.documentTargetPath.startsWith('files/'), 'prepare registry: document target');
      assert.equal(posix.extname(asset.documentTargetPath).slice(1).toLowerCase(), asset.format.toLowerCase(), 'prepare registry: Asset target extension mismatch');
      target = asset.documentTargetPath; documents.set(target, bytes);
    } else {
      assert.ok(typeof asset.decorative === 'boolean' && typeof asset.alt === 'string' && (asset.decorative ? asset.alt === '' : asset.alt.trim()), 'prepare registry: Asset alt');
      target = asset.approvedPath; images.set(target, bytes);
    }
    assert.ok(![...assetTargets.values()].some((value) => value.toLowerCase() === target.toLowerCase()), 'prepare registry: duplicate Asset target');
    assetTargets.set(id, target); inputs.set(target, bytes);
  }
  const bodyFragments = new Map(); const sourceCaptures = new Map();
  for (const material of ready) {
    assertPagePath(material.targetPath);
    assert.ok(material.title?.trim() && ['full', 'excerpt'].includes(material.contentExtent), 'prepare registry: material title/extent');
    if (material.publishedAt !== null) assertIsoDate(material.publishedAt, 'prepare registry: publication date');
    assert.ok(material.reviewedAt && material.reviewEvidenceRefs.length, 'prepare registry: reviewed material requires review evidence/date');
    assertIsoDate(material.reviewedAt, 'prepare registry: review date');
    for (const proof of material.reviewEvidenceRefs) read(proof.split('#')[0]);
    assert.ok(!material.issueIds.some((id) => maps.issues.get(id)?.state === 'open'), 'prepare registry: open material issue');
    assert.ok(material.captureIds.length, 'prepare registry: source capture evidence required');
    const captures = material.captureIds.map((id) => maps.captures.get(id));
    assert.ok(captures.every((capture) => capture?.transportState === 'received' && capture.httpStatus === 200 && capture.decodeState === 'decoded' &&
      capture.complete !== false && capture.bodyAccounting !== 'uncertain' &&
      (capture.representation !== 'redacted' || material.contentExtent === 'excerpt') &&
      material.sourceAddressIds.includes(capture.addressId) && !capture.issueIds.some((id) => maps.issues.get(id)?.state === 'open')), 'prepare registry: verified source capture required');
    assert.ok(captures.some((capture) => capture.addressId === material.primaryAddressId), 'prepare registry: primary source capture required');
    sourceCaptures.set(material.id, captures);
    safeRelativePath(material.bodyPath);
    assert.ok(material.bodyPath.startsWith('src/content/site/bodies/') && material.bodyPath.endsWith('.html'), 'prepare registry: bodyPath must be a reviewed fragment');
    const body = utf8(read(material.bodyPath));
    const uses = registry.uses.filter((use) => use.materialId === material.id);
    const fragment = reviewedFragment(body, (tag) => {
      const use = uses.find((item) => item.contentId === tag.attrs.id);
      assert.ok(use && use.state === 'verified' && !usedUseIds.has(use.id), 'prepare registry: unique verified Use required');
      assert.ok(material.captureIds.includes(use.sourceCaptureId), 'prepare registry: Use source capture');
      const source = maps.captures.get(use.sourceCaptureId);
      const original = tag.attrs.href ?? tag.attrs.src;
      assert.ok(original === use.originalHref || original === new URL(use.originalHref, source.finalUrl).href, 'prepare registry: Use original href mismatch');
      usedUseIds.add(use.id);
      let target;
      if (use.targetKind === 'material') {
        const destination = emitted.get(use.targetId);
        assert.ok(destination && tag.tag === 'a', 'prepare registry: Use target not ready');
        target = RELATIVE(material.targetPath, destination.targetPath) + (use.targetFragment ? '#' + encodeURIComponent(use.targetFragment) : '');
      } else if (use.targetKind === 'asset') {
        assert.equal(use.targetFragment, null, 'prepare registry: document/image fragment requires separate review');
        assert.ok(material.assetIds.includes(use.targetId) && assetTargets.has(use.targetId), 'prepare registry: Use Asset not supplied');
        target = RELATIVE(material.targetPath, assetTargets.get(use.targetId));
        const asset = maps.assets.get(use.targetId);
        assert.ok(tag.tag === (asset.kind === 'image' ? 'img' : 'a'), 'prepare registry: Asset use element');
        if (asset.kind === 'image') assert.equal(tag.attrs.alt, asset.alt, 'prepare registry: image alt mismatch');
      } else {
        assert.ok(use.targetKind === 'external' && tag.tag === 'a', 'prepare registry: external Use');
        const url = new URL(use.targetId);
        assert.ok(url.protocol === 'https:' && !url.username && !url.password, 'prepare registry: external Use URL');
        target = use.targetId; external.add(target);
      }
      return { [tag.tag === 'img' ? 'src' : 'href']: target, externalNote: use.targetKind === 'external' };
    });
    assert.ok([...fragment.ids].every((id) => !RESERVED_IDS.has(id)), 'prepare registry: reserved template id');
    assert.ok(uses.filter((use) => use.state === 'verified').every((use) => usedUseIds.has(use.id)), 'prepare registry: verified Use missing from body');
    bodyFragments.set(material.id, fragment);
  }
  // Все ссылки/якоря проверяются после чтения всего набора; неперенесённые цели не имитируются.
  const pageByPath = new Map(ready.map((material) => [material.targetPath, material]));
  for (const id of usedAssetIds) assert.ok(registry.uses.some((use) => use.targetKind === 'asset' && use.targetId === id && usedUseIds.has(use.id)), 'prepare registry: Asset without verified body use');
  for (const material of ready) for (const reference of bodyFragments.get(material.id).references) {
    if (/^https:/.test(reference.value)) continue;
    const parsed = new URL(reference.value, `https://prepared.invalid/${material.targetPath}`);
    assert.ok(parsed.origin === 'https://prepared.invalid' && !parsed.search, 'prepare registry: contained reference');
    const path = decodeURIComponent(parsed.pathname.slice(1));
    assert.ok(pageByPath.has(path) || inputs.has(path), 'prepare registry: missing local target');
    if (parsed.hash) {
      const target = pageByPath.get(path);
      assert.ok(target && bodyFragments.get(target.id).ids.has(decodeURIComponent(parsed.hash.slice(1))), 'prepare registry: missing target anchor');
    }
  }
  const template = utf8(read('src/templates/page.html')).replaceAll('\r\n', '\n');
  for (const material of ready) {
    const navigation = PRIMARY.map((id) => {
      const page = emitted.get(id);
      return `        <li><a class="site-navigation__link" href="${RELATIVE(material.targetPath, page.targetPath)}"${id === material.id ? ' aria-current="page"' : ''}>${escapeText(page.title)}</a></li>`;
    }).join('\n');
    const breadcrumbItems = []; const seenSections = new Set(); let section = maps.sections.get(material.sectionId);
    while (section) {
      assert.ok(!seenSections.has(section.id), 'prepare registry: Section parent cycle'); seenSections.add(section.id);
      const landing = emitted.get(section.landingMaterialId);
      if (landing && landing.id !== material.id) breadcrumbItems.unshift(`<li><a href="${RELATIVE(material.targetPath, landing.targetPath)}">${escapeText(section.title)}</a></li>`);
      section = maps.sections.get(section.parentId);
    }
    const breadcrumb = breadcrumbItems.length ? `<nav class="breadcrumbs" aria-label="Хлебные крошки"><ol>${breadcrumbItems.join('')}<li aria-current="page">${escapeText(material.title)}</li></ol></nav>` : '';
    const captures = sourceCaptures.get(material.id);
    const sources = captures.map((capture) => {
      external.add(capture.finalUrl);
      const precision = capture.retrievedAtPrecision === 'day' ? ' Точное время получения неизвестно; сохранена декодированная UTF-8 копия.' : '';
      return `<li><a href="${escapeText(capture.finalUrl)}">Первоисточник</a> <span class="external-note">(внешний сайт)</span>. Получено: <time datetime="${escapeText(capture.retrievedAt)}">${escapeText(capture.retrievedAt)}</time>.${precision}</li>`;
    }).join('');
    const status = (material.publishedAt ? `<p>Опубликовано: <time datetime="${escapeText(material.publishedAt)}">${escapeText(material.publishedAt)}</time>.</p>` : '') +
      (material.revisionLabel ? `<p>Редакция: ${escapeText(material.revisionLabel)}.</p>` : '') +
      '<p>Неполный предварительный просмотр. Полнота переноса не подтверждена.</p>' +
      (registry.snapshot.cutoffAt ? `<p>Срез: ${escapeText(registry.snapshot.cutoffAt)}.</p>` : '<p>Дата среза ещё не согласована.</p>') +
      (material.contentExtent === 'excerpt' ? '<p>Показан сокращённый фрагмент материала.</p>' : '') +
      (material.processingNotes ? `<p>${escapeText(material.processingNotes)}</p>` : '');
    const home = material.kind === 'home';
    const mainClass = home ? ' home-page' : material.kind === 'article' ? ' news-article' : material.id === 'news' ? ' news-page' : '';
    const overview = home ? `<section class="content-section home-sections"><h2>Разделы прототипа</h2><ul class="home-sections__list">${PRIMARY.filter(id => id !== 'home').map(id => {
      const page = emitted.get(id);
      return `<li><h3><a href="${RELATIVE(material.targetPath, page.targetPath)}">${escapeText(page.title)}</a></h3></li>`;
    }).join('')}</ul></section>` : '';
    const returnLink = material.kind === 'article' && emitted.has('news') ? `<p class="article-return"><a href="${RELATIVE(material.targetPath, emitted.get('news').targetPath)}">К списку новостей</a></p>` : '';
    const body = `  <main class="site-main container${mainClass}" id="main" tabindex="-1">\n    ${breadcrumb}\n    <header class="page-header"><h1>${escapeText(material.title)}</h1>${status}</header>\n    ${overview}\n    <div class="page-body${home || material.id === 'news' ? '' : ' prose'}">${bodyFragments.get(material.id).html}${returnLink}</div>\n    <section class="prose content-section" aria-label="Источники"><h2>Источники</h2><ul>${sources}</ul></section>\n  </main>`;
    inputs.set(material.targetPath, renderPage(template, { title: `${material.title} — демонстрационный прототип института «Микроб»`,
      rootPrefix: '../'.repeat(material.targetPath.split('/').length - 1) || './', navigation, body, registryPreview: true }));
  }
  for (const path of RUNTIME_PATHS) inputs.set(path, read(path));
  const parent = ensureDirectory(projectRoot, '.generated/site'); const runDir = mkdtempSync(join(parent, 'run-')); const siteRoot = ensureDirectory(runDir, 'site');
  for (const [path, bytes] of inputs) {
    const parts = path.split('/'); const name = parts.pop();
    const target = parts.length ? ensureDirectory(siteRoot, parts.join('/')) : siteRoot;
    writeFileSync(join(target, name), bytes, { flag: 'wx' });
  }
  const pendingMaterialIds = registry.materials.filter((material) => !emitted.has(material.id)).map((material) => material.id);
  const report = { mode, claim: 'incomplete', scope: 'reviewed-registry-preview', registrySha256: sha(registryBytes),
    pages: ready.map((material) => ({ id: material.id, path: material.targetPath })), pendingMaterialIds,
    registryCounts: checked.counts, documents: [...documents.keys()], images: [...images.keys()], newSourceRequests: 0 };
  writeFileSync(join(runDir, 'prepare-report.json'), JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
  return { projectRoot, runDir, siteRoot, mode, claim: 'incomplete', pages: ready.map((material) => ({ id: material.id, path: material.targetPath })),
    pendingMaterialIds, documents, images, external, report };
}

if (import.meta.main) {
  try {
    assert.ok(process.argv.length === 2 || (process.argv.length === 3 && ['--mode=preview', '--mode=release'].includes(process.argv[2])), 'prepare registry: unknown arguments');
    const result = prepareRegistrySite({ mode: process.argv[2]?.slice('--mode='.length) ?? 'release' });
    console.log(JSON.stringify({ ...result.report, siteRoot: result.siteRoot }, null, 2));
  } catch (error) { console.error(`prepare registry: отказ (${error.message}); сеть не используется.`); process.exitCode = 1; }
}
