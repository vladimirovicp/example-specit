import test from 'node:test';
import assert from 'node:assert/strict';
import { registryFixture } from './registry-fixture.mjs';
import { validateSections, renderSectionNavigation } from '../../tools/site/sections.mjs';
import { validateRegistry } from '../../tools/site/check.mjs';
import { prepareRegistrySite } from '../../tools/site/prepare-registry.mjs';
import { readBoundedFile } from '../../tools/migration/files.mjs';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const check = f => validateSections(f.registry);
function addSection(f, id='deep', parentId='about') {
  const section={id,title:'Очень длинное название подраздела <не разметка> & полный текст',parentId,order:0,kind:'section',landingMaterialId:null,
    sourceAddressIds:['ADDR-004'],childrenOrder:[],structureState:'observed',issueIds:['section-structure-pending']};
  f.registry.sections.push(section);f.registry.sections.find(s=>s.id===parentId).childrenOrder.push(id);return section;
}
test('sections: four source directions, parent chains and exact child order validated without mutation',()=>{
  const f=registryFixture();addSection(f);const before=JSON.stringify(f.registry);
  const result=check(f);assert.equal(result.roots.length,4);assert.deepEqual(result.ancestors.get('deep'),['institute','about']);
  assert.equal(JSON.stringify(f.registry),before);
});

for(const [label,change]of[
  ['empty title',f=>{f.registry.sections[0].title=' ';}],
  ['invalid kind',f=>{f.registry.sections[0].kind='fake';}],
  ['unknown state',f=>{f.registry.sections[0].structureState='ready';}],
  ['negative order',f=>{f.registry.sections[0].order=-1;}],
  ['duplicate sibling order',f=>{f.registry.sections.find(s=>s.id==='about').order=0;}],
  ['missing source',f=>{f.registry.sections[0].sourceAddressIds=[];}],
  ['unknown source',f=>{f.registry.sections[0].sourceAddressIds=['absent'];}],
  ['missing parent',f=>{f.registry.sections.find(s=>s.id==='about').parentId='absent';}],
  ['self cycle',f=>{f.registry.sections.find(s=>s.id==='about').parentId='about';}],
  ['disconnected cycle',f=>{const a=f.registry.sections.find(s=>s.id==='about'),b=f.registry.sections.find(s=>s.id==='education');a.parentId=b.id;b.parentId=a.id;a.childrenOrder=[b.id];b.childrenOrder=[a.id];}],
  ['lost child',f=>{f.registry.sections[0].childrenOrder.pop();}],
  ['wrong child order',f=>{f.registry.sections[0].childrenOrder.reverse();}],
  ['duplicate child',f=>{f.registry.sections[0].childrenOrder.push('about');}],
  ['wrong landing section',f=>{f.registry.sections.find(s=>s.id==='about').landingMaterialId='news';}],
  ['missing direction',f=>{f.registry.sections=f.registry.sections.filter(s=>s.id!=='kspp');}],
  ['fifth direction',f=>{f.registry.sections.push({...f.registry.sections[1],id:'fifth',order:4});}],
  ['nested direction',f=>{f.registry.sections[1].parentId='institute';}],
  ['unknown material section',f=>{f.registry.materials[0].sectionId='absent';}],
])test(`sections refuse ${label} before site staging`,()=>{
  const f=registryFixture();change(f);assert.throws(()=>check(f),/Section|section|direction/);
  f.save();assert.throws(()=>prepareRegistrySite({projectRoot:f.projectRoot,mode:'preview'}));
  assert.ok(!existsSync(join(f.projectRoot,'.generated/site')));
});

test('navigation: priorities and four directions, static no-JS directory, named unavailable text not fake links',()=>{
  const f=registryFixture();addSection(f);const nav=renderSectionNavigation(f.registry,'about');
  assert.match(nav.primary,/site-navigation__link/);assert.match(nav.primary,/aria-current="page"/);
  assert.match(nav.directory,/<details/);assert.match(nav.directory,/<summary>Все направления и разделы<\/summary>/);
  assert.equal((nav.directory.match(/class="section-directory__direction"/g)??[]).length,4);
  assert.match(nav.directory,/&lt;не разметка&gt; &amp;/);assert.match(nav.directory,/Ещё не перенесено/);
  assert.ok(!/href="#"|javascript:|aria-disabled|<button|<script/.test(nav.directory));
  assert.match(nav.breadcrumbs,/\.\.\/index.html/);assert.match(nav.context,/Содержание раздела/);
});

test('navigation: article never makes News current; breadcrumb includes direct parent and self without duplicate landing',()=>{
  const f=registryFixture();const nav=renderSectionNavigation(f.registry,'news-kyrgyzstan');
  assert.ok(!nav.primary.includes('aria-current'));assert.match(nav.breadcrumbs,/\.\.\/index.html/);
  assert.equal((nav.breadcrumbs.match(/aria-current="page"/g)??[]).length,1);
  assert.match(nav.parentLink,/К разделу «Новости»/);assert.ok(!nav.directory.includes('aria-current="page"'));
});

test('navigation: reviewed extra direction and nested landing become local only when ready; pending route is not emitted',()=>{
  const f=registryFixture();const deep=addSection(f);const material=f.addMaterial('nested','about/deep/index.html');
  material.sectionId=deep.id;deep.landingMaterialId=material.id;
  let nav=renderSectionNavigation(f.registry,'nested');assert.match(nav.directory,/href="\.\.\/index.html">Об институте/);assert.match(nav.parentLink,/\.\.\/index.html/);
  material.contentState='draft';nav=renderSectionNavigation(f.registry,'about');assert.ok(!nav.directory.includes('deep/index.html'));
  assert.throws(()=>renderSectionNavigation(f.registry,'nested'),/ready/);
});

test('Section validation is integrated into registry, not only renderer',()=>{
  const f=registryFixture();f.registry.sections[0].title='';
  assert.throws(()=>validateRegistry(f.registry,{mode:'preview',readEvidence:p=>readBoundedFile(f.projectRoot,p,32*1024*1024)}),/Section/);
});

test('prepared page includes directory, branch and breadcrumbs in trusted body; pilot template remains unchanged',()=>{
  const f=registryFixture();addSection(f);f.save();const prepared=prepareRegistrySite({projectRoot:f.projectRoot,mode:'preview'});
  const html=readFileSync(join(prepared.siteRoot,'about/index.html'),'utf8');
  assert.match(html,/Все направления и разделы/);assert.match(html,/section-directory/);assert.match(html,/section-context/);
  assert.match(html,/Содержание раздела/);assert.ok(!html.includes('href="./deep/'));
});

test('article outside News returns to its own section, never invents a News parent',()=>{
  const f=registryFixture();const material=f.addMaterial('reference-article','about/article/index.html');material.kind='article';f.save();
  const prepared=prepareRegistrySite({projectRoot:f.projectRoot,mode:'preview'});
  const html=readFileSync(join(prepared.siteRoot,material.targetPath),'utf8');
  assert.match(html,/К разделу «Об институте»/);assert.ok(!html.includes('К списку новостей'));
});
