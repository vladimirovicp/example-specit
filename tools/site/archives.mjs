import assert from 'node:assert/strict';
import { posix } from 'node:path';
import { escapeText } from './render.mjs';
const same=(a,b,label)=>assert.deepEqual(a,b,'Archive: '+label);
const named=value=>typeof value==='string'&&value.trim().length>0&&value===value.trim();
function day(value){assert.ok(typeof value==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(value),'ArchiveEntry: exact source day');const d=new Date(value+'T00:00:00.000Z');assert.ok(Number.isFinite(d.valueOf())&&d.toISOString().slice(0,10)===value,'ArchiveEntry: calendar day');}

export function validateArchives(registry){
  const archives=new Map(registry.archives.map(a=>[a.id,a])),pages=new Map(registry.archivePages.map(p=>[p.id,p])),materials=new Map(registry.materials.map(m=>[m.id,m]));
  for(const a of archives.values()){
    assert.ok(named(a.title)&&['news','updates','other'].includes(a.kind)&&a.orderingRule==='source-order','Archive: title/kind/source-order');
    assert.ok(['open','reviewed','blocked'].includes(a.boundaryState),'Archive: boundary state');
    const own=registry.archivePages.filter(p=>p.archiveId===a.id).sort((x,y)=>x.position-y.position);
    assert.equal(new Set(own.map(p=>p.position)).size,own.length,'ArchivePage: position collision');same(a.pageIds,own.map(p=>p.id),'complete ordered page IDs');
  }
  for(const p of pages.values()){
    assert.ok(archives.has(p.archiveId),'ArchivePage: known archive');assert.ok(Number.isSafeInteger(p.position)&&p.position>=0,'ArchivePage: position');
    assert.ok(['observed','reviewed','blocked'].includes(p.reviewState),'ArchivePage: review state');
    assert.equal(p.terminalEvidence,null,'ArchivePage: terminal evidence not implemented; cannot assert a closed boundary');
    assert.ok(p.addressIds.length&&p.captureIds.length,'ArchivePage: source addresses/captures');
    assert.ok(materials.has(p.materialId)&&(p.reviewState!=='reviewed'||materials.get(p.materialId).contentState==='reviewed'),'ArchivePage: ready material');
    const own=registry.archiveEntries.filter(e=>e.pageId===p.id).sort((x,y)=>x.sourceOrder-y.sourceOrder);
    same(p.entryIds,own.map(e=>e.id),'complete source entry order');
    assert.equal(new Set(own.map(e=>e.sourceOrder)).size,own.length,'ArchiveEntry: source order collision');
  }
  for(const e of registry.archiveEntries){
    const p=pages.get(e.pageId),a=archives.get(e.archiveId);assert.ok(p&&a&&p.archiveId===e.archiveId,'ArchiveEntry: matching page/archive');
    assert.ok(named(e.sourceLabel)&&Number.isSafeInteger(e.sourceOrder)&&e.sourceOrder>=0&&e.sourceAddressIds.length,'ArchiveEntry: label/order/source');day(e.publishedAt);
    assert.ok(['observed','reviewed','blocked'].includes(e.reviewState),'ArchiveEntry: review state');
    assert.ok(['publication','update-event'].includes(e.entryKind)&&(a.kind==='other'||e.entryKind===(a.kind==='updates'?'update-event':'publication')),'ArchiveEntry: entry kind');
    if(e.targetMaterialId!==null)assert.ok(materials.get(e.targetMaterialId)?.contentState==='reviewed','ArchiveEntry: reviewed target required');
  }
}

export function renderArchiveReturns(registry,materialId){
  const current=registry.materials.find(m=>m.id===materialId);assert.ok(current,'Archive return: material');
  const ids=new Set(registry.archiveEntries.filter(e=>e.targetMaterialId===materialId&&e.reviewState==='reviewed').map(e=>e.pageId));
  if(!ids.size)return'';
  const pages=registry.archivePages.filter(p=>ids.has(p.id)&&p.reviewState==='reviewed');
  const links=pages.map(p=>{const a=registry.archives.find(a=>a.id===p.archiveId),m=registry.materials.find(m=>m.id===p.materialId);assert.ok(a&&m?.contentState==='reviewed','Archive return: ready page');
    const path=posix.relative(posix.dirname(current.targetPath),m.targetPath),href=path.startsWith('../')?path:'./'+path;
    const label=a.title+' — '+(p.position===0?'начальная страница':'страница '+p.position);
    return`<li><a href="${href}">${escapeText(label)}</a></li>`;});
  return`<section class="article-return"><h2>Материал в сохранённых списках</h2><ul>${links.join('')}</ul></section>`;
}
