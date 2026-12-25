import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync, lstatSync } from 'node:fs';
import { join } from 'node:path';
import { ensureDirectory, assertRuntime } from '../site/prepare.mjs';
import { assertIsoDate } from '../site/check.mjs';
import { readBoundedFile, safeRelativePath } from './files.mjs';
import { decodeSnapshot } from './import.mjs';

const MAX = 8 * 1024 * 1024;
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');
function exists(path) { try { lstatSync(path); return true; } catch (error) { if (error.code === 'ENOENT') return false; throw error; } }
function freshJson(path, data) { writeFileSync(path, JSON.stringify(data, null, 2) + '\n', { flag: 'wx' }); }

// Однократный локальный мост для старого формата отчётов. Не сборщик и не автоматическое согласование.
// Все пути/основание задаёт вызывающий; нет default Temp, поиска профилей, сети или записи src/registry.
export function adoptLegacyBatch({ projectRoot, sourceRoot, registry, batchId, approvalRef }) {
  assertRuntime(); assert.ok(/^batch-0[12]$/.test(batchId), 'legacy: historical batch required');
  safeRelativePath(approvalRef);
  assert.ok(approvalRef.startsWith('docs/'), 'legacy: visible approval reference required');
  readBoundedFile(projectRoot, approvalRef, MAX);
  const batch = registry.batches.find((item) => item.id === batchId);
  assert.ok(batch?.state === 'completed' && batch.seedAddressIds.length === 30 &&
    batch.allowedKinds.length === 1 && batch.allowedKinds[0] === 'html' && batch.allowRedirects === false, 'legacy: historical HTML scope required');
  const expected = batch.seedAddressIds.map((id) => registry.addresses.find((address) => address.id === id));
  assert.ok(expected.every((address) => address && new URL(address.originalUrl).origin === 'https://www.microbe.ru'), 'legacy: fixed source origin required');
  assert.equal(new Set(expected.map((address) => address.originalUrl)).size, 30, 'legacy: duplicate seeds');
  const reportBytes = readBoundedFile(sourceRoot, 'report.json', MAX);
  const report = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(reportBytes));
  assert.ok(report.pages?.length === 30 && report.requests?.length === 30, 'legacy: exactly 30 report rows required');
  assert.ok(report.limits.requests === 30 && report.limits.bodyBytes <= batch.maxBodyBytes && report.limits.gapMs >= batch.minIntervalMs &&
    report.stopReason === 'request-limit-reached' && report.certificateChecksDisabled === false && report.scriptExecutionDisabled === true,
  'legacy: historical policy evidence required');
  assertIsoDate(report.startedAt, 'legacy: report date'); assertIsoDate(report.finishedAt, 'legacy: report date');
  assert.ok(Date.parse(report.finishedAt) >= Date.parse(report.startedAt), 'legacy: report chronology');
  const keys = new Set(); let total = 0;
  for (const [index, page] of report.pages.entries()) {
    const request = report.requests[index]; const expectedUrl = expected[index].originalUrl;
    assert.ok(page.index === index && page.url === expectedUrl && request.url === expectedUrl &&
      page.path === new URL(expectedUrl).pathname && page.basename === String(index + 1).padStart(2, '0') && !keys.has(page.url), 'legacy: exact page/request/seed mapping required');
    keys.add(page.url);
    assertIsoDate(request.at, 'legacy: request date'); assertIsoDate(page.startedAt, 'legacy: page date');
    assert.ok(Date.parse(request.at) >= Date.parse(report.startedAt) && Date.parse(request.at) <= Date.parse(report.finishedAt), 'legacy: request chronology');
    assert.ok(Number.isFinite(request.monotonicMs) && (index === 0 || request.monotonicMs - report.requests[index - 1].monotonicMs >= batch.minIntervalMs), 'legacy: historical request interval');
    assert.ok(Number.isSafeInteger(page.bytesRead) && page.bytesRead >= 0 && page.bytesRead <= MAX, 'legacy: reported page byte limit');
    total += page.bytesRead;
  }
  assert.ok(total === report.bytesRead && total <= batch.maxBodyBytes, 'legacy: reported total mismatch/limit');
  const reportPath = `.migration/legacy-imports/${batchId}/report.json`;
  const captures = []; const attempts = []; const issues = []; const files = [];
  for (const [index, page] of report.pages.entries()) {
    const id = `legacy-${batchId}-${String(index + 1).padStart(2, '0')}`;
    assert.ok(!registry.captures.some((capture) => capture.id === id || (capture.batchId === batchId && capture.addressId === expected[index].id)), 'legacy: existing Capture is not replaced');
    const attempt = { id, addressId: expected[index].id, requestedUrl: page.url, requestedAt: report.requests[index].at,
      reportedBytes: page.bytesRead, copiedBytes: null, captureId: null, localState: 'unavailable' };
    attempts.push(attempt);
    const problem = (code) => { throw Object.assign(new Error('legacy: local evidence issue'), { legacyCode: code }); };
    try {
      if (page.status !== 200 || page.sent !== true || page.outcome !== 'html-read' || page.intentionalAbort !== true) problem('unsuccessful-legacy-page');
      // Заголовки не распространяются: читается ровно content-type, не Set-Cookie/Authorization/остальные поля.
      const contentType = page.headers?.['content-type'];
      if (typeof contentType !== 'string' || !/^text\/html\s*;\s*charset=cp1251$/i.test(contentType) || page.charset !== 'cp1251') problem('unsupported-legacy-type');
      let bytes, utf8;
      try {
        bytes = readBoundedFile(sourceRoot, `${page.basename}.body.bin`, MAX);
        utf8 = readBoundedFile(sourceRoot, `${page.basename}.utf8.html`, 3 * MAX);
      } catch { problem('evidence-unavailable'); }
      if (bytes.length !== page.bytesRead) problem('evidence-size-mismatch');
      let decoded;
      try { decoded = decodeSnapshot(bytes, { representation: 'http-decoded-bytes', declaredCharset: 'cp1251' }); }
      catch { problem('legacy-decode-failed'); }
      if (!Buffer.from(decoded.html, 'utf8').equals(utf8)) problem('utf8-companion-mismatch');
      const capture = { id, addressId: expected[index].id, batchId, requestedUrl: page.url, finalUrl: page.url,
        retrievedAt: report.requests[index].at, httpStatus: page.status, contentType, declaredCharset: page.charset,
        representation: 'http-decoded-bytes', localEvidencePath: `.migration/snapshots/${id}/body.bin`,
        evidenceSize: bytes.length, evidenceSha256: hash(bytes), readMethod: 'Historical CDP response stream; offline Temp adoption',
        verificationScope: 'Local body/UTF-8 pair and reported size/status verified. Hash computed at adoption, no retrieval-time hash. finalUrl follows the historical fixed request/no-redirect report. M2 browser-wide byte boundary and complete material content not established.',
        transportState: 'received', decodeState: 'decoded', issueIds: [], discoveredAddressIds: [], linkExtractionState: 'pending' };
      captures.push(capture); files.push({ capture, bytes, utf8 });
      attempt.copiedBytes = bytes.length; attempt.captureId = id; attempt.localState = 'copied';
    } catch (error) {
      if (!error.legacyCode) throw error;
      issues.push({ code: error.legacyCode, addressId: expected[index].id, attemptId: id, state: 'open' });
    }
  }
  // Весь вход прочитан и проверен до записи. Существующие снимки/резервации не присваиваются.
  for (const { capture } of files) assert.ok(!exists(join(projectRoot, '.migration/snapshots', capture.id)), 'legacy: existing snapshot path');
  const runParent = ensureDirectory(projectRoot, '.migration/legacy-imports'); const run = join(runParent, batchId);
  mkdirSync(run); // EEXIST — явная остановка, не повторная запись/продолжение частичного запуска.
  freshJson(join(run, 'reservation.json'), { schemaVersion: 1, batchId, approvalRef, sourceReportSha256: hash(reportBytes), state: 'reserved' });
  const snapshots = ensureDirectory(projectRoot, '.migration/snapshots');
  for (const { capture, bytes, utf8 } of files) {
    const root = join(snapshots, capture.id); mkdirSync(root);
    writeFileSync(join(root, 'body.bin'), bytes, { flag: 'wx' });
    writeFileSync(join(root, 'source.utf8.html'), utf8, { flag: 'wx' });
    freshJson(join(root, 'metadata.json'), { schemaVersion: 1, capture, approvalRef, legacyReportPath: reportPath,
      sourceReportSha256: hash(reportBytes), utf8Size: utf8.length, utf8Sha256: hash(utf8), retrievalTimeHashAvailable: false });
    assert.ok(readBoundedFile(projectRoot, capture.localEvidencePath, MAX).equals(bytes), 'legacy: copied body mismatch');
  }
  const summary = { batchId, expectedPages: 30, captures: captures.length, openIssues: issues.length, reportedBytes: total,
    copiedBodyBytes: files.reduce((sum, item) => sum + item.bytes.length, 0), sourceRequests: 0, registryModified: false, claim: 'incomplete' };
  freshJson(join(run, 'report.json'), { schemaVersion: 1, approvalRef, reportStartedAt: report.startedAt, reportFinishedAt: report.finishedAt,
    sourceReportSha256: hash(reportBytes), summary, captures, attempts, issues });
  return { captures, attempts, issues, summary, reportPath };
}

if (import.meta.main) {
  console.error('legacy: нет автоматического запуска. Нужны явно разрешённые sourceRoot, batchId и approvalRef; сеть не используется.');
  process.exitCode = 1;
}
