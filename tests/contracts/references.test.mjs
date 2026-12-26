import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readProjectFile, PROJECT_ROOT } from '../../tools/site/prepare.mjs';
import { reviewedFragment } from '../../tools/site/fragment.mjs';

const read = p => readProjectFile(PROJECT_ROOT, p), registry = JSON.parse(read('src/content/site/registry.json'));
const receipt = JSON.parse(read('src/content/site/reviewed-references.json'));
for (const proof of receipt.materials) test('reviewed reference page: ' + proof.id, () => {
  const m = registry.materials.find(m => m.id === proof.id); assert.ok(m);
  assert.equal(m.contentState, 'reviewed'); assert.equal(m.contentExtent, 'excerpt'); assert.ok(m.reviewEvidenceRefs.includes(receipt.reviewEvidenceRef)); read(receipt.reviewEvidenceRef);
  const bytes = read(m.bodyPath), html = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  assert.equal(createHash('sha256').update(bytes).digest('hex'), proof.bodySha256);
  const fragment = reviewedFragment(html, node => ({ href: node.attrs.href })); assert.equal(fragment.references.length, proof.uses);
  assert.ok(!/<h1\b|<form\b|<input\b|<textarea\b|<button\b|<script\b|<iframe\b|<img\b|href="(?:mailto|http):/.test(html));
  assert.ok(proof.audit.retainedSourceTextPreserved && Object.values(proof.fidelity).every(Boolean)); assert.equal(proof.audit.protocolAllowlistExpanded, false);
  assert.equal(proof.audit.inertMailReferences + proof.audit.inertHttpReferences, proof.inertReferences.length);
  for (const ref of proof.inertReferences) { assert.ok(fragment.ids.has(ref.contentId)); assert.equal(ref.activated, false); assert.equal(ref.targetVisible, true); assert.match(ref.renderedTextSha256, /^[a-f0-9]{64}$/); }
  for (const id of proof.audit.interfaceIds) assert.ok(fragment.ids.has(id));
  const capture = registry.captures.find(c => c.id === proof.captureId); assert.ok(m.captureIds.includes(capture.id)); assert.equal(capture.requestedUrl, proof.sourceUrl); assert.equal(capture.retrievedAt, proof.retrievedAt);
});

test('reference receipts: retained text, explicit omissions and targets accounted separately from active Uses', () => {
  assert.equal(receipt.materials.length, 5); assert.equal(receipt.sourceRequests, 0);
  assert.equal(receipt.materials.reduce((sum, p) => sum + p.audit.inertMailReferences, 0), 15);
  assert.equal(receipt.materials.reduce((sum, p) => sum + p.audit.inertHttpReferences, 0), 2);
  assert.equal(receipt.materials.reduce((sum, p) => sum + p.audit.omittedForms, 0), 1);
  assert.equal(receipt.materials.reduce((sum, p) => sum + p.audit.omittedImages, 0), 2);
  assert.equal(receipt.materials.reduce((sum, p) => sum + p.audit.omittedTables, 0), 3);
  const contacts = receipt.materials.find(p => p.id === 'reference-institute-contacts');
  assert.equal(contacts.audit.omissions[0].kind, 'form'); assert.equal(contacts.audit.omissions[0].sourceTagCounts.input, 4);
  assert.match(read(registry.materials.find(m => m.id === contacts.id).bodyPath).toString('utf8'), /отправка сообщений недоступна/);
  assert.ok(!registry.uses.some(u => /^(?:mailto|http):/.test(u.targetId)));
});

test('reference receipts: unnamed distinct document kept, not dropped, renamed by guess or fetched', () => {
  const p = receipt.materials.find(p => p.id === 'reference-education-education'), m = registry.materials.find(m => m.id === p.id);
  assert.equal(p.audit.interfaceNamedLinks, 1); assert.equal(p.audit.emptyDuplicateLinksRemoved, 0);
  const use = registry.uses.find(u => u.materialId === m.id && u.originalHref === '/files/courses_regul.pdf'); assert.ok(use);
  assert.equal(use.targetKind, 'external'); assert.equal(use.targetId, 'https://www.microbe.ru/files/courses_regul.pdf');
  assert.match(read(m.bodyPath).toString('utf8'), /Документ без подписи в источнике: courses_regul.pdf/);
  assert.equal(m.assetIds.length, 0);
});

test('reference receipts: contact variant not merged when snapshot/form resource differs', () => {
  assert.equal(receipt.aliases.length, 0); assert.equal(receipt.unmergedVariants.length, 1);
  const v = receipt.unmergedVariants[0], a = registry.addresses.find(a => a.id === v.addressId), issue = registry.issues.find(i => i.id === v.issueId);
  assert.equal(a.originalUrl, 'https://www.microbe.ru/main/contacts/'); assert.equal(a.materialId, null); assert.equal(a.aliasEvidence, null);
  assert.equal(issue.state, 'open'); assert.ok(a.issueIds.includes(issue.id)); assert.ok(registry.captures.some(c => c.addressId === a.id));
  assert.ok(registry.discovery.pendingIssueIds.includes(issue.id)); assert.ok(registry.discovery.frontierAddressIds.includes(a.id));
});

test('reference receipts: incomplete whole site, scheme gates remain closed and no false media-only page', () => {
  assert.equal(registry.snapshot.claim, 'incomplete'); assert.ok(registry.archives.every(a => a.boundaryState === 'open'));
  const media = registry.addresses.find(a => a.originalUrl === 'https://www.microbe.ru/main/covid19/'); assert.equal(media.materialId, null);
  for (const href of ['mailto:synthetic@example.test', 'http://example.test/']) assert.throws(() => reviewedFragment(`<a href="${href}">Label</a>`, () => ({ href })));
});
