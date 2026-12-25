import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, existsSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { PROJECT_ROOT, ensureDirectory } from '../../tools/site/prepare.mjs';
import { adoptPointEvidence } from '../../tools/migration/adopt-point.mjs';

function fixture() {
  const projectRoot = mkdtempSync(join(ensureDirectory(PROJECT_ROOT, '.generated/test-fixtures'), 'point-'));
  const sourceRoot = ensureDirectory(projectRoot, 'source'); ensureDirectory(projectRoot, 'docs');
  writeFileSync(join(projectRoot,'docs/approval.md'), 'Synthetic approval.\n');
  writeFileSync(join(projectRoot,'docs/retrieval.md'), 'Synthetic day evidence.\n');
  const body = '<html><meta charset="cp1251"><body><table><tr><td class="main">Synthetic \u041f\u0440\u0438\u0432\u0435\u0442</td></tr></table></body></html>';
  const url = 'https://www.microbe.ru/';
  const report = { url, allowedRequests: [url], certificateChecksDisabled: false, body,
    response: { status: 200, url, mimeType: 'text/html', securityState: 'secure', headers: { 'content-type':'text/html; charset=cp1251', 'set-cookie':'private-cookie-marker' }, securityDetails: { issuer:'private-certificate-marker' } },
    endpoint:'private-endpoint-marker', cleanup:{ exitCode:0, remainingOwnedProcesses:'0' } };
  const save = () => writeFileSync(join(sourceRoot,'result.json'), JSON.stringify(report)); save();
  writeFileSync(join(sourceRoot,'response-decoded.html'),body);
  return {projectRoot, sourceRoot, body, report, save, options:{projectRoot,sourceRoot,id:'legacy-point-home-20261224',expectedUrl:url,retrievedDay:'2026-12-24',retrievalEvidenceRef:'docs/retrieval.md',approvalRef:'docs/approval.md'}};
}

test('point adoption: exact decoded UTF-8, day precision, no original-byte or canonical Capture claim', () => {
  const f=fixture(); const result=adoptPointEvidence(f.options);
  assert.deepEqual(readFileSync(join(f.projectRoot,result.bodyPath)),Buffer.from(f.body));
  assert.equal(result.record.representation,'browser-decoded-utf8'); assert.equal(result.record.retrievedAtPrecision,'day');
  assert.equal(result.record.retrievedAt,'2026-12-24'); assert.equal(result.record.originalSourceBytesAvailable,false);
  assert.equal(result.record.canonicalCaptureCreated,false);
  const metadata=readFileSync(join(f.projectRoot,result.metadataPath),'utf8');
  assert.ok(!/private-cookie|private-certificate|private-endpoint/.test(metadata));
  assert.ok(!existsSync(join(f.projectRoot,'src')) && !existsSync(join(f.projectRoot,'dist')));
  assert.throws(()=>adoptPointEvidence(f.options),/EEXIST/);
});

for(const [label, change] of [
  ['wrong URL',f=>{f.report.url+='wrong/';}],
  ['wrong final URL',f=>{f.report.response.url+='wrong/';}],
  ['unapproved source',f=>{f.options.expectedUrl='https://other.invalid/';}],
  ['extra request',f=>{f.report.allowedRequests.push('https://www.microbe.ru/unrelated/');}],
  ['failed status',f=>{f.report.response.status=503;}],
  ['wrong MIME',f=>{f.report.response.mimeType='application/pdf';}],
  ['TLS bypass',f=>{f.report.certificateChecksDisabled=true;}],
  ['invalid day',f=>{f.options.retrievedDay='2026-02-30';}],
  ['invented precision',f=>{f.options.retrievedDay='2026-12-24T11:00:00Z';}],
  ['no approval',f=>{f.options.approvalRef='docs/missing.md';}],
  ['unsafe id',f=>{f.options.id='../profile';}],
  ['different representation',f=>{f.report.body='different body';}],
]) test(`point adoption: ${label} refuses before writing`,()=>{
  const f=fixture();change(f);f.save();assert.throws(()=>adoptPointEvidence(f.options));
  assert.ok(!existsSync(join(f.projectRoot,'.migration')));
});

test('point adoption: output junction cannot redirect writes',()=>{
  const f=fixture();symlinkSync(f.sourceRoot,join(f.projectRoot,'.migration'),'junction');
  assert.throws(()=>adoptPointEvidence(f.options),/symbolic link/);
  assert.ok(!existsSync(join(f.sourceRoot,'point-imports')));
});

test('point adoption: original Content-Type case is accepted without copying other headers',()=>{
  const f=fixture();f.report.response.headers={'Content-Type':'text/html; charset=cp1251','Set-Cookie':'private-cookie-marker'};f.save();
  const result=adoptPointEvidence(f.options);assert.equal(result.record.declaredCharset,'cp1251');
});

test('point adoption: duplicate Content-Type declarations are not chosen arbitrarily',()=>{
  const f=fixture();f.report.response.headers['Content-Type']='text/html; charset=utf-8';f.save();
  assert.throws(()=>adoptPointEvidence(f.options),/charset/);assert.ok(!existsSync(join(f.projectRoot,'.migration')));
});
