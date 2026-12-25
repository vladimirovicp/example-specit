import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { ensureDirectory, PROJECT_ROOT } from '../../tools/site/prepare.mjs';
import { collectionScopeHash, TransportReadError } from '../../tools/migration/collect.mjs';
import { ARTICLE_URL, ARTICLE_ID, ARTICLE_APPROVAL_REF, ARTICLE_EXCEPTION, runArticleOnce } from '../../tools/migration/article-once.mjs';

function fixture(options={}) {
  const projectRoot=mkdtempSync(join(ensureDirectory(PROJECT_ROOT,'.generated/test-fixtures'),'article-'));
  const proof=ARTICLE_APPROVAL_REF;ensureDirectory(projectRoot,'docs/content-migration');writeFileSync(join(projectRoot,proof),'Synthetic consent/source proof only.\n');
  const batch={id:ARTICLE_ID,approvalRef:proof,approvedAt:'2026-12-26T01:00:00.000Z',sourceOrigins:['https://www.microbe.ru'],seedAddressIds:['article'],allowedKinds:['html'],maxRequests:1,maxBodyBytes:1048576,minIntervalMs:3000,allowRedirects:false,state:'approved',attemptIds:[],stopReason:null,reportPath:`.migration/batches/${ARTICLE_ID}/report.json`};
  const input={batch,addresses:[{id:'article',originalUrl:ARTICLE_URL,observations:[{evidenceRef:proof}]}],sourcePolicy:{evidenceRef:proof,minIntervalMs:3000,allowedAddressIds:['article']},exception:structuredClone(ARTICLE_EXCEPTION),readEvidence:path=>readFileSync(join(projectRoot,path))};
  const authorize=()=>{input.authorization={batchId:batch.id,approvalRef:proof,approvedAt:batch.approvedAt,scopeSha256:collectionScopeHash(input)};};authorize();
  const calls={starts:0,opens:0,reads:[],cancels:0,closes:0};let offset=0;
  const body=options.overLimit?Buffer.alloc(1048577,65):Buffer.from('<p>Synthetic article</p>');
  const transport={async start(){calls.starts++;},async openDocument(request){calls.opens++;assert.equal(request.url,ARTICLE_URL);
    return {url:ARTICLE_URL,status:options.status??200,headers:options.headers??{'content-type':'text/html; charset=cp1251'},async read(budget){calls.reads.push(budget);if(options.uncertain)throw new TransportReadError('synthetic uncertainty',{uncertain:true});const next=Math.min(offset+budget,body.length);const bytes=body.subarray(offset,next);offset=next;return{bytes,done:offset===body.length};},async cancel(){calls.cancels++;}};
  },async closeOwned(){calls.closes++;return{state:'closed',ownedRemaining:0};}};
  return{projectRoot,input,authorize,calls,transport,body,run:()=>runArticleOnce(input,{projectRoot,transport})};
}

test('article once: explicit exception scope persists with exact bytes; canonical registry is never written',async()=>{
  const f=fixture();const report=await f.run();assert.equal(report.state,'completed');assert.equal(report.requests,1);
  assert.equal(report.bodyByteScope,'application-delivered-body-bytes');assert.equal(report.internalBrowserBufferLimitGuaranteed,false);
  assert.deepEqual(readFileSync(join(f.projectRoot,`.migration/snapshots/${ARTICLE_ID}-1/body.bin`)),f.body);
  const persisted=JSON.parse(readFileSync(join(f.projectRoot,f.input.batch.reportPath),'utf8'));
  assert.equal(persisted.bodyByteScope,report.bodyByteScope);assert.equal(persisted.exceptionApprovalRef,ARTICLE_APPROVAL_REF);
  assert.ok(!existsSync(join(f.projectRoot,'src')) && !existsSync(join(f.projectRoot,'dist')));
  const starts=f.calls.starts;await assert.rejects(f.run,/EEXIST/);assert.equal(f.calls.starts,starts);assert.equal(f.calls.opens,1);
});

for(const [label,change]of[
  ['different URL',f=>{f.input.addresses[0].originalUrl='https://www.microbe.ru/other/';}],
  ['two requests',f=>{f.input.batch.maxRequests=2;}],
  ['larger budget',f=>{f.input.batch.maxBodyBytes++;}],
  ['different batch',f=>{f.input.batch.id='other';f.input.batch.reportPath='.migration/batches/other/report.json';}],
  ['removed exception',f=>{delete f.input.exception;}],
  ['false internal-buffer claim',f=>{f.input.exception.internalBrowserBufferLimitGuaranteed=true;}],
  ['different approval',f=>{f.input.batch.approvalRef='docs/other.md';}],
])test(`article once refuses ${label} before reservation/start`,async()=>{
 const f=fixture();change(f);f.authorize();await assert.rejects(f.run);assert.equal(f.calls.starts,0);assert.ok(!existsSync(join(f.projectRoot,'.migration')));
});

for(const [label,options,reason]of[
 ['redirect',{status:302},'http-status'],['rate limit',{status:429},'http-status'],['server error',{status:503},'http-status'],
 ['attachment',{headers:{'content-type':'text/html','content-disposition':'attachment; filename=file.html'}},'content-disposition'],
 ['PDF',{headers:{'content-type':'application/pdf'}},'content-type'],
 ['known large body',{headers:{'content-type':'text/html','content-length':'1048577'}},'known-body-limit'],
])test(`article once: ${label} stops without body read or retry`,async()=>{
 const f=fixture(options),report=await f.run();assert.equal(report.state,'stopped');assert.equal(report.stopReason,reason);assert.equal(f.calls.opens,1);assert.equal(f.calls.reads.length,0);assert.equal(f.calls.closes,1);
});

test('article once: unknown-length body stops at 1 MiB, never reads one extra byte or repeats',async()=>{
 const f=fixture({overLimit:true}),report=await f.run();assert.equal(report.stopReason,'body-limit');assert.equal(report.bodyBytes,1048576);
 assert.equal(report.attempts[0].storedBodyBytes,1048576);assert.equal(report.attempts[0].complete,false);assert.equal(f.calls.opens,1);assert.ok(f.calls.reads.every(n=>n>0&&n<=65536));
});

test('article once: uncertain read stays uncertain even under the accepted application-byte exception',async()=>{
 const f=fixture({uncertain:true}),report=await f.run();assert.equal(report.bodyAccounting,'uncertain');assert.equal(report.attempts[0].complete,false);assert.equal(report.requests,1);assert.equal(f.calls.opens,1);
});
