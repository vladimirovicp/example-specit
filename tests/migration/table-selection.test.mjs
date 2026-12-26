import test from 'node:test';
import assert from 'node:assert/strict';
import { selectTableMaterial, tableCellProjection } from '../../tools/migration/review-table.mjs';
const text=value=>({type:'text',value});
const el=(tag,children=[],values={})=>({type:'element',tag,children,attrs:Object.entries(values).map(([name,value])=>({name,value}))});
const row=(values)=>el('tr',values.map(v=>typeof v==='string'?el('td',[text(v)]):v));
const table=rows=>el('table',[el('tbody',rows)],{border:'1',width:'100%'});
const source=rows=>({root:el('td',[el('h1',[text('Synthetic table')]),el('p',[text('Source 2025.')]),table(rows)],{id:'Main_Text'}),issues:[],activeBodyNodes:0});
const options={id:'synthetic-table',title:'Synthetic table',sourceUrl:'https://www.microbe.ru/synthetic/',tables:[{rows:2,columns:2,headerRows:1,rowHeaderColumn:0,groupRows:[],caption:'Table by source'}]};
const simple=()=>source([row(['Name','Value']),row(['A','42'])]);

test('table selection: cell text/order/spans preserved, semantic headers and named keyboard scroll wrapper, no approval',()=>{
  const p=simple(),before=JSON.stringify(p),r=selectTableMaterial(p,options);
  assert.equal(r.reviewed,false);assert.equal(r.proposedExtent,'full');assert.equal(r.audit.cellProjectionPreserved,true);assert.equal(r.audit.sourceRows,2);
  assert.match(r.html,/role="group"/);assert.match(r.html,/tabindex="0"/);assert.match(r.html,/<th[^>]+scope="col"/);assert.match(r.html,/headers="/);assert.match(r.html,/>42</);
  assert.deepEqual(tableCellProjection(r.expected.root),tableCellProjection(p.root));assert.equal(JSON.stringify(p),before);
});

test('table selection: complex colspan/rowspan, parent column headers and source row groups remain linked',()=>{
  const p=source([row([el('td',[text('Year')],{rowspan:'2'}),el('td',[text('Income')],{colspan:'2'})]),row(['Federal','Paid']),row([el('td',[text('Amounts')],{colspan:'3'})]),row(['2025','10.00','20.00'])]);
  const r=selectTableMaterial(p,{...options,tables:[{rows:4,columns:3,headerRows:2,rowHeaderColumn:0,groupRows:[2],caption:'Financial source'}]});
  assert.equal(r.audit.cellProjectionPreserved,true);assert.match(r.html,/rowspan="2"/);assert.match(r.html,/colspan="2"/);assert.match(r.html,/scope="rowgroup"/);
  assert.match(r.html,/scope="colgroup"/);assert.deepEqual(tableCellProjection(r.expected.root),tableCellProjection(p.root));
});

test('table selection: explicitly added interface labels do not invent or replace source cells',()=>{
  const p=source([row(['','Chair','']),row(['1','Synthetic member','Synthetic organization'])]);
  const r=selectTableMaterial(p,{...options,tables:[{rows:2,columns:3,headerRows:0,groupRows:[0],rowHeaderColumn:0,addedColumnLabels:['Number','Participant','Organization'],caption:'Source roster'}]});
  assert.equal(r.audit.addedInterfaceColumnLabels,3);assert.equal(r.audit.cellProjectionPreserved,true);assert.match(r.html,/table-added-headings/);assert.match(r.html,/Synthetic member/);
});

for(const[label,change]of[
  ['different H1',(p,o)=>o.title='Different'],
  ['unexpected table count',(p,o)=>o.tables=[]],
  ['unexpected row count',(p,o)=>o.tables[0].rows=3],
  ['unexpected column count',(p,o)=>o.tables[0].columns=3],
  ['missing explicit headers',(p,o)=>o.tables[0].headerRows=0],
  ['false row group',(p,o)=>o.tables[0].groupRows=[1]],
  ['span overlap',(p)=>p.root.children[2].children[0].children[0].children[0].attrs.push({name:'rowspan',value:'2'})],
  ['zero span',(p)=>p.root.children[2].children[0].children[1].children[0].attrs.push({name:'colspan',value:'0'})],
  ['hidden source',(p)=>p.root.children[1].attrs.push({name:'hidden',value:''})],
  ['concealed style',(p)=>p.root.children[1].attrs.push({name:'style',value:'display:none'})],
  ['form',(p)=>p.root.children.push(el('form'))],
  ['image',(p)=>p.root.children.push(el('img',[],{src:'/missing.jpg',alt:'Source image'}))],
  ['nested table',(p)=>p.root.children[2].children[0].children[1].children[1].children.push(table([row(['Nested'])]))],
  ['HTTP not rewritten',(p)=>p.root.children.push(el('a',[text('HTTP')],{href:'http://example.test/'}))],
])test('table selection refuses '+label,()=>{const p=simple(),o=structuredClone(options);change(p,o);assert.throws(()=>selectTableMaterial(p,o),/table/i);});

test('table selection: external reference retained exactly, excerpt is not a local document',()=>{
  const p=simple();p.root.children.push(el('a',[text('Exact document')],{href:'/files/doc.pdf'}));const r=selectTableMaterial(p,options);
  assert.equal(r.uses[0].originalHref,'/files/doc.pdf');assert.equal(r.proposedExtent,'excerpt');assert.equal(r.uses[0].resolvedUrl,'https://www.microbe.ru/files/doc.pdf');
});
