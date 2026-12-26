import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { posix } from 'node:path';
import { safeRelativePath } from '../migration/files.mjs';

const FIELDS = 'id kind title format sourceAddressIds captureId revisionLabel rightsState transferState approvedPath byteSize sha256 documentTargetPath alt decorative uses issueIds'.split(' ').sort();
const DOCUMENTS = Object.freeze(['pdf', 'doc', 'docx', 'odt', 'rtf', 'xls', 'xlsx', 'ods']);
const IMAGES = Object.freeze(['png', 'jpg', 'jpeg', 'webp']);
const MIME = Object.freeze({ pdf: ['application/pdf'], doc: ['application/msword'], docx: ['application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
  odt: ['application/vnd.oasis.opendocument.text'], rtf: ['application/rtf', 'text/rtf'], xls: ['application/vnd.ms-excel'],
  xlsx: ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'], ods: ['application/vnd.oasis.opendocument.spreadsheet'],
  png: ['image/png'], jpg: ['image/jpeg'], jpeg: ['image/jpeg'], webp: ['image/webp'] });
const named = value => typeof value === 'string' && value.trim() === value && value.length > 0 && !/[\u0000-\u001f\u007f-\u009f]/.test(value);
const strings = value => Array.isArray(value) && value.every(named) && new Set(value).size === value.length;
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const MAX_LOCAL_BYTES = 32 * 1024 * 1024;

export function isLocalAssetFormat(kind, format) {
  return typeof format === 'string' && (kind === 'document' ? DOCUMENTS : kind === 'image' ? IMAGES : []).includes(format.toLowerCase());
}

// Только элементарное отличие формата от HTML/очевидно другого файла. Это НЕ
// полный парсер PDF/Office/изображений, проверка макросов, malware или лицензии.
function signature(bytes, format) {
  const starts = (value, encoding = 'utf8') => bytes.subarray(0, Buffer.from(value, encoding).length).equals(Buffer.from(value, encoding));
  if (format === 'pdf') return starts('%PDF-');
  if (format === 'png') return starts('89504e470d0a1a0a', 'hex');
  if (format === 'jpg' || format === 'jpeg') return starts('ffd8ff', 'hex');
  if (format === 'webp') return starts('RIFF') && bytes.subarray(8, 12).equals(Buffer.from('WEBP'));
  if (format === 'rtf') return starts('{\\rtf');
  if (format === 'doc' || format === 'xls') return starts('d0cf11e0a1b11ae1', 'hex');
  return ['docx', 'xlsx', 'odt', 'ods'].includes(format) && starts('504b0304', 'hex');
}

// Офлайн-инварианты файлов по принятой модели. Не импортёр, не сетевой сборщик,
// не назначение allowed/verified и не доказательство полноты всех файлов сайта.
export function validateAssets(registry, { readEvidence = null } = {}) {
  assert.ok(readEvidence === null || typeof readEvidence === 'function', 'Asset: local reader required');
  const maps = {};
  for (const key of ['assets', 'addresses', 'captures', 'uses', 'materials', 'issues']) {
    assert.ok(Array.isArray(registry?.[key]), 'Asset: registry collections required');
    maps[key] = new Map(registry[key].map(v => [v.id, v]));
    assert.equal(maps[key].size, registry[key].length, 'Asset: duplicate registry ID');
  }
  const approvedPaths = new Set(), targets = new Set(); let byteChecked = 0, uncheckedVerified = 0, notVerified = 0;
  const open = ids => ids.some(id => maps.issues.get(id)?.state === 'open');
  const path = (value, prefix, format, occupied) => {
    safeRelativePath(value); assert.ok(value.startsWith(prefix), 'Asset: owned path namespace');
    assert.equal(posix.extname(value).slice(1).toLowerCase(), format, 'Asset: path extension mismatch');
    assert.ok(!occupied.has(value.toLowerCase()), 'Asset: case-colliding path'); occupied.add(value.toLowerCase());
  };
  for (const asset of registry.assets) {
    assert.ok(asset && typeof asset === 'object' && !Array.isArray(asset), 'Asset: record required');
    assert.deepEqual(Object.keys(asset).sort(), FIELDS, 'Asset: missing or unknown fields');
    assert.ok(named(asset.id) && named(asset.title) && named(asset.format), 'Asset: ID/title/format required');
    assert.ok(['document', 'image', 'package', 'media'].includes(asset.kind), 'Asset.kind');
    assert.ok(['pending', 'allowed', 'blocked'].includes(asset.rightsState), 'Asset.rightsState');
    assert.ok(['not-requested', 'captured', 'verified', 'blocked'].includes(asset.transferState), 'Asset.transferState');
    assert.ok(asset.revisionLabel === null || named(asset.revisionLabel), 'Asset.revisionLabel');
    assert.ok(strings(asset.sourceAddressIds) && asset.sourceAddressIds.length, 'Asset: exact sources required');
    for (const id of asset.sourceAddressIds) {
      const a = maps.addresses.get(id);
      const owner = a && maps.assets.get(a.assetId);
      // Один точный URL может отдавать разные редакции в разное время. Address
      // указывает одну запись, но не запрещает другой Asset с отдельным Capture.
      assert.ok(a && a.relation === 'file' && a.materialId === null && Array.isArray(owner?.sourceAddressIds) && owner.sourceAddressIds.includes(id), 'Asset: source address association');
      const url = new URL(a.originalUrl);
      assert.ok(['http:', 'https:'].includes(url.protocol) && !url.username && !url.password &&
        ![...url.searchParams.keys()].some(k => /^(?:password|passwd|secret|token|access_token|api_key|authorization)$/i.test(k)), 'Asset: public source URL without credentials/secrets required');
    }
    assert.ok(strings(asset.issueIds) && asset.issueIds.every(id => maps.issues.has(id)), 'Asset.issueIds');
    if (asset.transferState === 'blocked' || asset.rightsState === 'blocked') {
      assert.ok(asset.issueIds.some(id => { const i = maps.issues.get(id); return i.state === 'open' && i.objectKind === 'asset' && i.objectId === asset.id; }), 'Asset: blocked state requires its open issue');
    }
    assert.equal(typeof asset.decorative, 'boolean', 'Asset.decorative');
    assert.ok(asset.alt === null || typeof asset.alt === 'string', 'Asset.alt');
    if (asset.kind !== 'image') assert.ok(asset.alt === null && asset.decorative === false, 'Asset: image alternatives only for images');
    assert.ok((asset.byteSize === null && asset.sha256 === null) || (Number.isSafeInteger(asset.byteSize) && asset.byteSize > 0 && typeof asset.sha256 === 'string' && /^[a-f0-9]{64}$/.test(asset.sha256)), 'Asset: paired positive byte size and SHA256');
    assert.ok(asset.captureId === null || maps.captures.has(asset.captureId), 'Asset: source capture reference');
    if (asset.transferState === 'not-requested') assert.ok(asset.captureId === null && asset.approvedPath === null && asset.byteSize === null && asset.documentTargetPath === null, 'Asset: not-requested cannot claim saved bytes');
    if (['captured', 'verified'].includes(asset.transferState)) assert.ok(asset.captureId !== null, 'Asset: captured file requires its source');
    const format = asset.format.toLowerCase();
    if (asset.approvedPath !== null) {
      assert.ok(asset.transferState === 'verified' && asset.rightsState === 'allowed', 'Asset: approved copy requires verified allowed state');
      path(asset.approvedPath, `src/content/site/assets/${asset.id}/`, format, approvedPaths);
    }
    if (asset.documentTargetPath !== null) {
      assert.ok(asset.kind === 'document' && asset.transferState === 'verified', 'Asset: document target only for verified documents');
      path(asset.documentTargetPath, `files/${asset.id}/`, format, targets);
    }
    assert.ok(strings(asset.uses), 'Asset.uses: distinct exact Use IDs required');
    const uses = registry.uses.filter(u => u.targetKind === 'asset' && u.targetId === asset.id);
    assert.deepEqual([...asset.uses].sort(), uses.map(u => u.id).sort(), 'Asset: reciprocal Use set mismatch');
    for (const use of uses) {
      const m = maps.materials.get(use.materialId), source = maps.captures.get(use.sourceCaptureId);
      assert.ok(m && m.assetIds.includes(asset.id) && source && m.captureIds.includes(source.id), 'Asset: Use material/source binding');
      assert.ok(typeof use.originalHref === 'string' && use.originalHref.length && !/[\u0000-\u0020\\]/.test(use.originalHref), 'Asset: original reference required');
      const url = new URL(use.originalHref, source.finalUrl);
      assert.ok(['http:', 'https:'].includes(url.protocol) && !url.username && !url.password && asset.sourceAddressIds.some(id => maps.addresses.get(id).originalUrl === url.href), 'Asset: exact original file target');
      assert.ok(!url.hash && use.originalFragment === null && use.targetFragment === null, 'Asset: file fragments need separate review');
      if (use.state === 'verified' || m.contentState === 'reviewed') assert.ok(asset.transferState === 'verified' && asset.rightsState === 'allowed', 'Asset: ready Use requires verified allowed file');
      if (m.contentState === 'reviewed') assert.equal(use.state, 'verified', 'Asset: ready material requires verified Use');
    }
    if (asset.transferState !== 'verified') { notVerified++; continue; }
    assert.ok(asset.rightsState === 'allowed' && isLocalAssetFormat(asset.kind, format), 'Asset: local file not allowed or unsupported');
    assert.ok(asset.approvedPath !== null && asset.byteSize !== null && !open(asset.issueIds), 'Asset: verified copy/evidence required without open issues');
    assert.ok(asset.byteSize <= MAX_LOCAL_BYTES, 'Asset: local byte limit exceeded');
    if (asset.kind === 'document') assert.ok(asset.documentTargetPath !== null, 'Asset: verified document target required');
    else assert.ok(asset.documentTargetPath === null && typeof asset.alt === 'string' &&
      (asset.decorative ? asset.alt === '' : named(asset.alt)), 'Asset: approved meaningful/decorative alternative required');
    const capture = maps.captures.get(asset.captureId);
    assert.ok(capture && asset.sourceAddressIds.includes(capture.addressId) && capture.requestedUrl === maps.addresses.get(capture.addressId).originalUrl &&
      asset.sourceAddressIds.some(id => maps.addresses.get(id).originalUrl === capture.finalUrl), 'Asset: exact source file capture required');
    assert.ok(named(capture.contentType) && strings(capture.issueIds) && capture.issueIds.every(id => maps.issues.has(id)), 'Asset: source capture fields');
    assert.ok(capture.transportState === 'received' && capture.httpStatus === 200 && capture.representation === 'http-decoded-bytes' &&
      ['decoded', 'pending'].includes(capture.decodeState) && (capture.complete === undefined || capture.complete === true) &&
      (capture.bodyAccounting === undefined || capture.bodyAccounting === 'exact') && !open(capture.issueIds), 'Asset: complete unredacted original bytes required');
    const mime = capture.contentType.split(';')[0].trim().toLowerCase();
    assert.ok(mime === 'application/octet-stream' || MIME[format].includes(mime), 'Asset: source MIME mismatch');
    assert.ok(capture.evidenceSize === asset.byteSize && capture.evidenceSha256 === asset.sha256, 'Asset: original size/hash mismatch');
    safeRelativePath(capture.localEvidencePath);
    assert.ok(capture.localEvidencePath.startsWith('.migration/snapshots/'), 'Asset: original snapshot path');
    if (readEvidence) {
      const bytes = readEvidence(asset.approvedPath), original = readEvidence(capture.localEvidencePath);
      assert.ok(Buffer.isBuffer(bytes) && Buffer.isBuffer(original), 'Asset: local byte buffers required');
      assert.ok(bytes.length === asset.byteSize && sha(bytes) === asset.sha256 && bytes.equals(original), 'Asset: saved copy/original bytes mismatch');
      assert.ok(signature(bytes, format), 'Asset: basic file signature mismatch'); byteChecked++;
    } else uncheckedVerified++;
  }
  for (const m of registry.materials.filter(m => m.contentState === 'reviewed')) for (const id of m.assetIds) {
    const asset = maps.assets.get(id);
    assert.ok(asset && asset.transferState === 'verified' && asset.rightsState === 'allowed' && registry.uses.some(u => u.materialId === m.id && u.targetKind === 'asset' && u.targetId === id && u.state === 'verified'), 'Asset: ready material cannot supply an unverified/unused file');
  }
  return { records: registry.assets.length, byteChecked, uncheckedVerified, notVerified };
}
