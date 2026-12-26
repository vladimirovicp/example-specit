import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readProjectFile, PROJECT_ROOT } from '../../tools/site/prepare.mjs';
import { reviewedFragment } from '../../tools/site/fragment.mjs';
import { validateSections, renderSectionNavigation } from '../../tools/site/sections.mjs';
const read = p => readProjectFile(PROJECT_ROOT, p), registry = JSON.parse(read('src/content/site/registry.json'));
const receipt = JSON.parse(read('src/content/site/reviewed-complex.json'));
for (const proof of receipt.materials) test('reviewed complex material: ' + proof.id, () => {
  const m = registry.materials.find(m => m.id === proof.id); assert.ok(m); assert.equal(m.contentState, 'reviewed'); assert.equal(m.contentExtent, 'excerpt');
  assert.ok(m.reviewEvidenceRefs.includes(receipt.reviewEvidenceRef)); read(receipt.reviewEvidenceRef);
  const bytes = read(m.bodyPath), html = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  assert.equal(createHash('sha256').update(bytes).digest('hex'), proof.bodySha256);
  const fragment = reviewedFragment(html, n => ({ href: n.attrs.href })); assert.equal(fragment.references.length, proof.uses);
  assert.ok(!/<h1\b|<form\b|<input\b|<script\b|<iframe\b|<img\b|href="(?:mailto|http):/.test(html));
  assert.ok(proof.audit.retainedSourceTextPreserved && Object.values(proof.fidelity).every(Boolean));
  for (const ref of proof.inertReferences) { assert.ok(fragment.ids.has(ref.contentId)); assert.equal(ref.activated, false); assert.ok(ref.targetVisible); }
  const capture = registry.captures.find(c => c.id === proof.captureId); assert.ok(m.captureIds.includes(capture.id)); assert.equal(capture.requestedUrl, proof.sourceUrl); assert.equal(capture.retrievedAt, proof.retrievedAt);
  assert.equal(m.assetIds.length, 0); assert.ok(m.processingNotes.includes('excerpt'));
});

test('complex receipt: exact source data-table totals and separately retained layout cells', () => {
  const p = receipt.materials.find(p => p.id === 'detail-education-aspirant'); assert.equal(p.audit.sourceTables, 3); assert.equal(p.audit.sourceRows, 11);
  assert.deepEqual(p.audit.tables.map(t => [t.rows, t.columns, t.headerRows]), [[4, 8, 2], [3, 3, 1], [4, 8, 2]]); assert.ok(p.audit.cellProjectionPreserved);
  const c = receipt.materials.find(p => p.id === 'detail-institute-collection'), body = read(registry.materials.find(m => m.id === c.id).bodyPath).toString('utf8');
  assert.equal(c.audit.sourceTables, 0); assert.equal(c.audit.omittedTables, 0); assert.equal(c.audit.layoutFlows.length, 1);
  const flow = c.audit.layoutFlows[0]; assert.equal(flow.rows, 1); assert.equal(flow.cells, 2); assert.ok(flow.textAndOrderPreserved);
  assert.ok(!body.includes('<table')); assert.ok(body.indexOf(`id="${flow.cellContentIds[0]}"`) < body.indexOf(`id="${flow.cellContentIds[1]}"`));
  assert.equal(flow.cellTextSha256.length, 2); assert.ok(flow.cellTextSha256.every(v => /^[a-f0-9]{64}$/.test(v)));
  const css = read('src/styles/components/_tables.scss').toString('utf8'); assert.match(css, /&--wide:has\(tbody tr > :nth-child\(8\)\) \{ min-inline-size: 96rem; \}/);
});

test('complex receipt: new observed child uses real parent source link and exact primary/alias addresses', () => {
  const graph = validateSections(registry), s = graph.sections.get('institute-products-description'); assert.ok(s); assert.equal(s.structureState, 'observed');
  assert.equal(s.parentId, 'institute-npd'); assert.equal(s.landingMaterialId, 'detail-products-description'); assert.deepEqual(graph.sections.get(s.parentId).childrenOrder, [s.id]);
  const m = registry.materials.find(m => m.id === s.landingMaterialId), primary = registry.addresses.find(a => a.id === m.primaryAddressId);
  assert.equal(primary.originalUrl, 'https://www.microbe.ru/npd/opisnie_'); assert.equal(m.targetPath, 'npd/description/index.html');
  const use = registry.uses.find(u => u.materialId === 'text-institute-npd' && u.originalHref === 'opisnie_' && u.targetKind === 'material' && u.targetId === m.id); assert.ok(use);
  assert.equal(new URL(use.originalHref, registry.captures.find(c => c.id === use.sourceCaptureId).finalUrl).href, primary.originalUrl);
  const nav = renderSectionNavigation(registry, m.id); assert.match(nav.parentLink, /\.\.\/index.html/); assert.ok(nav.breadcrumbs.includes('Научно-производственная деятельность'));
});

test('complex receipt: two variants proved individually without weakening prior unmerged variants', () => {
  assert.equal(receipt.aliases.length, 2);
  for (const p of receipt.aliases) { const a = registry.addresses.find(a => a.id === p.addressId); assert.equal(a.relation, 'alias'); assert.equal(a.materialId, 'detail-products-description'); assert.equal(a.aliasEvidence.method, 'identical-snapshot-and-resolved-material-references'); assert.equal(a.aliasEvidence.snapshotSha256, p.snapshotSha256); assert.ok(a.aliasEvidence.resolvedReferenceCount > 0); }
  for (const url of ['https://www.microbe.ru/main/contacts/', 'https://www.microbe.ru/main/sveden/']) { const a = registry.addresses.find(a => a.originalUrl === url); assert.notEqual(a.relation, 'alias'); assert.ok(a.issueIds.some(id => registry.issues.some(i => i.id === id && i.state === 'open'))); }
});

test('complex receipt: unnamed distinct documents kept and inactive targets are not downloaded or activated', () => {
  const p = receipt.materials.find(p => p.id === 'detail-education-aspirant'); assert.equal(p.audit.interfaceNamedLinks, 2);
  for (const href of ['/files/aspirant_Progr_epid.pdf', '/files/stipend_aspir_2023.pdf']) { const use = registry.uses.find(u => u.materialId === p.id && u.originalHref === href); assert.ok(use); assert.equal(use.targetKind, 'external'); assert.ok(use.label.includes(href.split('/').at(-1))); }
  assert.equal(receipt.materials.reduce((sum, p) => sum + p.audit.inertMailReferences, 0), 4); assert.equal(receipt.materials.reduce((sum, p) => sum + p.audit.inertHttpReferences, 0), 1);
  assert.equal(receipt.materials.find(p => p.id === 'detail-products-description').uses, 34); assert.equal(receipt.scientificAccuracyVerified, false);
});

test('complex receipt: media source still not a ready placeholder, whole scope remains open', () => {
  const a = registry.addresses.find(a => a.originalUrl === 'https://www.microbe.ru/main/covid19/'); assert.equal(a.materialId, null);
  assert.ok(!registry.captures.some(c => c.id === 'legacy-batch-01-30')); assert.equal(registry.snapshot.claim, 'incomplete'); assert.equal(registry.snapshot.cutoffAt, null);
  assert.ok(registry.archives.every(a => a.boundaryState === 'open')); assert.ok(registry.issues.some(i => i.state === 'open'));
});
