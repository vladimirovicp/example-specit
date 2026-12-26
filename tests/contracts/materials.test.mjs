import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readProjectFile, PROJECT_ROOT } from '../../tools/site/prepare.mjs';
import { reviewedFragment } from '../../tools/site/fragment.mjs';
const read=p=>readProjectFile(PROJECT_ROOT,p),registry=JSON.parse(read('src/content/site/registry.json')),receipt=JSON.parse(read('src/content/site/reviewed-materials.json'));
for(const p of receipt.materials)test('reviewed text receipt: '+p.id,()=>{
  const m=registry.materials.find(m=>m.id===p.id);assert.ok(m);assert.equal(m.contentState,'reviewed');assert.equal(m.contentExtent,p.contentExtent);assert.ok(m.reviewEvidenceRefs.includes(receipt.reviewEvidenceRef));read(receipt.reviewEvidenceRef);
  const bytes=read(m.bodyPath),html=new TextDecoder('utf-8',{fatal:true}).decode(bytes);assert.equal(createHash('sha256').update(bytes).digest('hex'),p.bodySha256);assert.ok(!/<h1\b|<img\b|<script\b|<form\b/.test(html));
  const uses=registry.uses.filter(u=>u.materialId===m.id);assert.equal(uses.length,p.uses);const result=reviewedFragment(html,n=>({href:n.attrs.href}));assert.equal(result.references.length,p.uses);assert.equal(p.audit.textPreserved,true);assert.ok(Object.values(p.fidelity).every(Boolean));
  const a=registry.addresses.find(a=>a.id===m.primaryAddressId);assert.equal(a.originalUrl,p.sourceUrl);assert.equal(a.materialId,m.id);assert.ok(m.processingNotes.trim());
});
test('reviewed text: six proved aliases, differing relative education URL not merged, original exact paths retained',()=>{
  assert.equal(receipt.aliases.length,6);for(const p of receipt.aliases){const a=registry.addresses.find(a=>a.id===p.addressId);assert.equal(a.relation,'alias');assert.deepEqual(a.aliasEvidence,{method:p.method,snapshotSha256:p.snapshotSha256,resolvedReferencesSha256:p.resolvedReferencesSha256,resolvedReferenceCount:p.resolvedReferenceCount,canonicalCaptureId:p.canonicalCaptureId,aliasCaptureId:p.aliasCaptureId,reviewEvidenceRef:p.reviewEvidenceRef});}
  const variant=registry.addresses.find(a=>a.originalUrl==='https://www.microbe.ru/main/sveden/');assert.notEqual(variant.relation,'alias');assert.ok(variant.issueIds.some(id=>registry.issues.some(i=>i.id===id&&i.state==='open')));
  assert.ok(registry.addresses.some(a=>a.originalUrl==='https://www.microbe.ru/sveden/sveden/paid_edu'&&a.materialId));
  assert.equal(registry.snapshot.claim,'incomplete');assert.equal(registry.snapshot.cutoffAt,null);
});
