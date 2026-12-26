import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, existsSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { registryFixture } from './registry-fixture.mjs';
import { validateAssets } from '../../tools/site/assets.mjs';
import { validateRegistry } from '../../tools/site/check.mjs';
import { prepareRegistry } from '../../tools/site/prepare.mjs';

const reader = f => path => readFileSync(join(f.projectRoot, path));
function fixture(options) {
  const f = registryFixture(), a = f.addAsset(options);
  return { ...f, ...a, check: () => validateAssets(f.registry, { readEvidence: reader(f) }) };
}

test('Assets: byte-equal allowed original document, immutable registry and no automatic approval', () => {
  const f = fixture(), before = JSON.stringify(f.registry), r = f.check();
  assert.equal(r.records, 2); assert.equal(r.byteChecked, 1); assert.equal(r.uncheckedVerified, 0); assert.equal(r.notVerified, 1);
  assert.equal(JSON.stringify(f.registry), before); assert.ok(!JSON.stringify(r).includes('localEvidencePath'));
  assert.ok(!JSON.stringify(r).includes('Synthetic local asset')); assert.ok(!existsSync(join(f.projectRoot, '.generated/site')));
});

test('Assets: metadata-only check never claims bytes checked', () => {
  const f = fixture(), r = validateAssets(f.registry); assert.equal(r.byteChecked, 0); assert.equal(r.uncheckedVerified, 1);
});

test('Assets: pending blocked file remains absent, neither read nor promoted', () => {
  const f = registryFixture(); let calls = 0;
  const r = validateAssets(f.registry, { readEvidence: () => { calls++; throw Error('should not read'); } });
  assert.equal(calls, 0); assert.equal(r.notVerified, 1); assert.equal(r.byteChecked, 0);
  assert.equal(f.registry.assets[0].captureId, null); assert.equal(f.registry.assets[0].approvedPath, null);
});

test('Assets: captured is not verified, approved or supplied automatically', () => {
  const f = fixture(); f.asset.transferState = 'captured'; f.asset.rightsState = 'pending';
  f.asset.approvedPath = null; f.asset.documentTargetPath = null; f.asset.byteSize = null; f.asset.sha256 = null;
  f.registry.materials[0].assetIds = []; f.registry.uses = f.registry.uses.filter(u => u.id !== f.use.id); f.asset.uses = [];
  const r = f.check(); assert.equal(r.byteChecked, 0); assert.equal(r.notVerified, 2);
});

test('Assets: image and decorative alternative are explicit, not inferred', () => {
  const f = fixture({ id: 'synthetic-image', image: true }); assert.equal(f.check().byteChecked, 1);
  f.asset.decorative = true; f.asset.alt = ''; assert.equal(f.check().byteChecked, 1);
});

for (const [label, change] of [
  ['unknown field', f => { f.asset.automaticApproval = true; }],
  ['unknown kind', f => { f.asset.kind = 'automatic'; }],
  ['unknown rights', f => { f.asset.rightsState = 'public-means-allowed'; }],
  ['unknown transfer state', f => { f.asset.transferState = 'complete'; }],
  ['blank title', f => { f.asset.title = ' '; }],
  ['missing format', f => { f.asset.format = ''; }],
  ['blank revision label', f => { f.asset.revisionLabel = ''; }],
  ['empty sources', f => { f.asset.sourceAddressIds = []; }],
  ['unrelated address', f => { f.asset.sourceAddressIds = [f.registry.addresses[0].id]; }],
  ['missing source capture', f => { f.asset.captureId = null; }],
  ['source belongs to another file', f => { f.asset.captureId = f.registry.materials[0].captureIds[0]; }],
  ['unconfirmed rights', f => { f.asset.rightsState = 'pending'; }],
  ['blocked rights', f => { f.asset.rightsState = 'blocked'; }],
  ['unsafe package', f => { f.asset.kind = 'package'; }],
  ['unsupported media', f => { f.asset.kind = 'media'; }],
  ['unreviewed SVG', f => { f.asset.format = 'svg'; }],
  ['missing approved path', f => { f.asset.approvedPath = null; }],
  ['external approved path', f => { f.asset.approvedPath = 'https://other.invalid/file.pdf'; }],
  ['path traversal', f => { f.asset.approvedPath = 'src/content/site/assets/../file.pdf'; }],
  ['another asset directory', f => { f.asset.approvedPath = 'src/content/site/assets/other/file.pdf'; }],
  ['wrong approved extension', f => { f.asset.approvedPath = f.asset.approvedPath.replace('.pdf', '.html'); }],
  ['missing target path', f => { f.asset.documentTargetPath = null; }],
  ['another target namespace', f => { f.asset.documentTargetPath = 'files/other/file.pdf'; }],
  ['wrong target extension', f => { f.asset.documentTargetPath = f.asset.documentTargetPath.replace('.pdf', '.html'); }],
  ['empty byte size', f => { f.asset.byteSize = 0; }],
  ['fractional size', f => { f.asset.byteSize = 1.5; }],
  ['wrong hash', f => { f.asset.sha256 = '0'.repeat(64); }],
  ['missing reciprocal use', f => { f.asset.uses = []; }],
  ['repeated use', f => { f.asset.uses.push(f.use.id); }],
  ['use omitted from material', f => { f.registry.materials[0].assetIds = []; }],
  ['wrong Use source', f => { f.use.sourceCaptureId = f.asset.captureId; }],
  ['wrong original target', f => { f.use.originalHref = '/different.pdf'; }],
  ['lost original fragment', f => { f.use.originalHref += '#page=2'; f.use.originalFragment = 'page=2'; }],
  ['unreviewed target fragment', f => { f.use.targetFragment = 'page=2'; }],
  ['source HTTP error', f => { f.registry.captures.find(c => c.id === f.asset.captureId).httpStatus = 404; }],
  ['partial source', f => { f.registry.captures.find(c => c.id === f.asset.captureId).complete = false; }],
  ['nonboolean complete flag', f => { f.registry.captures.find(c => c.id === f.asset.captureId).complete = 'yes'; }],
  ['unknown full source size', f => { f.registry.captures.find(c => c.id === f.asset.captureId).bodyAccounting = 'uncertain'; }],
  ['unknown accounting flag', f => { f.registry.captures.find(c => c.id === f.asset.captureId).bodyAccounting = 'invented'; }],
  ['decoded text instead of original bytes', f => { f.registry.captures.find(c => c.id === f.asset.captureId).representation = 'browser-decoded-utf8'; }],
  ['redacted instead of original bytes', f => { f.registry.captures.find(c => c.id === f.asset.captureId).representation = 'redacted'; }],
  ['HTML MIME instead of file', f => { f.registry.captures.find(c => c.id === f.asset.captureId).contentType = 'text/html'; }],
  ['open asset issue', f => { f.asset.issueIds = ['file-pending']; }],
]) test('Assets refuse ' + label, () => { const f = fixture(); change(f); assert.throws(f.check, /Asset|path|filesystem/); });

test('Assets: matching forged size/hash does not turn HTML bytes into a PDF', () => {
  const f = fixture(), bytes = Buffer.from('<!doctype html><title>not a PDF</title>');
  writeFileSync(join(f.projectRoot, f.asset.approvedPath), bytes);
  const c = f.registry.captures.find(c => c.id === f.asset.captureId); writeFileSync(join(f.projectRoot, c.localEvidencePath), bytes);
  f.asset.byteSize = c.evidenceSize = bytes.length; f.asset.sha256 = c.evidenceSha256 = f.hash(bytes);
  assert.throws(f.check, /Asset.*signature/);
});

test('Assets: differing local copy, missing copy and differing saved original all refuse', () => {
  for (const kind of ['copy', 'missing', 'original']) {
    const f = fixture(), c = f.registry.captures.find(c => c.id === f.asset.captureId);
    if (kind === 'missing') f.asset.approvedPath = `src/content/site/assets/${f.asset.id}/missing.pdf`;
    else writeFileSync(join(f.projectRoot, kind === 'copy' ? f.asset.approvedPath : c.localEvidencePath), Buffer.from('modified'));
    assert.throws(f.check);
  }
});

test('Assets: separately named revisions with equal bytes remain two records/files', () => {
  const f = fixture(), other = f.addAsset({ id: 'synthetic-revision-two' }); other.asset.revisionLabel = 'second revision';
  const r = f.check(); assert.equal(r.byteChecked, 2); assert.equal(f.registry.assets.length, 3);
  assert.notEqual(f.asset.documentTargetPath, other.asset.documentTargetPath); assert.deepEqual(f.bytes, other.bytes);
});

test('Assets: different captured revisions from the same exact URL remain separate and byte-bound', () => {
  const f = fixture(), other = f.addAsset({ id: 'synthetic-revision-two' }), shared = f.registry.addresses.find(a => a.id === f.asset.sourceAddressIds[0]);
  const old = f.registry.addresses.find(a => a.id === other.asset.sourceAddressIds[0]); old.assetId = null; old.relation = 'unresolved';
  other.asset.sourceAddressIds = [shared.id]; other.use.originalHref = shared.originalUrl; other.asset.revisionLabel = 'second captured revision';
  const cap = f.registry.captures.find(c => c.id === other.asset.captureId); cap.addressId = shared.id; cap.requestedUrl = cap.finalUrl = shared.originalUrl;
  const bytes = Buffer.concat([other.bytes, Buffer.from('% second synthetic revision\n')]);
  other.asset.byteSize = cap.evidenceSize = bytes.length; other.asset.sha256 = cap.evidenceSha256 = f.hash(bytes);
  writeFileSync(join(f.projectRoot, other.asset.approvedPath), bytes); writeFileSync(join(f.projectRoot, cap.localEvidencePath), bytes);
  assert.equal(f.check().byteChecked, 2); assert.notEqual(f.asset.sha256, other.asset.sha256);
  assert.notEqual(f.asset.captureId, other.asset.captureId); assert.notEqual(f.asset.documentTargetPath, other.asset.documentTargetPath);
  assert.equal(validateRegistry(f.registry, { mode: 'preview', readEvidence: reader(f) }).assetChecks.byteChecked, 2);
});

test('Assets: unsupported pending package is metadata only, never read or supplied', () => {
  const f = registryFixture(), a = f.registry.assets[0]; a.kind = 'package'; a.format = 'apk';
  let calls = 0; const result = validateAssets(f.registry, { readEvidence: () => { calls++; throw Error('no reads'); } });
  assert.equal(result.notVerified, 1); assert.equal(calls, 0); assert.equal(a.approvedPath, null);
});

test('Assets: local size limit rejects metadata before invoking any reader', () => {
  const f = fixture(); f.asset.byteSize = 32 * 1024 * 1024 + 1; let calls = 0;
  assert.throws(() => validateAssets(f.registry, { readEvidence: () => { calls++; throw Error('no reads'); } }), /Asset.*limit/); assert.equal(calls, 0);
});

test('Assets: source query secrets cannot be copied into an approved file record', () => {
  const f = fixture(), address = f.registry.addresses.find(a => a.id === f.asset.sourceAddressIds[0]), capture = f.registry.captures.find(c => c.id === f.asset.captureId);
  address.originalUrl += '?token=synthetic-secret'; capture.requestedUrl = capture.finalUrl = f.use.originalHref = address.originalUrl;
  assert.throws(f.check, /Asset.*public source URL/);
});

for (const [format, header] of [['pdf', '%PDF-1.4\n'], ['rtf', '{\\rtf1 '], ['doc', 'd0cf11e0a1b11ae1'], ['xls', 'd0cf11e0a1b11ae1'],
  ['docx', '504b0304'], ['xlsx', '504b0304'], ['odt', '504b0304'], ['ods', '504b0304'], ['jpg', 'ffd8ff'], ['jpeg', 'ffd8ff'], ['webp', 'RIFF1234WEBP']]) {
  test('Assets: supported ' + format + ' envelope check is not a full document parser or automatic rights approval', () => {
    const image = ['jpg', 'jpeg', 'webp'].includes(format), f = fixture({ id: 'synthetic-format', image });
    const bytes = /^[a-f0-9]+$/.test(header) ? Buffer.from(header, 'hex') : Buffer.from(header);
    const a = f.asset, c = f.registry.captures.find(c => c.id === a.captureId), address = f.registry.addresses.find(v => v.id === a.sourceAddressIds[0]);
    a.format = format; a.approvedPath = `src/content/site/assets/${a.id}/envelope.${format}`; a.documentTargetPath = image ? null : `files/${a.id}/envelope.${format}`;
    a.byteSize = c.evidenceSize = bytes.length; a.sha256 = c.evidenceSha256 = f.hash(bytes); c.contentType = 'application/octet-stream';
    address.originalUrl = c.requestedUrl = c.finalUrl = f.use.originalHref = `https://www.microbe.ru/envelope.${format}`;
    f.write(a.approvedPath, bytes); writeFileSync(join(f.projectRoot, c.localEvidencePath), bytes);
    assert.equal(f.check().byteChecked, 1); assert.equal(a.rightsState, 'allowed');
  });
}

test('Assets: case-colliding Windows paths and fake reuse of one file are not deduplicated', () => {
  const f = fixture(), other = f.addAsset({ id: 'synthetic-other' }), oldId = other.asset.id;
  other.asset.id = f.asset.id.toUpperCase(); other.use.targetId = other.asset.id;
  other.asset.approvedPath = f.asset.approvedPath.replace(f.asset.id, other.asset.id);
  other.asset.documentTargetPath = f.asset.documentTargetPath.replace(f.asset.id, other.asset.id);
  for (const id of other.asset.sourceAddressIds) f.registry.addresses.find(a => a.id === id).assetId = other.asset.id;
  f.registry.materials[0].assetIds = f.registry.materials[0].assetIds.map(id => id === oldId ? other.asset.id : id);
  assert.throws(f.check, /Asset.*case-collid/);
  other.asset.approvedPath = f.asset.approvedPath; assert.throws(f.check, /Asset/);
});

for (const [label, change] of [
  ['missing image alternative', f => { f.asset.alt = null; }],
  ['unlabelled meaningful image', f => { f.asset.alt = ''; }],
  ['decorative with meaningful alt', f => { f.asset.decorative = true; }],
  ['image given document destination', f => { f.asset.documentTargetPath = 'files/synthetic-image/pixel.png'; }],
]) test('Assets refuse ' + label, () => { const f = fixture({ id: 'synthetic-image', image: true }); change(f); assert.throws(f.check, /Asset/); });

test('Assets: registry check, not just build, refuses forged ready file metadata', () => {
  const f = fixture(); f.asset.byteSize++;
  assert.throws(() => validateRegistry(f.registry, { mode: 'preview', readEvidence: reader(f) }), /Asset/);
});

test('Assets: build preparation rejects symlink/junction input before staging', async () => {
  const f = fixture(), directory = `src/content/site/assets/${f.asset.id}`; f.asset.approvedPath = `${directory}/linked/synthetic.pdf`;
  symlinkSync(join(f.projectRoot, directory), join(f.projectRoot, directory, 'linked'), 'junction');
  writeFileSync(join(f.projectRoot, f.registry.materials[0].bodyPath), `<p>${f.tag}</p>`); f.save();
  await assert.rejects(() => prepareRegistry({ projectRoot: f.projectRoot, mode: 'preview' }), /symbolic link|Asset/);
  assert.ok(!existsSync(join(f.projectRoot, '.generated/site')));
});
