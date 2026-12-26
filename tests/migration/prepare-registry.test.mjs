import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, existsSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { prepareRegistry, PROJECT_ROOT } from '../../tools/site/prepare.mjs';
import { registryFixture } from './registry-fixture.mjs';
import { treePaths } from './helpers.mjs';

test('registry preparation: sources→fresh isolated HTML, additional route, no raw/old-source overwrite', async () => {
  const f = registryFixture(); f.addMaterial('additional', 'about/deep/section/index.html'); f.save();
  const original = readFileSync(join(f.projectRoot, 'index.html'));
  const a = await prepareRegistry({ projectRoot: f.projectRoot, mode: 'preview' });
  const b = await prepareRegistry({ projectRoot: f.projectRoot, mode: 'preview' });
  assert.notEqual(a.siteRoot, b.siteRoot); assert.equal(a.pages.length, 6);
  const html = readFileSync(join(a.siteRoot, 'about/deep/section/index.html'), 'utf8');
  assert.match(html, /href="\.\.\/\.\.\/\.\.\/index.html"/);
  assert.match(html, /Synthetic additional/); assert.match(html, /Неполный предварительный просмотр/);
  assert.match(html, /2026-12-24T11:00:00.000Z/);
  assert.equal((html.match(/<h1\b/g) ?? []).length, 1);
  assert.deepEqual(readFileSync(join(f.projectRoot, 'index.html')), original);
  assert.ok(!treePaths(a.siteRoot).some((path) => /\.migration|registry\.json|report|snapshot|synthetic-review/.test(path)));
  assert.ok(!existsSync(join(f.projectRoot, 'dist')));
});

test('registry preparation: metadata-only registry refuses before generating pages', async () => {
  const f = registryFixture();
  for (const material of f.registry.materials) { material.contentState = 'metadata-only'; material.bodyPath = null; }
  f.save();
  await assert.rejects(() => prepareRegistry({ projectRoot: f.projectRoot, mode: 'preview' }), /reviewed|baseline|ready/);
  assert.ok(!existsSync(join(f.projectRoot, '.generated/site')));
});

test('registry preparation: full scope notes below compact home header and explicit article return', async () => {
  const f = registryFixture();
  f.registry.materials[0].processingNotes = 'Synthetic note <not markup> & no files included.';
  f.save();
  const prepared = await prepareRegistry({ projectRoot: f.projectRoot, mode: 'preview' });
  const home = readFileSync(join(prepared.siteRoot, 'index.html'), 'utf8');
  assert.match(home, /home-page/); assert.match(home, /home-provenance/);
  assert.doesNotMatch(home, /home-sections__list|class="section-context"/);
  assert.ok(home.indexOf('Synthetic note') > home.indexOf('class="page-body"'));
  assert.match(home, /Synthetic note &lt;not markup&gt; &amp; no files included/);
  assert.match(home, /href="\.\/about\/index.html"/);
  const article = readFileSync(join(prepared.siteRoot, 'news/kyrgyzstan-courses/index.html'), 'utf8');
  assert.match(article, /class="article-return"/); assert.match(article, /К списку новостей/);
  assert.ok(!article.includes('history.back'));
});

for (const [label, change, error] of [
  ['нет review-доказательства', (f) => { f.registry.materials[0].reviewEvidenceRefs = []; }, /review/],
  ['нет review-даты', (f) => { f.registry.materials[0].reviewedAt = null; }, /review/],
  ['невозможная review-дата', (f) => { f.registry.materials[0].reviewedAt = '2026-02-30'; }, /review/],
  ['нет Capture', (f) => { f.registry.materials[0].captureIds = []; }, /capture|evidence/],
  ['потерян Capture', (f) => { f.registry.captures[0].localEvidencePath = '.migration/snapshots/missing/body.bin'; }, /evidence/],
  ['не та связь Capture', (f) => { f.registry.captures[0].addressId = f.registry.addresses[1].id; }, /Capture|capture/],
  ['частичный Capture', (f) => { f.registry.captures[0].complete = false; }, /capture/],
  ['неизвестный полный объём Capture', (f) => { f.registry.captures[0].bodyAccounting = 'uncertain'; }, /capture/],
  ['redacted не доказывает полный материал', (f) => { f.registry.captures[0].representation = 'redacted'; }, /capture/],
  ['небезопасное тело', (f) => { writeFileSync(join(f.projectRoot, f.registry.materials[0].bodyPath), '<script>active()</script>'); }, /fragment/],
  ['источник вместо body', (f) => { f.registry.materials[0].bodyPath = '.migration/snapshots/fixture-home/body.bin'; }, /bodyPath/],
  ['потерян baseline', (f) => { f.registry.materials[0].contentState = 'draft'; }, /baseline|ready/],
]) test(`registry preparation: ${label} refuses before staging`, async () => {
  const f = registryFixture(); change(f); f.save();
  await assert.rejects(() => prepareRegistry({ projectRoot: f.projectRoot, mode: 'preview' }), error);
  assert.ok(!existsSync(join(f.projectRoot, '.generated/site')));
});

test('registry preparation: release is default and never falls back to preview', async () => {
  const f = registryFixture();
  await assert.rejects(() => prepareRegistry({ projectRoot: f.projectRoot }), /release/);
  assert.ok(!existsSync(join(f.projectRoot, '.generated/site')));
});

test('registry preparation: unreviewed extra material excluded, excerpts visible as excerpts', async () => {
  const f = registryFixture(); const extra = f.addMaterial('pending', 'pending/index.html');
  extra.contentState = 'draft'; f.registry.materials[0].contentExtent = 'excerpt'; f.save();
  const prepared = await prepareRegistry({ projectRoot: f.projectRoot, mode: 'preview' });
  assert.equal(prepared.pages.length, 5); assert.ok(prepared.pendingMaterialIds.includes('pending'));
  assert.match(readFileSync(join(prepared.siteRoot, 'index.html'), 'utf8'), /сокращённый фрагмент/);
  assert.ok(!existsSync(join(prepared.siteRoot, 'pending/index.html')));
});

test('registry preparation: reviewed body link rewritten from verified Use, exact target/fragment', async () => {
  const f = registryFixture(); const about = f.registry.materials.find((m) => m.id === 'about');
  const home = f.registry.materials[0];
  writeFileSync(join(f.projectRoot, home.bodyPath), '<p><a id="use-about" href="/about/#part">About</a></p>');
  writeFileSync(join(f.projectRoot, about.bodyPath), '<h2 id="part">Part</h2><p>Text</p>');
  f.registry.uses.push({ id: 'to-about', materialId: home.id, targetId: 'about', targetKind: 'material', sourceCaptureId: home.captureIds[0],
    originalHref: '/about/#part', originalFragment: 'part', targetFragment: 'part', label: 'About', contentId: 'use-about', state: 'verified' }); f.save();
  const prepared = await prepareRegistry({ projectRoot: f.projectRoot, mode: 'preview' });
  assert.match(readFileSync(join(prepared.siteRoot, 'index.html'), 'utf8'), /href="\.\/about\/index.html#part"/);
});

test('registry preparation: link without verified Use and reserved IDs are rejected', async () => {
  for (const body of ['<a id="unverified" href="/about/">About</a>', '<p id="main">Collision</p>']) {
    const f = registryFixture(); writeFileSync(join(f.projectRoot, f.registry.materials[0].bodyPath), body);
    await assert.rejects(() => prepareRegistry({ projectRoot: f.projectRoot, mode: 'preview' }), /Use|reserved/);
  }
});

test('registry preparation: junction output parent is not reused or overwritten', async () => {
  const f = registryFixture(); const target = join(f.projectRoot, 'about'); const before = treePaths(target);
  symlinkSync(target, join(f.projectRoot, '.generated'), 'junction');
  await assert.rejects(() => prepareRegistry({ projectRoot: f.projectRoot, mode: 'preview' }), /symbolic link/);
  assert.deepEqual(treePaths(target), before);
});

test('registry preparation: approved local document/image copied byte-for-byte, linked via Use', async () => {
  const f = registryFixture(); const doc = f.addAsset(); const image = f.addAsset({ id: 'synthetic-image', image: true });
  writeFileSync(join(f.projectRoot, f.registry.materials[0].bodyPath), `<p>${doc.tag}</p>${image.tag}`); f.save();
  const prepared = await prepareRegistry({ projectRoot: f.projectRoot, mode: 'preview' });
  assert.deepEqual(readFileSync(join(prepared.siteRoot, doc.asset.documentTargetPath)), doc.bytes);
  assert.deepEqual(readFileSync(join(prepared.siteRoot, image.asset.approvedPath)), image.bytes);
  assert.match(readFileSync(join(prepared.siteRoot, 'index.html'), 'utf8'), /href="\.\/files\/synthetic-document\/synthetic.pdf"/);
});

for (const [label, change] of [
  ['нет права', (a) => { a.asset.rightsState = 'pending'; }], ['непроверенный файл', (a) => { a.asset.transferState = 'captured'; }],
  ['не тот хэш', (a) => { a.asset.sha256 = '0'.repeat(64); }], ['исполнимый тип', (a) => { a.asset.kind = 'package'; }],
  ['внешний approvedPath', (a) => { a.asset.approvedPath = 'https://other.invalid/file'; }],
  ['частичный источник файла', (a, f) => { f.registry.captures.find((c) => c.id === a.asset.captureId).complete = false; }],
  ['неизвестный полный объём файла', (a, f) => { f.registry.captures.find((c) => c.id === a.asset.captureId).bodyAccounting = 'uncertain'; }],
  ['redacted источник файла', (a, f) => { f.registry.captures.find((c) => c.id === a.asset.captureId).representation = 'redacted'; }],
]) test(`registry preparation: ${label} не становится локальным Asset`, async () => {
  const f = registryFixture(); const doc = f.addAsset(); change(doc, f);
  writeFileSync(join(f.projectRoot, f.registry.materials[0].bodyPath), `<p>${doc.tag}</p>`); f.save();
  await assert.rejects(() => prepareRegistry({ projectRoot: f.projectRoot, mode: 'preview' }), /Asset|path|filesystem/);
  assert.ok(!existsSync(join(f.projectRoot, '.generated/site')));
});
