import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { PROJECT_ROOT, assertRuntime } from './prepare.mjs';
import { readBoundedFile, safeRelativePath } from '../migration/files.mjs';
import { assertPagePath } from './render.mjs';
import { validateSections } from './sections.mjs';
import { validateArchives } from './archives.mjs';
import { validateAssets } from './assets.mjs';

const COLLECTIONS = ['sections', 'materials', 'addresses', 'captures', 'assets', 'archives', 'archivePages', 'archiveEntries', 'uses', 'issues', 'batches'];
const OBJECTS = { section: 'sections', material: 'materials', address: 'addresses', capture: 'captures', asset: 'assets',
  archive: 'archives', archivePage: 'archivePages', archiveEntry: 'archiveEntries', use: 'uses', batch: 'batches' };
const MATERIAL_FIELDS = 'id kind title sectionId targetPath bodyPath publishedAt sourceOrder primaryAddressId sourceAddressIds captureIds assetIds revisionLabel contentState contentExtent processingNotes reviewedAt reviewEvidenceRefs issueIds'.split(' ').sort();
const USE_FIELDS = 'id materialId targetId targetKind sourceCaptureId originalHref originalFragment targetFragment label contentId state'.split(' ').sort();
const REFERENCES = {
  sections: { parentId: 'sections?', landingMaterialId: 'materials?', sourceAddressIds: 'addresses[]', childrenOrder: 'sections[]', issueIds: 'issues[]' },
  materials: { sectionId: 'sections', primaryAddressId: 'addresses', sourceAddressIds: 'addresses[]', captureIds: 'captures[]', assetIds: 'assets[]', issueIds: 'issues[]' },
  addresses: { materialId: 'materials?', assetId: 'assets?', discoveredOnCaptureIds: 'captures[]', issueIds: 'issues[]' },
  captures: { addressId: 'addresses', batchId: 'batches?', discoveredAddressIds: 'addresses[]', issueIds: 'issues[]' },
  assets: { sourceAddressIds: 'addresses[]', captureId: 'captures?', uses: 'uses[]', issueIds: 'issues[]' },
  archives: { sectionId: 'sections', rootAddressIds: 'addresses[]', pageIds: 'archivePages[]', issueIds: 'issues[]' },
  archivePages: { archiveId: 'archives', materialId: 'materials', addressIds: 'addresses[]', entryIds: 'archiveEntries[]', paginationAddressIds: 'addresses[]', captureIds: 'captures[]' },
  archiveEntries: { archiveId: 'archives', pageId: 'archivePages', sourceAddressIds: 'addresses[]', targetMaterialId: 'materials?', issueIds: 'issues[]' },
  uses: { materialId: 'materials', sourceCaptureId: 'captures' },
  batches: { seedAddressIds: 'addresses[]' },
};

function record(value, label) {
  assert.ok(value !== null && typeof value === 'object' && !Array.isArray(value), label);
}
function text(value, label) {
  assert.ok(typeof value === 'string' && value.trim().length && value === value.trim(), label);
}
function choice(value, values, label) { assert.ok(values.includes(value), label); }
function strings(value, label) {
  assert.ok(Array.isArray(value), label);
  for (const item of value) text(item, label);
  assert.equal(new Set(value).size, value.length, `${label}: duplicate`);
}
function sameSet(actual, expected, label) {
  strings(actual, label);
  assert.deepEqual([...actual].sort(), [...expected].sort(), label);
}
function date(value, label) {
  text(value, label);
  assert.match(value, /^\d{4}-\d{2}-\d{2}(?:T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d))?$/, label);
  const day = value.slice(0, 10);
  const calendar = new Date(day + 'T00:00:00.000Z');
  assert.ok(Number.isFinite(calendar.valueOf()) && calendar.toISOString().slice(0, 10) === day && Number.isFinite(Date.parse(value)), label);
}
export { date as assertIsoDate };
function webUrl(value, label) {
  text(value, label);
  assert.ok(/^https?:\/\//i.test(value) && !/[\u0000-\u0020\\]/.test(value), label);
  const url = new URL(value);
  assert.ok(url.hostname && !url.username && !url.password, label);
  return url;
}
function evidencePath(value, label, prefix = null) {
  text(value, label);
  const path = value.split('#')[0];
  assert.match(path, /^(?:docs|specs|\.migration)\//, label);
  assert.ok(path.split('/').every((part) => /^[\w.-]+$/.test(part) && !['.', '..'].includes(part) && !part.endsWith('.')), label);
  if (prefix) assert.ok(path.startsWith(prefix), label);
  return path;
}

// T010–T012: структурное основание. Это НЕ полный валидатор материалов/выпуска T025/T038.
export function validateRegistry(data, { mode = 'release', readEvidence = null } = {}) {
  record(data, 'registry: object required');
  choice(mode, ['preview', 'release'], 'registry: mode');
  assert.deepEqual(Object.keys(data).sort(), ['schemaVersion', 'snapshot', 'discovery', ...COLLECTIONS].sort(), 'registry: missing or unknown fields');
  assert.equal(data.schemaVersion, 1, 'registry.schemaVersion');
  const maps = {};
  for (const name of COLLECTIONS) {
    assert.ok(Array.isArray(data[name]), `${name}: array required`);
    const map = new Map();
    for (const item of data[name]) {
      record(item, name);
      assert.match(item.id ?? '', /^[A-Za-z0-9][A-Za-z0-9_.:-]*$/, `${name}.id`);
      assert.ok(!map.has(item.id), `${name}.id: duplicate`);
      map.set(item.id, item);
    }
    maps[name] = map;
  }
  for (const name of ['sections', 'materials', 'addresses']) assert.ok(data[name].length, `${name}: nonempty foundation required`);
  function reference(value, target, label, nullable = false) {
    if (nullable && value === null) return;
    text(value, label);
    assert.ok(maps[target].has(value), `${label}: unknown reference`);
  }
  function refs(values, target, label) {
    strings(values, label);
    for (const value of values) reference(value, target, label);
  }
  for (const [collection, fields] of Object.entries(REFERENCES)) {
    for (const item of data[collection]) for (const [field, type] of Object.entries(fields)) {
      const target = type.replace(/\[\]|\?/g, '');
      if (type.endsWith('[]')) refs(item[field], target, `${collection}.${field} reference`);
      else reference(item[field], target, `${collection}.${field} reference`, type.endsWith('?'));
    }
  }
  validateSections(data);
  validateArchives(data);
  function evidence(value, label) {
    const path = evidencePath(value, label);
    if (readEvidence) assert.doesNotThrow(() => readEvidence(path), `${label}: unavailable evidence`);
  }
  function evidences(values, label) {
    strings(values, label);
    for (const value of values) evidence(value, label);
  }
  const snapshot = data.snapshot;
  record(snapshot, 'Snapshot');
  text(snapshot.id, 'Snapshot.id');
  choice(snapshot.mode, ['preview', 'release'], 'Snapshot.mode');
  choice(snapshot.discoveryState, ['open', 'closed', 'blocked'], 'Snapshot.discoveryState');
  assert.equal(snapshot.claim, 'incomplete', 'Snapshot.claim: foundation cannot establish completeness');
  sameSet(snapshot.sourceOrigins, ['https://www.microbe.ru'], 'Snapshot.sourceOrigins: expansion requires a separate decision');
  evidence(snapshot.specVersionRef, 'Snapshot.specVersionRef evidence');
  date(snapshot.reviewedAt, 'Snapshot.reviewedAt');
  if (snapshot.cutoffAt === null) {
    assert.equal(snapshot.cutoffApprovalRef, null, 'Snapshot.cutoffApprovalRef');
    assert.notEqual(snapshot.mode, 'release', 'Snapshot.cutoffAt: release requires an approved cutoff');
  } else {
    date(snapshot.cutoffAt, 'Snapshot.cutoffAt');
    evidence(snapshot.cutoffApprovalRef, 'Snapshot.cutoffApprovalRef evidence');
  }
  for (const issue of data.issues) {
    text(issue.reason, 'Issue.reason'); text(issue.decisionOwnerRole, 'Issue.decisionOwnerRole'); text(issue.scopeImpact, 'Issue.scopeImpact');
    if (issue.objectKind === 'snapshot') assert.equal(issue.objectId, snapshot.id, 'Issue.object: unknown snapshot');
    else {
      assert.ok(Object.hasOwn(OBJECTS, issue.objectKind), 'Issue.objectKind');
      reference(issue.objectId, OBJECTS[issue.objectKind], 'Issue.object');
    }
    choice(issue.state, ['open', 'resolved', 'excluded-approved'], 'Issue.state');
    evidences(issue.evidenceRefs, 'Issue.evidenceRefs evidence');
    if (issue.state === 'open') {
      assert.equal(issue.decisionRef, null, 'Issue.decisionRef');
      assert.equal(issue.resolvedAt, null, 'Issue.resolvedAt');
    } else {
      evidence(issue.decisionRef, 'Issue.decisionRef evidence');
      date(issue.resolvedAt, 'Issue.resolvedAt');
    }
  }
  const hasOpenIssue = (ids, kind, id) => ids.some((key) => {
    const issue = maps.issues.get(key);
    return issue?.state === 'open' && issue.objectKind === kind && issue.objectId === id;
  });
  const seenUrls = new Set();
  for (const address of data.addresses) {
    webUrl(address.originalUrl, 'Address.originalUrl');
    assert.ok(!seenUrls.has(address.originalUrl), 'Address.originalUrl: duplicate exact URL');
    seenUrls.add(address.originalUrl); // Никакой нормализации /main/, параметров, слешей или фрагментов.
    choice(address.relation, ['primary', 'alias', 'list', 'file', 'external', 'service', 'unresolved'], 'Address.relation');
    choice(address.classificationState, ['observed', 'reviewed'], 'Address.classificationState');
    choice(address.inclusion, ['included', 'external-reference', 'excluded-approved', 'undecided'], 'Address.inclusion');
    if (address.classificationState === 'reviewed') assert.notEqual(address.relation, 'unresolved', 'Address.classificationState');
    if (address.inclusion === 'included') assert.ok(snapshot.sourceOrigins.includes(new URL(address.originalUrl).origin), 'Address.inclusion: outside approved origins');
    if (address.inclusion === 'external-reference') assert.ok(!snapshot.sourceOrigins.includes(new URL(address.originalUrl).origin) && address.relation === 'external', 'Address.inclusion: internal address cannot be hidden as external');
    if (address.inclusion === 'excluded-approved') evidence(address.decisionRef, 'Address.decisionRef evidence');
    if (address.relation === 'alias') assert.ok(address.aliasEvidence && address.materialId, 'Address.aliasEvidence: required before merging');
    record(address.fragmentMap, 'Address.fragmentMap');
    for (const value of Object.values(address.fragmentMap)) text(value, 'Address.fragmentMap');
    assert.ok(Array.isArray(address.observations) && (address.observations.length || address.discoveredOnCaptureIds.length), 'Address.observations: provenance required');
    for (const observation of address.observations) {
      record(observation, 'Address.observation');
      choice(observation.kind, ['read', 'link'], 'Address.observation.kind');
      webUrl(observation.sourceUrl, 'Address.observation.sourceUrl');
      date(observation.retrievedAt, 'Address.observation.retrievedAt');
      evidence(observation.evidenceRef, 'Address.observation.evidenceRef evidence');
      if (observation.kind === 'read') assert.equal(observation.sourceUrl, address.originalUrl, 'Address.observation: read URL mismatch');
    }
  }
  const targets = new Set();
  for (const material of data.materials) {
    assert.deepEqual(Object.keys(material).sort(), MATERIAL_FIELDS, 'Material: missing or unknown fields');
    text(material.title, 'Material.title');
    assert.ok(!/[\u0000-\u001f\u007f-\u009f]/.test(material.title), 'Material.title: control character');
    choice(material.kind, ['home', 'section', 'article', 'archive', 'reference'], 'Material.kind');
    choice(material.contentState, ['metadata-only', 'draft', 'reviewed', 'blocked'], 'Material.contentState');
    choice(material.contentExtent, ['full', 'excerpt'], 'Material.contentExtent');
    if (material.publishedAt !== null) date(material.publishedAt, 'Material.publishedAt');
    assert.ok(material.sourceOrder === null || (Number.isSafeInteger(material.sourceOrder) && material.sourceOrder >= 0), 'Material.sourceOrder');
    if (material.revisionLabel !== null) text(material.revisionLabel, 'Material.revisionLabel');
    assert.equal(typeof material.processingNotes, 'string', 'Material.processingNotes');
    if (material.reviewedAt !== null) date(material.reviewedAt, 'Material.reviewedAt');
    evidences(material.reviewEvidenceRefs, 'Material.reviewEvidenceRefs evidence');
    assert.ok(material.sourceAddressIds.includes(material.primaryAddressId), 'Material.primaryAddressId: primary address must be in sourceAddressIds');
    try { assertPagePath(material.targetPath); } catch { assert.fail('Material.targetPath: unsafe path'); }
    assert.ok(!targets.has(material.targetPath.toLowerCase()), 'Material.targetPath: duplicate');
    targets.add(material.targetPath.toLowerCase());
    const primary = maps.addresses.get(material.primaryAddressId);
    assert.ok(primary.relation === 'primary' && primary.materialId === material.id && primary.assetId === null, 'Material.primaryAddressId: exact primary ownership required');
    if (material.bodyPath !== null) {
      try { safeRelativePath(material.bodyPath); } catch { assert.fail('Material.bodyPath: unsafe path'); }
      assert.ok(material.bodyPath.startsWith('src/content/site/bodies/') && material.bodyPath.endsWith('.html'), 'Material.bodyPath: canonical fragment path required');
    }
    if (material.contentState === 'metadata-only') assert.equal(material.bodyPath, null, 'Material.bodyPath: metadata-only cannot supply a body');
    if (material.contentState === 'blocked') assert.ok(material.issueIds.some(id => maps.issues.get(id).state === 'open'), 'Material: blocked state requires a recorded open issue');
    if (material.contentState === 'reviewed') {
      assert.ok(material.bodyPath !== null, 'Material.bodyPath: reviewed body required');
      assert.ok(material.reviewedAt !== null && material.reviewEvidenceRefs.length, 'Material.review: date and evidence required');
      assert.ok(!material.issueIds.some(id => maps.issues.get(id).state === 'open'), 'Material: reviewed material has an open issue');
      const captures = material.captureIds.map(id => maps.captures.get(id));
      assert.ok(captures.length && captures.some(c => c.addressId === material.primaryAddressId), 'Material.captureIds: primary source capture required');
      assert.ok(captures.every(c => c.transportState === 'received' && c.httpStatus === 200 && c.decodeState === 'decoded' &&
        (c.complete === undefined || c.complete === true) && (c.bodyAccounting === undefined || c.bodyAccounting === 'exact') &&
        (c.representation !== 'redacted' || material.contentExtent === 'excerpt') &&
        !c.issueIds.some(id => maps.issues.get(id)?.state === 'open')), 'Material.captureIds: reviewed source capture required');
    }
  }
  const verified = new Set(), missingEvidenceIds = [];
  for (const capture of data.captures) {
    // У старой точечной UTF-8 копии нет позднейшего Batch-контракта. Не выдумываем
    // бюджет/согласие/точное время: null допустим ТОЛЬКО с проверяемой локальной записью.
    const historicalPoint = capture.provenanceKind === 'historical-local-point';
    assert.ok(capture.provenanceKind === undefined || historicalPoint, 'Capture.provenanceKind');
    if (historicalPoint) {
      assert.equal(capture.batchId, null, 'Capture: historical point is not a fabricated Batch');
      assert.equal(capture.representation, 'browser-decoded-utf8', 'Capture: historical decoded representation');
      assert.equal(capture.retrievedAtPrecision, 'day', 'Capture: historical day precision');
      assert.match(capture.retrievedAt, /^\d{4}-\d{2}-\d{2}$/, 'Capture: no invented historical time');
      assert.match(capture.sourceRecordRef ?? '', /^\.migration\/point-imports\/[\w-]+\/metadata\.json$/, 'Capture: historical source record');
      evidence(capture.sourceRecordRef, 'Capture.sourceRecordRef evidence');
      assert.equal(capture.localEvidencePath, capture.sourceRecordRef.replace(/metadata\.json$/, 'source.utf8.html'), 'Capture: historical source path');
      if (readEvidence) {
        const bytes = readEvidence(capture.sourceRecordRef);
        assert.ok(Buffer.isBuffer(bytes) && bytes.length <= 65536, 'Capture: bounded historical record');
        const source = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
        assert.ok(source.schemaVersion === 1 && source.recordKind === 'browser-decoded-local-copy' &&
          source.originalSourceBytesAvailable === false && source.retrievalTimeHashAvailable === false, 'Capture: historical representation limits');
        for (const field of ['requestedUrl', 'finalUrl', 'retrievedAt', 'retrievedAtPrecision', 'httpStatus', 'contentType', 'declaredCharset', 'representation', 'localEvidencePath', 'evidenceSize', 'evidenceSha256']) {
          assert.equal(capture[field], source[field], 'Capture: historical source record mismatch');
        }
        evidence(source.approvalRef, 'Capture: historical copy approval evidence');
        evidence(source.retrievalEvidenceRef, 'Capture: historical retrieval evidence');
      }
    } else assert.ok(capture.batchId !== null, 'Capture: Batch required except documented historical local point');
    webUrl(capture.requestedUrl, 'Capture.requestedUrl'); webUrl(capture.finalUrl, 'Capture.finalUrl');
    assert.equal(capture.requestedUrl, maps.addresses.get(capture.addressId).originalUrl, 'Capture.addressId: requested URL mismatch');
    date(capture.retrievedAt, 'Capture.retrievedAt');
    assert.ok(Number.isInteger(capture.httpStatus) && capture.httpStatus >= 100 && capture.httpStatus <= 599, 'Capture.httpStatus');
    text(capture.contentType, 'Capture.contentType');
    if (capture.declaredCharset !== null) text(capture.declaredCharset, 'Capture.declaredCharset');
    choice(capture.representation, ['http-decoded-bytes', 'browser-decoded-utf8', 'redacted'], 'Capture.representation');
    const path = evidencePath(capture.localEvidencePath, 'Capture.localEvidencePath evidence', historicalPoint ? '.migration/point-imports/' : '.migration/snapshots/');
    assert.ok(Number.isSafeInteger(capture.evidenceSize) && capture.evidenceSize >= 0, 'Capture.evidenceSize');
    assert.match(capture.evidenceSha256, /^[a-f0-9]{64}$/, 'Capture.evidenceSha256');
    text(capture.readMethod, 'Capture.readMethod'); text(capture.verificationScope, 'Capture.verificationScope');
    choice(capture.transportState, ['received', 'failed', 'blocked'], 'Capture.transportState');
    choice(capture.decodeState, ['decoded', 'pending', 'failed'], 'Capture.decodeState');
    choice(capture.linkExtractionState, ['pending', 'reviewed'], 'Capture.linkExtractionState');
    let bytes = null;
    if (readEvidence) {
      try { bytes = readEvidence(path); } catch { /* Отсутствие требует явной проблемы, не fetch. */ }
    }
    if (bytes === null) {
      assert.ok(hasOpenIssue(capture.issueIds, 'capture', capture.id), 'Capture: missing evidence requires an open issue');
      missingEvidenceIds.push(capture.id);
    } else {
      assert.ok(Buffer.isBuffer(bytes), 'Capture evidence: bytes required');
      assert.equal(bytes.length, capture.evidenceSize, 'Capture evidence: size mismatch');
      assert.equal(createHash('sha256').update(bytes).digest('hex'), capture.evidenceSha256, 'Capture evidence: hash mismatch');
      verified.add(capture.id);
    }
    if (capture.transportState !== 'received' || capture.decodeState === 'failed' || capture.httpStatus >= 400) {
      assert.ok(hasOpenIssue(capture.issueIds, 'capture', capture.id), 'Capture: unsuccessful state requires an open issue');
    }
    for (const id of capture.discoveredAddressIds) assert.ok(maps.addresses.get(id).discoveredOnCaptureIds.includes(capture.id), 'Capture.discoveredAddressIds: asymmetric discovered reference');
  }
  for (const address of data.addresses) for (const id of address.discoveredOnCaptureIds) {
    assert.ok(maps.captures.get(id).discoveredAddressIds.includes(address.id), 'Address.discoveredOnCaptureIds: asymmetric discovered reference');
  }
  for (const address of data.addresses.filter(a => a.relation === 'alias')) {
    const proof = address.aliasEvidence, material = maps.materials.get(address.materialId);
    record(proof, 'Address.aliasEvidence');
    assert.equal(proof.method, 'identical-snapshot-and-resolved-material-references', 'Address.aliasEvidence: unsupported proof method');
    const primary = maps.captures.get(proof.canonicalCaptureId), alias = maps.captures.get(proof.aliasCaptureId);
    assert.ok(primary && alias && primary.id !== alias.id && primary.addressId === material.primaryAddressId && alias.addressId === address.id,
      'Address.aliasEvidence: two exact source captures required');
    assert.ok(material.sourceAddressIds.includes(address.id) && material.captureIds.includes(primary.id) && material.captureIds.includes(alias.id),
      'Address.aliasEvidence: sources must belong to material');
    assert.ok([primary, alias].every(c => c.transportState === 'received' && c.httpStatus === 200 && c.decodeState === 'decoded' && c.representation === 'http-decoded-bytes'),
      'Address.aliasEvidence: successful original byte snapshots required');
    assert.ok(proof.snapshotSha256 === primary.evidenceSha256 && proof.snapshotSha256 === alias.evidenceSha256 && primary.evidenceSize === alias.evidenceSize,
      'Address.aliasEvidence: snapshot bytes/hash must agree');
    assert.match(proof.resolvedReferencesSha256 ?? '', /^[a-f0-9]{64}$/, 'Address.aliasEvidence: resolved references proof required');
    assert.ok(Number.isSafeInteger(proof.resolvedReferenceCount) && proof.resolvedReferenceCount >= 0, 'Address.aliasEvidence: resolved reference count');
    evidence(proof.reviewEvidenceRef, 'Address.aliasEvidence: review evidence');
    if (readEvidence) assert.ok(verified.has(primary.id) && verified.has(alias.id), 'Address.aliasEvidence: both saved byte snapshots must be available');
  }
  for (const material of data.materials) for (const id of material.captureIds) {
    assert.ok(material.sourceAddressIds.includes(maps.captures.get(id).addressId), 'Material.captureIds: capture outside material sources');
  }
  for (const use of data.uses) {
    choice(use.targetKind, ['material', 'asset', 'external'], 'Use.targetKind');
    if (use.targetKind === 'external') webUrl(use.targetId, 'Use.targetId');
    else reference(use.targetId, use.targetKind === 'material' ? 'materials' : 'assets', 'Use.targetId');
  }
  const assetChecks = validateAssets(data, { readEvidence });
  const contentIds = new Map();
  for (const use of data.uses) {
    assert.deepEqual(Object.keys(use).sort(), USE_FIELDS, 'Use: missing or unknown fields');
    choice(use.state, ['observed', 'resolved', 'verified', 'blocked'], 'Use.state');
    text(use.label, 'Use.label');
    assert.ok(!/[\u0000-\u001f\u007f-\u009f]/.test(use.label), 'Use.label: control character');
    text(use.contentId, 'Use.contentId');
    assert.ok(!/[\s"'<>`=]/u.test(use.contentId), 'Use.contentId: invalid page ID');
    if (!contentIds.has(use.materialId)) contentIds.set(use.materialId, new Set());
    const ids = contentIds.get(use.materialId);
    assert.ok(!ids.has(use.contentId), 'Use.contentId: duplicate within material'); ids.add(use.contentId);
    const material = maps.materials.get(use.materialId), source = maps.captures.get(use.sourceCaptureId);
    assert.ok(material.captureIds.includes(source.id), 'Use: source capture outside material');
    text(use.originalHref, 'Use.originalHref');
    assert.ok(!/[\u0000-\u0020\\]/.test(use.originalHref), 'Use.originalHref: invalid original URL');
    let original;
    try { original = webUrl(new URL(use.originalHref, source.finalUrl).href, 'Use.originalHref'); }
    catch { assert.fail('Use.originalHref: public HTTP(S) original required'); }
    assert.equal(use.originalFragment, original.hash.slice(1) || null, 'Use.originalFragment: exact source fragment required');
    if (use.targetFragment !== null) {
      text(use.targetFragment, 'Use.targetFragment');
      assert.ok(!/[\s"'<>`=\u0000-\u001f\u007f-\u009f]/u.test(use.targetFragment), 'Use.targetFragment: invalid local ID');
    }
    const ready = material.contentState === 'reviewed' || use.state === 'verified';
    if (material.contentState === 'reviewed') assert.equal(use.state, 'verified', 'Use: reviewed material requires verified links');
    if (use.targetKind === 'external') {
      assert.equal(use.targetId, original.href, 'Use: exact external target required');
      assert.equal(use.targetFragment, null, 'Use.targetFragment: no invented local external anchor');
      if (ready) assert.equal(original.protocol, 'https:', 'Use: ready external link requires HTTPS');
    } else if (use.targetKind === 'material' && ready) {
      const target = maps.materials.get(use.targetId);
      assert.equal(target.contentState, 'reviewed', 'Use: verified target material must be reviewed');
      original.hash = '';
      assert.ok(target.sourceAddressIds.some(id => maps.addresses.get(id).originalUrl === original.href), 'Use: original address does not belong to target material');
      assert.ok(use.originalFragment === null || use.targetFragment !== null, 'Use.targetFragment: original anchor cannot be discarded');
    }
  }
  const discovery = data.discovery;
  record(discovery, 'Discovery');
  refs(discovery.seedAddressIds, 'addresses', 'Discovery.seedAddressIds reference');
  assert.ok(discovery.seedAddressIds.length, 'Discovery.seedAddressIds: nonempty seed set required');
  refs(discovery.visitedCaptureIds, 'captures', 'Discovery.visitedCaptureIds reference');
  refs(discovery.frontierAddressIds, 'addresses', 'Discovery.frontierAddressIds reference');
  refs(discovery.classifiedAddressIds, 'addresses', 'Discovery.classifiedAddressIds reference');
  refs(discovery.closedArchiveIds, 'archives', 'Discovery.closedArchiveIds reference');
  refs(discovery.pendingIssueIds, 'issues', 'Discovery.pendingIssueIds reference');
  evidences(discovery.boundaryEvidenceRefs, 'Discovery.boundaryEvidenceRefs evidence');
  const inspected = new Set(data.captures.filter((c) => verified.has(c.id) && c.transportState === 'received' &&
    c.httpStatus >= 200 && c.httpStatus < 300 && c.decodeState === 'decoded' && c.linkExtractionState === 'reviewed').map((c) => c.addressId));
  sameSet(discovery.frontierAddressIds, data.addresses.filter((a) => ['included', 'undecided'].includes(a.inclusion) &&
    (a.classificationState !== 'reviewed' || !inspected.has(a.id))).map((a) => a.id), 'Discovery.frontierAddressIds: recomputed frontier');
  sameSet(discovery.visitedCaptureIds, data.captures.filter((c) => c.transportState === 'received').map((c) => c.id), 'Discovery.visitedCaptureIds');
  sameSet(discovery.classifiedAddressIds, data.addresses.filter((a) => a.classificationState === 'reviewed').map((a) => a.id), 'Discovery.classifiedAddressIds');
  sameSet(discovery.pendingIssueIds, data.issues.filter((i) => i.state === 'open').map((i) => i.id), 'Discovery.pendingIssueIds');
  const closedArchives = data.archives.filter((a) => a.boundaryState === 'reviewed');
  for (const archive of closedArchives) {
    assert.ok(archive.boundaryEvidenceRefs?.length && archive.pageIds.length && readEvidence, 'Archive: closed boundary requires evidence and pages');
    evidences(archive.boundaryEvidenceRefs, 'Archive.boundaryEvidenceRefs evidence');
  }
  sameSet(discovery.closedArchiveIds, closedArchives.map((a) => a.id), 'Discovery.closedArchiveIds');
  if (snapshot.discoveryState === 'closed') {
    assert.ok(discovery.frontierAddressIds.length === 0 && discovery.boundaryEvidenceRefs.length && readEvidence &&
      data.archives.length === closedArchives.length, 'Discovery: closed requires proven boundaries and empty frontier');
  }
  // Пока T025/T029/T033/T038 не реализованы, ни набор флагов, ни cutoff не разрешают release.
  assert.ok(mode === 'preview', 'release: full registry/content/archive/file checks are not implemented yet (T038)');
  assert.ok(snapshot.mode === 'preview', 'release: a foundation registry cannot declare a release snapshot');
  return { stage: 'foundation', mode, claim: 'incomplete', evidenceFilesChecked: Boolean(readEvidence),
    counts: Object.fromEntries(COLLECTIONS.map((name) => [name, data[name].length])),
    frontier: discovery.frontierAddressIds.length, openIssues: discovery.pendingIssueIds.length,
    verifiedCaptures: verified.size, missingEvidenceIds, assetChecks };
}

export function parseCheckArgs(args) {
  assert.ok(args.length <= 1 && (args.length === 0 || ['--mode=preview', '--mode=release'].includes(args[0])), 'check arguments: use --mode=preview or --mode=release');
  return args.length ? args[0].slice('--mode='.length) : 'release';
}

if (import.meta.main) {
  try {
    assertRuntime();
    const mode = parseCheckArgs(process.argv.slice(2));
    const read = path => readBoundedFile(PROJECT_ROOT, path, 32 * 1024 * 1024);
    const data = JSON.parse(read('src/content/site/registry.json').toString('utf8'));
    console.log(JSON.stringify(validateRegistry(data, { mode, readEvidence: read }), null, 2));
  } catch (error) {
    console.error(`Registry check failed: ${error.message}`);
    process.exitCode = 1;
  }
}
