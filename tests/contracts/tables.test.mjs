import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readProjectFile, PROJECT_ROOT, RUNTIME_PATHS } from '../../tools/site/prepare.mjs';
import { reviewedFragment } from '../../tools/site/fragment.mjs';
const read = p => readProjectFile(PROJECT_ROOT, p), registry = JSON.parse(read('src/content/site/registry.json'));
const receipt = JSON.parse(read('src/content/site/reviewed-tables.json'));
for (const proof of receipt.materials) test('reviewed tables: ' + proof.id, () => {
  const m = registry.materials.find(m => m.id === proof.id); assert.ok(m);
  assert.equal(m.contentState, 'reviewed'); assert.equal(m.contentExtent, proof.contentExtent);
  assert.ok(m.reviewEvidenceRefs.includes(receipt.reviewEvidenceRef)); read(receipt.reviewEvidenceRef);
  const bytes = read(m.bodyPath), html = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  assert.equal(createHash('sha256').update(bytes).digest('hex'), proof.bodySha256);
  const fragment = reviewedFragment(html, node => ({ href: node.attrs.href }));
  assert.equal(fragment.references.length, proof.uses); assert.equal((html.match(/class="table-scroll"/g) ?? []).length, proof.audit.sourceTables);
  assert.ok(proof.audit.textPreserved && proof.audit.cellProjectionPreserved && Object.values(proof.fidelity).every(Boolean));
  assert.ok(!/<script\b|<iframe\b|<form\b|<img\b|<h1\b/.test(html));
  const source = registry.captures.find(c => c.id === proof.captureId); assert.ok(m.captureIds.includes(source.id)); assert.equal(source.requestedUrl, proof.sourceUrl); assert.equal(source.retrievedAt, proof.retrievedAt);
});

test('reviewed tables: source totals, historical KNS receipt retained and budget alias proved', () => {
  assert.equal(receipt.materials.reduce((sum, p) => sum + p.audit.sourceTables, 0), 10);
  assert.equal(receipt.materials.reduce((sum, p) => sum + p.audit.sourceRows, 0), 222);
  const old = JSON.parse(read('src/content/site/reviewed-directions.json')).materials.find(p => p.id === 'kns-root');
  assert.equal(old.contentExtent, 'excerpt'); assert.equal(receipt.materials.find(p => p.id === 'kns-root').oldBodySha256, old.bodySha256);
  const alias = registry.addresses.find(a => a.originalUrl === 'https://www.microbe.ru/main/sveden/budget/');
  assert.equal(alias.relation, 'alias'); assert.equal(alias.materialId, 'tables-education-budget');
  assert.equal(registry.snapshot.claim, 'incomplete'); assert.ok(registry.archives.every(a => a.boundaryState === 'open'));
});

test('table presentation: explicit allowlist, native local scrolling, inherited type and no text clipping', () => {
  assert.ok(RUNTIME_PATHS.includes('src/styles/components/_tables.scss'));
  const css = read('src/styles/components/_tables.scss').toString('utf8');
  assert.match(css, /overflow-x: auto/); assert.match(css, /font-size: inherit/); assert.match(css, /min-inline-size: 64rem/);
  assert.ok(!/overflow(?:-x)?:\s*hidden|text-overflow|line-clamp|(?:^|[;{}\s])(?:height|block-size)\s*:|outline:\s*none/.test(css));
});
