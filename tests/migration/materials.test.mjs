import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { registryFixture } from './registry-fixture.mjs';
import { validateRegistry } from '../../tools/site/check.mjs';
const PROOF='docs/validation/synthetic-review.md';
function fixture(){
  const f=registryFixture(),r=f.registry,m=r.materials[0],primary=r.addresses.find(a=>a.id===m.primaryAddressId),capture=r.captures.find(c=>c.id===m.captureIds[0]);
  const a={...structuredClone(primary),id:'synthetic-alias',originalUrl:'https://www.microbe.ru/different-path/',relation:'alias',materialId:m.id,classificationState:'reviewed',discoveredOnCaptureIds:[],issueIds:[],observations:[{kind:'read',sourceUrl:'https://www.microbe.ru/different-path/',retrievedAt:'2026-12-24',evidenceRef:PROOF}]};
  r.addresses.push(a);r.discovery.frontierAddressIds.push(a.id);r.discovery.classifiedAddressIds.push(a.id);
  const aliasCapture=f.capture('synthetic-alias-capture',a.id,readFileSync(join(f.projectRoot,capture.localEvidencePath)));
  m.sourceAddressIds.push(a.id);m.captureIds.push(aliasCapture);
  a.aliasEvidence={method:'identical-snapshot-and-resolved-material-references',snapshotSha256:capture.evidenceSha256,resolvedReferencesSha256:f.hash(Buffer.from('[]')),resolvedReferenceCount:0,canonicalCaptureId:capture.id,aliasCaptureId:aliasCapture,reviewEvidenceRef:PROOF};
  return{...f,a,m,capture,check:()=>validateRegistry(r,{mode:'preview',readEvidence:p=>readFileSync(join(f.projectRoot,p))})};
}
test('material address: alias requires explicit two-capture source binding, does not depend on path shape',()=>{const f=fixture();assert.equal(f.check().claim,'incomplete');});
for(const[label,change]of[
  ['empty proof',f=>f.a.aliasEvidence={}],
  ['unknown method',f=>f.a.aliasEvidence.method='strip-main'],
  ['wrong canonical capture',f=>f.a.aliasEvidence.canonicalCaptureId='missing'],
  ['same capture twice',f=>f.a.aliasEvidence.aliasCaptureId=f.capture.id],
  ['wrong snapshot hash',f=>f.a.aliasEvidence.snapshotSha256='0'.repeat(64)],
  ['missing reference comparison',f=>delete f.a.aliasEvidence.resolvedReferencesSha256],
  ['non-integer reference count',f=>f.a.aliasEvidence.resolvedReferenceCount=-1],
  ['no review evidence',f=>f.a.aliasEvidence.reviewEvidenceRef=''],
  ['alias not in material sources',f=>f.m.sourceAddressIds=f.m.sourceAddressIds.filter(id=>id!==f.a.id)],
  ['capture not in material',f=>f.m.captureIds=f.m.captureIds.filter(id=>id!==f.a.aliasEvidence.aliasCaptureId)],
])test('material address refuses '+label,()=>{const f=fixture();change(f);assert.throws(f.check,/alias/i);});
