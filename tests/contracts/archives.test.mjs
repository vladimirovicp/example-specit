import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readProjectFile, PROJECT_ROOT } from '../../tools/site/prepare.mjs';
import { validateArchives, renderArchiveReturns } from '../../tools/site/archives.mjs';
const read=p=>readProjectFile(PROJECT_ROOT,p),r=JSON.parse(read('src/content/site/registry.json')),receipt=JSON.parse(read('src/content/site/reviewed-archives.json'));
for(const p of receipt.materials)test('reviewed archive source: '+p.id,()=>{
  const m=r.materials.find(m=>m.id===p.id);assert.equal(m.contentState,'reviewed');assert.equal(m.contentExtent,'excerpt');const body=read(m.bodyPath);assert.equal(createHash('sha256').update(body).digest('hex'),p.bodySha256);assert.equal((body.toString('utf8').match(/class="news-card"/g)??[]).length,20);assert.ok(Object.values(p.fidelity).every(Boolean));
  const page=r.archivePages.find(x=>x.materialId===p.id);assert.ok(page);assert.equal(page.entryIds.length,20);assert.equal(page.terminalEvidence,null);assert.ok(page.captureIds.includes(p.captureId));
});
test('reviewed archive: eight observations, original source order and open boundary, exact article returns',()=>{
  validateArchives(r);assert.equal(receipt.entryObservations,160);assert.equal(r.archiveEntries.length,160);assert.equal(receipt.archiveBoundariesClosed,false);
  for(const a of r.archives){assert.equal(a.boundaryState,'open');assert.deepEqual(a.pageIds.map(id=>r.archivePages.find(p=>p.id===id).position),[0,1,2,11]);}
  for(const p of r.archivePages)assert.deepEqual(p.entryIds.map(id=>r.archiveEntries.find(e=>e.id===id).sourceOrder),Array.from({length:20},(_,i)=>i));
  const html=renderArchiveReturns(r,'news-kyrgyzstan');assert.ok(html.includes('index.html'));assert.ok(html.includes('page1/index.html'));assert.ok(!html.includes('page11/index.html'));
});
