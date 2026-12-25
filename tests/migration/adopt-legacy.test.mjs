import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, existsSync, symlinkSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { createInitialRegistry } from '../../tools/site/seed-registry.mjs';
import { PROJECT_ROOT, ensureDirectory } from '../../tools/site/prepare.mjs';
import { adoptLegacyBatch } from '../../tools/migration/adopt-legacy.mjs';

function fixture() {
  const projectRoot = mkdtempSync(join(ensureDirectory(PROJECT_ROOT, '.generated/test-fixtures'), 'legacy-'));
  const sourceRoot = ensureDirectory(projectRoot, 'source');
  const registry = createInitialRegistry(); const batch = registry.batches[0];
  const proof = 'docs/approved.md'; ensureDirectory(projectRoot, 'docs');
  writeFileSync(join(projectRoot, proof), 'Synthetic fixture approval only.\n');
  const time = '2026-12-24T16:50:40.397Z';
  const body = Buffer.from('<html><head><meta charset="cp1251"></head><body><table><tr><td class="main"><h1>Synthetic</h1><p>Only fixture text.</p></td></tr></table></body></html>');
  const report = { startedAt: time, finishedAt: time, limits: { requests: 30, bodyBytes: 10485760, gapMs: 3100 }, requests: [], pages: [],
    bytesRead: body.length * 30, stopReason: 'request-limit-reached', certificateChecksDisabled: false, scriptExecutionDisabled: true,
    browser: { product: 'Synthetic browser', userAgent: 'must-not-copy' }, homeReference: { mainText: 'private-summary-marker' },
    cleanup: { exitCode: 0, remainingOwnedProcesses: 0 } };
  for (let index = 0; index < 30; index++) {
    const url = registry.addresses.find(a => a.id === batch.seedAddressIds[index]).originalUrl;
    const basename = String(index + 1).padStart(2, '0');
    report.requests.push({ url, at: time, monotonicMs: index * 3100 });
    report.pages.push({ index, url, path: new URL(url).pathname, basename, startedAt: time, bytesRead: body.length,
      sent: true, status: 200, charset: 'cp1251', intentionalAbort: true, outcome: 'html-read',
      headers: { 'content-type': 'text/html; charset=cp1251', 'set-cookie': 'must-not-copy', authorization: 'private-header-marker' },
      summary: { mainText: 'private-summary-marker' } });
    writeFileSync(join(sourceRoot, `${basename}.body.bin`), body);
    writeFileSync(join(sourceRoot, `${basename}.utf8.html`), body);
  }
  const save = () => writeFileSync(join(sourceRoot, 'report.json'), JSON.stringify(report)); save();
  const options = { projectRoot, sourceRoot, registry, batchId: batch.id, approvalRef: proof };
  return { projectRoot, sourceRoot, registry, report, options, body, save };
}

test('legacy adoption: only 30 approved local HTML pairs, exact bytes and dates, minimal metadata', () => {
  const f = fixture(); const original = JSON.stringify(f.registry);
  const result = adoptLegacyBatch(f.options);
  assert.equal(result.captures.length, 30); assert.equal(result.issues.length, 0);
  assert.equal(result.summary.sourceRequests, 0); assert.equal(result.summary.registryModified, false);
  assert.equal(JSON.stringify(f.registry), original);
  const c = result.captures[0]; assert.equal(c.retrievedAt, f.report.requests[0].at);
  assert.equal(c.representation, 'http-decoded-bytes'); assert.equal(c.linkExtractionState, 'pending');
  assert.deepEqual(readFileSync(join(f.projectRoot, c.localEvidencePath)), f.body);
  const stored = readFileSync(join(f.projectRoot, result.reportPath), 'utf8') + readFileSync(join(f.projectRoot, c.localEvidencePath.replace('body.bin','metadata.json')), 'utf8');
  assert.ok(!/must-not-copy|private-header-marker|private-summary-marker/.test(stored));
  assert.equal(result.attempts.length, 30);
  assert.ok(!existsSync(join(f.projectRoot,'src')) && !existsSync(join(f.projectRoot,'dist')));
  assert.throws(() => adoptLegacyBatch(f.options), /existing|EEXIST/);
  assert.deepEqual(readFileSync(join(f.sourceRoot,'01.body.bin')),f.body);
});

for (const [label, change] of [
  ['unknown batch', f => { f.options.batchId = 'absent'; }],
  ['no approval', f => { f.options.approvalRef = null; }],
  ['absent approval', f => { f.options.approvalRef = 'docs/missing.md'; }],
  ['wrong URL', f => { f.report.pages[0].url = 'https://other.invalid/'; }],
  ['duplicate page', f => { f.report.pages[1].url = f.report.pages[0].url; }],
  ['wrong request', f => { f.report.requests[0].url += 'changed/'; }],
  ['unsafe basename', f => { f.report.pages[0].basename = '../profile'; }],
  ['missing date', f => { f.report.requests[0].at = '2026-02-30'; }],
  ['false total', f => { f.report.bytesRead++; }],
  ['excessive report', f => { f.report.pages.push(f.report.pages[0]); }],
  ['unproved transport', f => { f.report.certificateChecksDisabled = true; }],
]) test(`legacy adoption refuses ${label} before copying`, () => {
  const f = fixture(); change(f); f.save();
  assert.throws(() => adoptLegacyBatch(f.options));
  assert.ok(!existsSync(join(f.projectRoot,'.migration')));
});

for (const [label, change, reason] of [
  ['lost body', f => { renameSync(join(f.sourceRoot,'01.body.bin'),join(f.sourceRoot,'01.saved.bin')); }, 'evidence-unavailable'],
  ['changed size', f => { writeFileSync(join(f.sourceRoot,'01.body.bin'), 'changed'); }, 'evidence-size-mismatch'],
  ['changed UTF8', f => { writeFileSync(join(f.sourceRoot,'01.utf8.html'), 'changed'); }, 'utf8-companion-mismatch'],
  ['failed HTTP', f => { f.report.pages[0].status = 503; f.save(); }, 'unsuccessful-legacy-page'],
]) test(`legacy adoption: ${label} remains issue, no invented Capture or fetch`, () => {
  const f = fixture();
  change(f);
  const result = adoptLegacyBatch(f.options);
  assert.equal(result.captures.length,29); assert.ok(result.issues.some(i=>i.code===reason));
  assert.ok(!JSON.stringify(result.summary).includes('private'));
});

test('legacy adoption: source junction and pre-existing capture are not reused', () => {
  const f = fixture(); const linked = join(f.projectRoot,'linked'); symlinkSync(f.sourceRoot,linked,'junction');
  assert.throws(()=>adoptLegacyBatch({...f.options,sourceRoot:linked}), /symbolic|directory/);
  const output=ensureDirectory(f.projectRoot,'.migration/snapshots/legacy-batch-01-01'); writeFileSync(join(output,'keep.txt'),'keep');
  assert.throws(()=>adoptLegacyBatch(f.options), /existing/);
  assert.equal(readFileSync(join(output,'keep.txt'),'utf8'),'keep');
});

test('legacy adoption: output junction cannot redirect writes into the source directory', () => {
  const f = fixture(); symlinkSync(f.sourceRoot,join(f.projectRoot,'.migration'),'junction');
  assert.throws(()=>adoptLegacyBatch(f.options), /symbolic link/);
  assert.ok(!existsSync(join(f.sourceRoot,'legacy-imports')));
  assert.deepEqual(readFileSync(join(f.sourceRoot,'01.body.bin')),f.body);
});
