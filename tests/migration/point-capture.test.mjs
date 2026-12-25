import test from 'node:test';
import assert from 'node:assert/strict';
import { registryFixture } from './registry-fixture.mjs';
import { validateRegistry } from '../../tools/site/check.mjs';
import { prepareRegistrySite } from '../../tools/site/prepare-registry.mjs';
import { readBoundedFile } from '../../tools/migration/files.mjs';

function fixture() {
  const f = registryFixture();
  const capture = f.registry.captures[0];
  const bytes = readBoundedFile(f.projectRoot, capture.localEvidencePath, 1024 * 1024);
  Object.assign(capture, { batchId: null, provenanceKind: 'historical-local-point',
    sourceRecordRef: '.migration/point-imports/synthetic-point/metadata.json',
    retrievedAtPrecision: 'day', retrievedAt: '2026-12-24', representation: 'browser-decoded-utf8',
    localEvidencePath: '.migration/point-imports/synthetic-point/source.utf8.html' });
  const metadata = { schemaVersion: 1, recordKind: 'browser-decoded-local-copy',
    requestedUrl: capture.requestedUrl, finalUrl: capture.finalUrl, retrievedAt: capture.retrievedAt,
    retrievedAtPrecision: 'day', httpStatus: 200, contentType: capture.contentType, declaredCharset: capture.declaredCharset,
    representation: capture.representation, localEvidencePath: capture.localEvidencePath,
    evidenceSize: bytes.length, evidenceSha256: f.hash(bytes), originalSourceBytesAvailable: false,
    retrievalTimeHashAvailable: false, approvalRef: 'docs/validation/synthetic-review.md',
    retrievalEvidenceRef: 'docs/validation/synthetic-review.md' };
  f.write(capture.localEvidencePath, bytes);
  const recordPath = capture.sourceRecordRef;
  const save = () => { f.write(recordPath, JSON.stringify(metadata)); f.save(); };
  const check = () => validateRegistry(f.registry, { mode: 'preview', readEvidence: p => readBoundedFile(f.projectRoot, p, 1024 * 1024) });
  return { ...f, capture, metadata, savePoint: save, check };
}

test('historical point: existing decoded bytes/day provenance, no fabricated Batch or precision; reviewed preview accepts it', () => {
  const f = fixture(); f.savePoint();
  assert.equal(f.check().verifiedCaptures, 5);
  assert.equal(prepareRegistrySite({ projectRoot: f.projectRoot, mode: 'preview' }).pages.length, 5);
  assert.equal(f.capture.batchId, null); assert.equal(f.capture.retrievedAt, '2026-12-24');
  assert.throws(() => validateRegistry(f.registry, { mode: 'release', readEvidence: p => readBoundedFile(f.projectRoot, p, 1024 * 1024) }), /release/);
});

for (const [label, change] of [
  ['ordinary null batch', f => { delete f.capture.provenanceKind; }],
  ['unknown provenance', f => { f.capture.provenanceKind = 'permission-to-download'; }],
  ['invented Batch', f => { f.capture.batchId = 'batch-01'; }],
  ['invented exact time', f => { f.capture.retrievedAt = '2026-12-24T12:00:00Z'; }],
  ['claimed original bytes', f => { f.capture.representation = 'http-decoded-bytes'; }],
  ['foreign metadata path', f => { f.capture.sourceRecordRef = 'docs/validation/synthetic-review.md'; }],
  ['record URL mismatch', f => { f.metadata.finalUrl += 'other/'; }],
  ['record hash mismatch', f => { f.metadata.evidenceSha256 = '0'.repeat(64); }],
  ['record original bytes claim', f => { f.metadata.originalSourceBytesAvailable = true; }],
  ['record precision mismatch', f => { f.metadata.retrievedAtPrecision = 'second'; }],
  ['record proof missing', f => { f.metadata.approvalRef = 'docs/missing.md'; }],
]) test(`historical point refuses ${label}`, () => {
  const f = fixture(); change(f); f.savePoint(); assert.throws(f.check);
});
