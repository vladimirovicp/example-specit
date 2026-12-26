import test from 'node:test';
import assert from 'node:assert/strict';
import { validateArchives, renderArchiveReturns } from '../../tools/site/archives.mjs';
const fixture=()=>({archives:[{id:'a',kind:'updates',title:'Updates',pageIds:['p0','p1'],orderingRule:'source-order',boundaryState:'open'}],
  materials:[{id:'target',targetPath:'about/deep/index.html',contentState:'reviewed'},{id:'root',targetPath:'update/index.html',contentState:'reviewed',sectionId:'updates'},{id:'page1',targetPath:'update/page1/index.html',contentState:'reviewed',sectionId:'updates'}],
  archivePages:[{id:'p0',archiveId:'a',materialId:'root',position:0,entryIds:['e0','e1'],addressIds:['addr0'],captureIds:['c0'],paginationAddressIds:['addr1'],reviewState:'reviewed',terminalEvidence:null},
    {id:'p1',archiveId:'a',materialId:'page1',position:1,entryIds:['e2'],addressIds:['addr1'],captureIds:['c1'],paginationAddressIds:['addr0'],reviewState:'reviewed',terminalEvidence:null}],
  archiveEntries:[{id:'e0',archiveId:'a',pageId:'p0',entryKind:'update-event',sourceLabel:'Update one',publishedAt:'2026-01-02',sourceOrder:0,sourceAddressIds:['targetAddress'],targetMaterialId:'target',reviewState:'reviewed'},
    {id:'e1',archiveId:'a',pageId:'p0',entryKind:'update-event',sourceLabel:'Update two',publishedAt:'2026-01-02',sourceOrder:1,sourceAddressIds:['targetAddress'],targetMaterialId:'target',reviewState:'reviewed'},
    {id:'e2',archiveId:'a',pageId:'p1',entryKind:'update-event',sourceLabel:'Earlier observation',publishedAt:'2025-12-01',sourceOrder:0,sourceAddressIds:['targetAddress'],targetMaterialId:'target',reviewState:'reviewed'}]});

test('archive: repeated target, equal dates and root/page1 observations do not collapse entries or close boundary',()=>{
  const r=fixture(),before=JSON.stringify(r);validateArchives(r);assert.equal(r.archiveEntries.length,3);assert.equal(r.archives[0].boundaryState,'open');assert.equal(JSON.stringify(r),before);
  const html=renderArchiveReturns(r,'target');assert.match(html,/\.\.\/\.\.\/update\/index.html/);assert.match(html,/\.\.\/\.\.\/update\/page1\/index.html/);assert.equal((html.match(/<a /g)??[]).length,2);
});
for(const[label,change]of[
  ['missing listed page',r=>r.archives[0].pageIds.pop()],
  ['orphan page',r=>r.archivePages[0].archiveId='unknown'],
  ['missing listed entry',r=>r.archivePages[0].entryIds.pop()],
  ['order changed',r=>r.archivePages[0].entryIds.reverse()],
  ['equal order',r=>r.archiveEntries[1].sourceOrder=0],
  ['invalid calendar date',r=>r.archiveEntries[1].publishedAt='2026-02-30'],
  ['unknown kind',r=>r.archiveEntries[1].entryKind='publication'],
  ['empty label',r=>r.archiveEntries[1].sourceLabel=''],
  ['false ready target',r=>r.materials[0].contentState='draft'],
  ['false terminal marker',r=>r.archivePages[0].terminalEvidence='page11-is-last'],
  ['no source capture',r=>r.archivePages[0].captureIds=[]],
])test('archive refuses '+label,()=>{const r=fixture();change(r);assert.throws(()=>validateArchives(r),/Archive/i);});

test('archive returns: absent membership gives no invented source list',()=>{
  const r=fixture();r.archiveEntries.forEach(e=>e.targetMaterialId=null);assert.equal(renderArchiveReturns(r,'target'),'');
});
