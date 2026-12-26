import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { registryFixture } from './registry-fixture.mjs';
import { validateRegistry } from '../../tools/site/check.mjs';
import { createMigrationReport } from '../../tools/site/report.mjs';
import { readBoundedFile } from '../../tools/migration/files.mjs';

function fixture() {
  const f = registryFixture(), m = f.registry.materials[0];
  const target = f.registry.materials.find(v => v.id === 'about');
  const use = { id: 'synthetic-link', materialId: m.id, targetId: target.id, targetKind: 'material',
    sourceCaptureId: m.captureIds[0], originalHref: '/about/', originalFragment: null, targetFragment: null,
    label: 'Synthetic about', contentId: 'synthetic-link', state: 'verified' };
  f.registry.uses.push(use);
  const readEvidence = path => readBoundedFile(f.projectRoot, path, 32 * 1024 * 1024);
  return { ...f, m, target, use, readEvidence,
    check: () => validateRegistry(f.registry, { mode: 'preview', readEvidence }),
    report: () => createMigrationReport(f.registry, { readEvidence }) };
}

test('material state: checked metadata remains immutable and never claims body/UI or release validation', () => {
  const f = fixture(), before = JSON.stringify(f.registry);
  assert.equal(f.check().claim, 'incomplete');
  const report = f.report(); assert.equal(report.counts.materials.reviewedFullMainText, 5);
  assert.equal(report.validation.bodyContentChecked, false); assert.equal(report.validation.browserChecked, false);
  assert.equal(report.validation.materialMetadataChecked, true); assert.equal(report.validation.registeredUseMetadataChecked, true);
  assert.equal(report.validation.releaseAllowed, false); assert.equal(JSON.stringify(f.registry), before);
  assert.ok(!existsSync(join(f.projectRoot, '.generated/site')));
});

for (const [label, change, error] of [
  ['unknown field', f => { f.m.percentComplete = 100; }, /Material.*fields/],
  ['missing field', f => { delete f.m.publishedAt; }, /Material.*fields/],
  ['unknown state', f => { f.m.contentState = 'complete'; }, /contentState/],
  ['unknown extent', f => { f.m.contentExtent = 'all'; }, /contentExtent/],
  ['unknown kind', f => { f.m.kind = 'automatic'; }, /Material.kind/],
  ['empty title', f => { f.m.title = ' '; }, /Material.title/],
  ['control in title', f => { f.m.title = 'Synthetic\u0000title'; }, /Material.title/],
  ['invalid published date', f => { f.m.publishedAt = '2026-02-30'; }, /publishedAt/],
  ['source order below zero', f => { f.m.sourceOrder = -1; }, /sourceOrder/],
  ['fractional source order', f => { f.m.sourceOrder = 0.5; }, /sourceOrder/],
  ['empty revision label', f => { f.m.revisionLabel = ''; }, /revisionLabel/],
  ['blocked without an issue', f => { f.m.contentState = 'blocked'; }, /Material.*blocked/],
  ['nontext processing notes', f => { f.m.processingNotes = {}; }, /processingNotes/],
  ['raw instead of body', f => { f.m.bodyPath = '.migration/snapshots/raw/body.html'; }, /bodyPath/],
  ['body traversal', f => { f.m.bodyPath = 'src/content/site/bodies/../other.html'; }, /bodyPath/],
  ['Windows reserved body name', f => { f.m.bodyPath = 'src/content/site/bodies/con.html'; }, /bodyPath/],
  ['no reviewed body', f => { f.m.bodyPath = null; }, /bodyPath/],
  ['no review date', f => { f.m.reviewedAt = null; }, /review/],
  ['impossible review date', f => { f.m.reviewedAt = '2026-02-29'; }, /review/],
  ['no review evidence', f => { f.m.reviewEvidenceRefs = []; }, /review/],
  ['missing review file', f => { f.m.reviewEvidenceRefs = ['docs/validation/absent-synthetic.md']; }, /review/],
  ['external review evidence', f => { f.m.reviewEvidenceRefs = ['https://other.invalid/review']; }, /review/],
  ['no capture', f => { f.m.captureIds = []; f.registry.uses = []; }, /capture/],
  ['no primary capture', f => { f.m.sourceAddressIds.push(f.target.primaryAddressId); f.m.captureIds = [...f.target.captureIds]; f.registry.uses = []; }, /capture/],
  ['unrelated capture', f => { f.m.captureIds.push(f.target.captureIds[0]); }, /capture/],
  ['primary owned by another material', f => { f.registry.addresses.find(a => a.id === f.m.primaryAddressId).materialId = f.target.id; }, /Material.*primary/],
  ['open material issue', f => {
    f.registry.issues.push({ ...structuredClone(f.registry.issues[0]), id: 'synthetic-material-open', objectKind: 'material', objectId: f.m.id });
    f.m.issueIds.push('synthetic-material-open'); f.registry.discovery.pendingIssueIds.push('synthetic-material-open');
  }, /Material.*issue/],
]) test('material state rejects ' + label + ' before a report is counted', () => {
  const f = fixture(); change(f); assert.throws(f.check, error); assert.throws(f.report, error);
});

for (const [label, change, error] of [
  ['unknown use field', f => { f.use.automatic = true; }, /Use.*fields/],
  ['unknown use state', f => { f.use.state = 'complete'; }, /Use.state/],
  ['empty use label', f => { f.use.label = ''; }, /Use.label/],
  ['control in use label', f => { f.use.label = 'Synthetic\u0000link'; }, /Use.label/],
  ['empty content ID', f => { f.use.contentId = ''; }, /Use.contentId/],
  ['duplicate page content ID', f => { f.registry.uses.push({ ...f.use, id: 'second-link' }); }, /Use.contentId/],
  ['source from another material', f => { f.use.sourceCaptureId = f.target.captureIds[0]; }, /Use.*source/],
  ['unsafe original scheme', f => { f.use.originalHref = 'javascript:void(0)'; }, /Use.*original/],
  ['credentials in original', f => { f.use.originalHref = 'https://user:example@www.microbe.ru/about/'; }, /Use.*original/],
  ['control in original', f => { f.use.originalHref = '/about/\n'; }, /Use.*original/],
  ['target unrelated to original', f => { f.use.originalHref = '/different/'; }, /Use.*target/],
  ['fragment metadata missing', f => { f.use.originalHref = '/about/#part'; }, /Use.*originalFragment/],
  ['invented original fragment', f => { f.use.originalFragment = 'part'; }, /Use.*originalFragment/],
  ['discarded source fragment', f => { f.use.originalHref = '/about/#part'; f.use.originalFragment = 'part'; }, /Use.*targetFragment/],
  ['invalid local fragment', f => { f.use.targetFragment = 'part with spaces'; }, /Use.*targetFragment/],
  ['pending target material', f => { f.target.contentState = 'draft'; }, /Use.*target/],
  ['unverified use on reviewed material', f => { f.use.state = 'observed'; }, /Use.*verified/],
  ['wrong external destination', f => { f.use.targetKind = 'external'; f.use.targetId = 'https://other.invalid/'; }, /Use.*target/],
  ['active external HTTP', f => { f.use.targetKind = 'external'; f.use.targetId = f.use.originalHref = 'http://other.invalid/'; }, /Use.*HTTPS/],
]) test('material Use rejects ' + label, () => { const f = fixture(); change(f); assert.throws(f.check, error); });

test('material state: metadata-only and draft never become reviewed merely by having captures/review metadata', () => {
  const f = fixture(); f.registry.uses = [];
  f.m.contentState = 'metadata-only'; f.m.bodyPath = null;
  assert.equal(f.report().counts.materials.reviewedFullMainText, 4);
  f.m.contentState = 'draft'; assert.equal(f.report().counts.materials.reviewedFullMainText, 4);
  assert.equal(f.m.contentState, 'draft'); assert.equal(f.check().claim, 'incomplete');
});

test('material state: same title and publication date do not merge separate revisions', () => {
  const f = fixture(); f.target.title = f.m.title; f.target.publishedAt = f.m.publishedAt = '2026-12-24';
  f.target.revisionLabel = 'Separate synthetic revision';
  assert.equal(f.report().counts.materials.total, 5); assert.notEqual(f.m.targetPath, f.target.targetPath);
});

test('material Use: exact source and mapped target fragments remain separate without reading body', () => {
  const f = fixture(); f.use.originalHref = '/about/#source-part';
  f.use.originalFragment = 'source-part'; f.use.targetFragment = 'different-local-part';
  assert.equal(f.check().claim, 'incomplete'); assert.equal(f.use.originalFragment, 'source-part');
  assert.equal(f.report().validation.bodyContentChecked, false);
});

test('material Use: identical content IDs on different pages are not a global collision', () => {
  const f = fixture(); f.registry.uses.push({ ...f.use, id: 'synthetic-other-page', materialId: f.target.id,
    sourceCaptureId: f.target.captureIds[0] }); assert.equal(f.check().claim, 'incomplete');
});

test('material Use: pending original HTTP reference is metadata, not a published active link', () => {
  const f = fixture(); f.m.contentState = 'draft'; f.use.state = 'observed';
  f.use.targetKind = 'external'; f.use.targetId = f.use.originalHref = 'http://other.invalid/';
  assert.equal(f.check().claim, 'incomplete'); assert.equal(f.report().counts.materials.reviewedFullMainText, 4);
});

for (const [label, change] of [
  ['partial', c => { c.complete = false; }],
  ['nonboolean complete', c => { c.complete = 'true'; }],
  ['uncertain volume', c => { c.bodyAccounting = 'uncertain'; }],
  ['invented accounting', c => { c.bodyAccounting = 'invented'; }],
  ['pending decoding', c => { c.decodeState = 'pending'; }],
  ['redacted full text', c => { c.representation = 'redacted'; }],
]) test('material state: ' + label + ' capture is not reviewed source metadata', () => {
  const f = fixture(); change(f.registry.captures.find(c => c.id === f.m.captureIds[0]));
  assert.throws(f.check, /Material.capture/);
});

test('material state: redacted excerpt can remain explicitly incomplete, without inventing original bytes', () => {
  const f = fixture(), c = f.registry.captures.find(c => c.id === f.m.captureIds[0]);
  c.representation = 'redacted'; f.m.contentExtent = 'excerpt';
  assert.equal(f.report().counts.materials.reviewedExcerpts, 1); assert.equal(c.representation, 'redacted');
  assert.equal(f.check().claim, 'incomplete');
});

test('material state: blocked material with a recorded open issue is counted as unreviewed, never supplied', () => {
  const f = fixture(); f.registry.uses = []; f.m.contentState = 'blocked'; f.m.issueIds = ['discovery-pending'];
  assert.equal(f.report().blockers.unreviewedMaterials, 1); assert.equal(f.m.contentState, 'blocked');
});
