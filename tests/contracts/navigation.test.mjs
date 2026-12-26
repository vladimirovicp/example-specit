import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readProjectFile, PROJECT_ROOT } from '../../tools/site/prepare.mjs';
import { validateSections, renderSectionNavigation } from '../../tools/site/sections.mjs';
import { reviewedFragment } from '../../tools/site/fragment.mjs';
const read=p=>readProjectFile(PROJECT_ROOT,p);
const registry=JSON.parse(read('src/content/site/registry.json'));
const receipt=JSON.parse(read('src/content/site/reviewed-directions.json'));
const tableRevision=JSON.parse(read('src/content/site/reviewed-tables.json'));

test('real navigation: observed source scope, four genuine direction landings and ready-only local hrefs',()=>{
  const graph=validateSections(registry);assert.equal(graph.roots.length,4);assert.equal(graph.sections.size,62);
  assert.deepEqual(graph.children.get('institute-npd').map(s=>s.id),['institute-products-description']);
  assert.ok(graph.roots.every(s=>registry.materials.some(m=>m.id===s.landingMaterialId&&m.contentState==='reviewed')));
  assert.equal(graph.children.get('institute').length,27);
  assert.equal(graph.children.get('education').length,14);
  assert.equal(graph.children.get('kspp').length,7);assert.equal(graph.children.get('consortium').length,6);
  const paths=new Set(registry.materials.filter(m=>m.contentState==='reviewed').map(m=>m.targetPath));
  for(const material of registry.materials){
    const nav=renderSectionNavigation(registry,material.id);
    for(const html of [nav.primary,nav.directory,nav.context,nav.breadcrumbs,nav.parentLink])for(const match of html.matchAll(/href="([^"]+)"/g)){
      const url=new URL(match[1],'https://test.invalid/'+material.targetPath);
      assert.equal(url.origin,'https://test.invalid');assert.ok(paths.has(url.pathname.slice(1)));assert.equal(url.hash,'');
    }
    assert.ok(!nav.directory.includes('href="#"'));assert.match(nav.directory,/Служебный пункт источника; локально недоступен/);
  }
  assert.equal(registry.snapshot.claim,'incomplete');assert.equal(registry.snapshot.cutoffAt,null);
});

for(const proof of receipt.materials)test(`real direction ${proof.id}: current reviewed version bound to its receipt, no raw dependency`,()=>{
  const revision=tableRevision.materials.find(p=>p.id===proof.id),current=revision??proof;
  if(revision){assert.equal(revision.oldBodySha256,proof.bodySha256);assert.ok(registry.materials.find(m=>m.id===proof.id).reviewEvidenceRefs.includes(tableRevision.reviewEvidenceRef));}
  const m=registry.materials.find(m=>m.id===proof.id);assert.ok(m);assert.equal(m.contentExtent,current.contentExtent);assert.equal(m.contentState,'reviewed');
  assert.ok(m.reviewEvidenceRefs.includes(receipt.reviewEvidenceRef));read(receipt.reviewEvidenceRef);
  const bytes=read(m.bodyPath),html=new TextDecoder('utf-8',{fatal:true}).decode(bytes);
  assert.equal(createHash('sha256').update(bytes).digest('hex'),current.bodySha256);assert.ok(!/<h1\b|<img\b|<script\b|mailto:|tel:/.test(html));
  reviewedFragment(html,node=>({href:node.attrs.href}));
  const source=registry.captures.find(c=>m.captureIds.includes(c.id));assert.ok(source&&source.batchId==='batch-01'&&source.retrievedAt.startsWith('2026-12-24'));
});
