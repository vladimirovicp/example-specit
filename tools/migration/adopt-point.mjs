import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { assertRuntime, ensureDirectory } from '../site/prepare.mjs';
import { assertIsoDate } from '../site/check.mjs';
import { readBoundedFile, safeRelativePath } from './files.mjs';

const MAX = 8 * 1024 * 1024;
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');

// Сохранение старой декодированной копии, НЕ новый GET и НЕ автоматическое создание Capture/Batch.
export function adoptPointEvidence({projectRoot,sourceRoot,id,expectedUrl,retrievedDay,retrievalEvidenceRef,approvalRef}) {
  assertRuntime(); assert.match(id ?? '', /^legacy-point-[a-z0-9-]+$/);
  safeRelativePath(id);
  assert.ok(['https://www.microbe.ru/','https://www.microbe.ru/news/261111_1/'].includes(expectedUrl), 'point: exact missing source required');
  assert.match(retrievedDay ?? '', /^\d{4}-\d{2}-\d{2}$/, 'point: only documented day precision');
  assertIsoDate(retrievedDay, 'point: retrieval day');
  for (const ref of [approvalRef,retrievalEvidenceRef]) {
    safeRelativePath(ref); assert.ok(ref.startsWith('docs/'), 'point: visible local evidence required'); readBoundedFile(projectRoot,ref,MAX);
  }
  const reportBytes = readBoundedFile(sourceRoot,'result.json',MAX);
  const report = JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(reportBytes));
  assert.ok(report.url === expectedUrl && report.response?.url === expectedUrl && report.response.status === 200 && report.response.mimeType === 'text/html', 'point: URL/status/MIME mismatch');
  assert.ok(Array.isArray(report.allowedRequests) && report.allowedRequests.length===1 && report.allowedRequests[0]===expectedUrl, 'point: single historical source required');
  assert.ok(report.certificateChecksDisabled === false && report.response.securityState === 'secure', 'point: no TLS bypass');
  const bytes = readBoundedFile(sourceRoot,'response-decoded.html',MAX);
  const text = new TextDecoder('utf-8',{fatal:true}).decode(bytes);
  assert.ok(!text.includes('\ufffd') && typeof report.body === 'string' && Buffer.from(report.body,'utf8').equals(bytes), 'point: decoded body/file mismatch');
  const declaredTypes = Object.entries(report.response.headers ?? {}).filter(([name]) => name.toLowerCase() === 'content-type');
  const contentType = declaredTypes[0]?.[1];
  assert.ok(declaredTypes.length === 1 && typeof contentType === 'string' && /^text\/html\s*;\s*charset=cp1251$/i.test(contentType), 'point: unique historical declared charset required');
  const bodyPath = `.migration/point-imports/${id}/source.utf8.html`; const metadataPath = `.migration/point-imports/${id}/metadata.json`;
  const record = { schemaVersion:1, id, recordKind:'browser-decoded-local-copy', requestedUrl:expectedUrl, finalUrl:expectedUrl,
    retrievedAt:retrievedDay, retrievedAtPrecision:'day', retrievalEvidenceRef, httpStatus:200, contentType, declaredCharset:'cp1251',
    representation:'browser-decoded-utf8', localEvidencePath:bodyPath, evidenceSize:bytes.length, evidenceSha256:hash(bytes),
    originalSourceBytesAvailable:false, retrievalTimeHashAvailable:false, canonicalCaptureCreated:false,
    readMethod:'Historical CDP browser-decoded text; offline local copy', approvalRef,
    verificationScope:'Decoded text equals the saved report body. SHA-256 identifies current local bytes, not original cp1251 bytes or a retrieval-time digest. Precise retrieval time, complete material review, canonical Batch mapping and M2 are not established.',
    sourceReportSha256:hash(reportBytes) };
  const parent = ensureDirectory(projectRoot,'.migration/point-imports'); const run = join(parent,id); mkdirSync(run);
  writeFileSync(join(run,'source.utf8.html'),bytes,{flag:'wx'});
  writeFileSync(join(run,'metadata.json'),JSON.stringify(record,null,2)+'\n',{flag:'wx'});
  assert.ok(readBoundedFile(projectRoot,bodyPath,MAX).equals(bytes), 'point: copied bytes mismatch');
  return {record,bodyPath,metadataPath};
}

if (import.meta.main) {
  console.error('point: требуется явное локальное основание и каталог; автоматического поиска, сети и записи канонического реестра нет.');
  process.exitCode = 1;
}
