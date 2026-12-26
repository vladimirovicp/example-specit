import test from 'node:test';
import assert from 'node:assert/strict';
import { selectTextMaterial, compareSnapshotVariants } from '../../tools/migration/review-material.mjs';
const text=value=>({type:'text',value});
const el=(tag,children=[],values={})=>({type:'element',tag,children,attrs:Object.entries(values).map(([name,value])=>({name,value}))});
const parsed=children=>({root:el('td',children,{id:'Main_Text'}),issues:[],activeBodyNodes:0});
const options={id:'synthetic-text',title:'Synthetic source',sourceUrl:'https://www.microbe.ru/synthetic/'};
const basic=()=>parsed([el('h1',[text(options.title)]),el('p',[text('Year 2024.'),el('br'),text('Second paragraph 42.')])]);

test('material selection: exact source boundary/text, paragraphs, immutable input, no automatic approval',()=>{
  const p=basic(),before=JSON.stringify(p),result=selectTextMaterial(p,options);
  assert.equal(result.audit.textPreserved,true);assert.match(result.html,/2024/);assert.match(result.html,/42/);
  assert.ok(!result.html.includes('<h1>'));assert.equal(result.proposedExtent,'full');assert.equal(result.reviewed,false);
  assert.equal(JSON.stringify(p),before);assert.equal(result.uses.length,0);
});

test('material selection: existing underscore Section IDs remain stable',()=>{
  assert.equal(selectTextMaterial(basic(),{...options,id:'text-institute-pro_epid'}).reviewed,false);
  assert.equal(selectTextMaterial(basic(),{...options,id:'text-education-sveden-eduStand'}).reviewed,false);
});
for(const [label,change]of[
  ['different H1',p=>p.root.children[0].children[0].value='Other'],
  ['two H1',p=>p.root.children.push(el('h1',[text(options.title)]))],
  ['wrong boundary',p=>p.root.attrs=[]],
  ['active script',p=>p.root.children.push(el('script',[text('x')]))],
  ['form',p=>p.root.children.push(el('form',[el('input')]))],
  ['image requires separate review',p=>p.root.children.push(el('img',[],{src:'/image.jpg',alt:'Image'}))],
  ['data table requires separate review',p=>p.root.children.push(el('table',[el('tr',[el('td',[text('Value')])])]))],
  ['hidden text',p=>p.root.children.push(el('p',[text('Hidden')],{hidden:''}))],
  ['unsupported source root presentation',p=>p.root.attrs.push({name:'background',value:'/source-image.jpg'})],
  ['unknown presentation',p=>p.root.children.push(el('p',[text('Hidden')],{style:'display:none'}))],
  ['event',p=>p.root.children.push(el('p',[text('Event')],{onclick:'x'}))],
  ['unsafe link',p=>p.root.children.push(el('a',[text('Bad')],{href:'javascript:void(0)'}))],
  ['HTTP not rewritten',p=>p.root.children.push(el('a',[text('Plain HTTP')],{href:'http://example.test/'}))],
  ['mail link requires separate review',p=>p.root.children.push(el('a',[text('Mail')],{href:'mailto:synthetic@example.test'}))],
  ['unnamed link',p=>p.root.children.push(el('a',[],{href:'/synthetic/'}))],
  ['source parser issue',p=>p.issues.push({code:'unresolved-entity'})],
])test('material selection refuses '+label,()=>{const p=basic();change(p);assert.throws(()=>selectTextMaterial(p,options));});

test('material selection: all document labels/URLs/order remain, external documents are not full local transfer',()=>{
  const p=basic();p.root.children.push(el('p',[el('a',[text('Full long document label')],{href:'/files/doc.pdf',title:'Source title'}),el('a',[text('Exact variant')],{href:'/sveden/sveden/paid_edu'})]));
  const r=selectTextMaterial(p,options);assert.equal(r.uses.length,2);assert.equal(r.proposedExtent,'excerpt');
  assert.equal(r.uses[0].resolvedUrl,'https://www.microbe.ru/files/doc.pdf');assert.equal(r.uses[1].originalHref,'/sveden/sveden/paid_edu');assert.match(r.html,/Full long document label/);
});

test('material selection: only empty immediately duplicated href can be removed with an audit count',()=>{
  const p=basic();p.root.children.push(el('p',[el('a',[text('Full charter label')],{href:'/charter.pdf'}),el('a',[],{href:'/charter.pdf'})]));
  const r=selectTextMaterial(p,options);assert.equal(r.uses.length,1);assert.equal(r.audit.emptyDuplicateLinksRemoved,1);assert.equal(r.audit.textPreserved,true);
  p.root.children.at(-1).children[1].attrs[0].value='/different.pdf';assert.throws(()=>selectTextMaterial(p,options));
});

test('variant evidence: equal bytes alone do not prove equal targets for a relative href',()=>{
  const bytes=Buffer.from('same synthetic snapshot');const root=basic();root.root.children.push(el('a',[text('Relative')],{href:'document.pdf'}));
  assert.throws(()=>compareSnapshotVariants({leftBytes:bytes,rightBytes:bytes,left:root,right:root,leftUrl:'https://www.microbe.ru/one/',rightUrl:'https://www.microbe.ru/main/one/'}),/resolved/);
});
test('variant evidence: bytes, material tree and resolved references must agree, no path heuristic',()=>{
  const bytes=Buffer.from('same synthetic snapshot'),root=basic();root.root.children.push(el('a',[text('Absolute')],{href:'/files/doc.pdf'}));
  const o={leftBytes:bytes,rightBytes:bytes,left:root,right:root,leftUrl:'https://www.microbe.ru/one/',rightUrl:'https://www.microbe.ru/other/'};
  assert.equal(compareSnapshotVariants(o).method,'identical-snapshot-and-resolved-material-references');
  assert.throws(()=>compareSnapshotVariants({...o,rightBytes:Buffer.from('another edition')}),/bytes/);
  const altered=structuredClone(root);altered.root.children[1].children[0].value='Different';assert.throws(()=>compareSnapshotVariants({...o,right:altered}),/tree/);
});
