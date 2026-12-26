import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readProjectFile, PROJECT_ROOT } from '../../tools/site/prepare.mjs';
import { reviewedFragment } from '../../tools/site/fragment.mjs';
const read = p => readProjectFile(PROJECT_ROOT,p);
const registry = JSON.parse(read('src/content/site/registry.json'));
const receipt = JSON.parse(read('src/content/site/reviewed-baseline.json'));

for (const proof of receipt.materials) test(`reviewed baseline: canonical ${proof.id} matches reviewed receipt without private raw dependency`, () => {
  const material = registry.materials.find(m=>m.id===proof.id);assert.ok(material);
  assert.equal(material.contentState,'reviewed');assert.equal(material.contentExtent,proof.contentExtent);
  assert.equal(material.reviewedAt,receipt.reviewedAt);assert.ok(material.reviewEvidenceRefs.includes(receipt.reviewEvidenceRef));
  const bytes=read(material.bodyPath),html=new TextDecoder('utf-8',{fatal:true}).decode(bytes);
  assert.equal(createHash('sha256').update(bytes).digest('hex'),proof.bodySha256);
  assert.ok(!/<h1\b|<img\b|<script\b|mailto:|tel:/i.test(html));
  assert.ok(!html.includes('Разработка и продвижение сайта'));
  const uses=registry.uses.filter(u=>u.materialId===material.id);assert.equal(uses.length,proof.uses);
  const fragment=reviewedFragment(html,node=>{
    const use=uses.find(u=>u.contentId===node.attrs.id);assert.ok(use&&use.state==='verified');
    assert.ok(material.captureIds.includes(use.sourceCaptureId));return{href:node.attrs.href};
  });
  assert.equal(fragment.references.length,proof.uses);
  assert.ok(material.processingNotes.trim());assert.ok(material.reviewEvidenceRefs.every(p=>read(p)));
});

test('reviewed baseline: five source bindings, explicit day precision, four excerpts, open full-release work', () => {
  assert.equal(receipt.materials.length,5);assert.equal(receipt.sourceRequests,0);assert.equal(receipt.scientificAccuracyVerified,false);
  assert.equal(registry.materials.filter(m=>receipt.materials.some(p=>p.id===m.id)&&m.contentExtent==='full').length,1);
  const home=registry.captures.find(c=>c.addressId===registry.materials.find(m=>m.id==='home').primaryAddressId);
  assert.equal(home.representation,'browser-decoded-utf8');assert.equal(home.batchId,null);
  assert.equal(home.retrievedAtPrecision,'day');assert.equal(home.retrievedAt,'2026-12-24');
  assert.ok(registry.issues.some(i=>i.id==='content-pending'&&i.state==='open'));
  assert.ok(registry.archives.every(a=>a.boundaryState==='open'));
  assert.equal(registry.snapshot.claim,'incomplete');assert.equal(registry.snapshot.cutoffAt,null);
  const news=read(registry.materials.find(m=>m.id==='news').bodyPath).toString('utf8');
  assert.equal((news.match(/class="news-card"/g)??[]).length,20);
});
