import test from 'node:test';
import assert from 'node:assert/strict';
import { reviewProjection } from '../../tools/migration/review.mjs';

const text=value=>({type:'text',value});
const element=(tag,children=[],attrs={})=>({type:'element',tag,attrs:Object.entries(attrs).map(([name,value])=>({name,value})),children});
const parsed=root=>({root,activeBodyNodes:0});
const base='https://www.microbe.ru/about/';
function fixture(){
 const children=[element('h1',[text('Heading')]),element('p',[text('Value 12.5 units')],{id:'part'}),
  element('table',[element('tbody',[element('tr',[element('th',[text('Name')],{id:'name',scope:'col'}),element('td',[text('Value')],{headers:'name',colspan:'2'})])])]),
  element('a',[text('Next')],{href:'/next/#part'})];
 return {source:parsed(element('td',children,{class:'main',width:'100%'})),candidate:parsed(element('body',structuredClone(children))),sourceUrl:base};
}
test('projection review: compares decoded text, table semantics, headings, IDs and resolved links without approving publication',()=>{
 const f=fixture();f.candidate.root.children.at(-1).attrs[0].value='https://www.microbe.ru/next/#part';
 const result=reviewProjection(f);
 assert.ok(Object.values(result.checks).every(Boolean));assert.equal(result.sourceLayoutCellNeedsNormalization,true);
 assert.equal(result.manualReviewRequired,true);assert.equal(result.reviewed,false);assert.equal(result.contentExtent,null);
 assert.equal(result.sourceCounts.tables,1);assert.equal(result.sourceCounts.webLinks,1);
});
for(const [label,change,key] of [
 ['lost numeric text',f=>{f.candidate.root.children[1].children[0].value='Value 12.6 units';},'normalizedTextEqual'],
 ['changed span',f=>{f.candidate.root.children[2].children[0].children[0].children[1].attrs.find(a=>a.name==='colspan').value='1';},'tableSemanticsEqual'],
 ['changed link',f=>{f.candidate.root.children.at(-1).attrs[0].value='/different/';},'webLinksEqual'],
 ['lost anchor',f=>{f.candidate.root.children[1].attrs=[];},'idsEqual'],
 ['changed heading',f=>{f.candidate.root.children[0].tag='h2';},'headingsEqual'],
]) test(`projection review detects ${label} without silently fixing the candidate`,()=>{
 const f=fixture();change(f);const before=JSON.stringify(f);const result=reviewProjection(f);
 assert.equal(result.checks[key],false);assert.equal(JSON.stringify(f),before);assert.equal(result.reviewed,false);
});
test('projection review: images/hidden/presentation and unsupported elements remain review flags even with equal text',()=>{
 const source=parsed(element('td',[element('p',[text('Kept')],{hidden:'',style:'display:none'}),element('img',[],{src:'/missing.png',alt:'Picture'}),element('font',[text('Text')],{color:'red'})],{class:'main'}));
 const candidate=parsed(element('body',[element('p',[text('Kept')]),text('Picture'),text('Text')]));
 const result=reviewProjection({source,candidate,sourceUrl:base});
 assert.equal(result.checks.normalizedTextEqual,true);assert.equal(result.sourceCounts.images,1);
 assert.equal(result.sourceAttributeKinds.hidden,1);assert.equal(result.sourceAttributeKinds.style,1);
 assert.equal(result.sourceOtherElements.font,1);assert.equal(result.manualReviewRequired,true);
});
test('projection review: blocked link diagnostics never expose credentials, token values or contact text',()=>{
 const source=parsed(element('td',[element('a',[text('Label')],{href:'/file?token=private-token-marker'}),element('a',[text('Contact')],{href:'mailto:private-contact-marker@example.invalid'})],{class:'main'}));
 const candidate=parsed(element('body',[text('Label'),text('Contact')]));
 const result=reviewProjection({source,candidate,sourceUrl:base});
 assert.equal(result.checks.normalizedTextEqual,true);assert.ok(result.sourceCounts.nonWebOrBlockedLinks>0);
 assert.ok(!/private-token-marker|private-contact-marker/.test(JSON.stringify(result)));
});
test('projection review refuses missing/inconsistent inert input instead of declaring an empty comparison passed',()=>{
 for(const change of [f=>{f.source.root=null;},f=>{f.candidate.activeBodyNodes=1;}]){
  const f=fixture();change(f);assert.throws(()=>reviewProjection(f),/review/);
 }
});
