import test from 'node:test';
import assert from 'node:assert/strict';
import { reviewBaselineSelection } from '../../tools/migration/review-baseline.mjs';

const text = value => ({ type: 'text', value });
const el = (tag, children = [], attrs = {}) => ({ type: 'element', tag, children, attrs: Object.entries(attrs).map(([name,value]) => ({ name,value })) });
const parsed = (children, attrs = { id: 'Main_Text' }) => ({ root: el('td',children,attrs), activeBodyNodes: 0, issues: [], references: [] });
const options = { id: 'about', title: 'Synthetic title', sourceUrl: 'https://www.microbe.ru/about/' };

test('baseline review: explicit material boundary removes only matching H1, preserves numeric text, splits legacy BR paragraphs', () => {
  const input = parsed([el('h1',[text(options.title)]),el('p',[text('Year 1918.'),el('br'),text('\n34 people.')])]);
  const before = JSON.stringify(input); const result = reviewBaselineSelection(input,options);
  assert.match(result.html,/1918/); assert.match(result.html,/34 people/); assert.ok(!result.html.includes('<h1>'));
  assert.equal(result.audit.textPreserved,true); assert.equal(result.audit.omittedImages,0);
  assert.equal(result.contentExtent,'full'); assert.equal(JSON.stringify(input),before);
});

for (const [label, change] of [
  ['different H1', p => { p.root.children[0].children[0].value = 'Different title'; }],
  ['two H1', p => { p.root.children.push(structuredClone(p.root.children[0])); }],
  ['wrong boundary', p => { p.root.attrs = []; }],
  ['active element', p => { p.root.children.push(el('script',[text('synthetic')])); }],
  ['hidden text', p => { p.root.children.push(el('p',[text('concealed')],{hidden:''})); }],
  ['unsafe link', p => { p.root.children.push(el('a',[text('Unsafe')],{href:'javascript:void(0)'})); }],
]) test(`baseline review refuses ${label}, does not silently call it reviewed`, () => {
  const p = parsed([el('h1',[text(options.title)]),el('p',[text('Source text')])]);change(p);
  assert.throws(()=>reviewBaselineSelection(p,options));
});

test('baseline review: missing article illustration explicitly stays excerpt, publication date checked, empty image block not published', () => {
  const p=parsed([el('h1',[text('Article')]),el('p',[text('11.11.2026')]),el('p',[text('34 participants.')]),el('p',[el('img',[],{src:'/image.jpg',alt:''})])]);
  const result=reviewBaselineSelection(p,{id:'news-kyrgyzstan',title:'Article',publishedAt:'2026-11-11',sourceUrl:'https://www.microbe.ru/news/example/'});
  assert.equal(result.contentExtent,'excerpt');assert.equal(result.audit.omittedImages,1);assert.ok(!result.html.includes('<img'));
  assert.match(result.html,/34 participants/);assert.ok(!result.html.includes('11.11.2026'));
  assert.throws(()=>reviewBaselineSelection(p,{id:'news-kyrgyzstan',title:'Article',publishedAt:'2026-11-12',sourceUrl:'https://www.microbe.ru/news/example/'}));
});

test('baseline review: HTTPS links retained with stable distinct Use IDs, no local file invented', () => {
  const p=parsed([el('h1',[text('Education')]),el('p',[el('a',[text('Document PDF')],{href:'/files/doc.pdf'}),text(' '),el('a',[text('Section')],{href:'/sveden/example/'})])]);
  const result=reviewBaselineSelection(p,{id:'education',title:'Education',sourceUrl:'https://www.microbe.ru/sveden/'});
  assert.equal(result.uses.length,2);assert.notEqual(result.uses[0].contentId,result.uses[1].contentId);
  assert.equal(result.uses[0].resolvedUrl,'https://www.microbe.ru/files/doc.pdf');assert.equal(result.contentExtent,'excerpt');
});

test('baseline review: simple news layout table becomes dated list, duplicate summary preserved and order unchanged', () => {
  const entry=(date,title)=> {
    const cell=el('td',[el('p',[text(date)]),el('a',[text(title)],{href:'/news/'+title+'/'}),el('p',[text(title)])]);
    return el('table',[el('tbody',[el('tr',[cell])])]);
  };
  const p=parsed([el('h1',[text('News')]),entry('11.11.2026','First'),entry('11.11.2026','Second')]);
  const result=reviewBaselineSelection(p,{id:'news',title:'News',sourceUrl:'https://www.microbe.ru/news/'});
  assert.equal(result.audit.newsEntries,2);assert.equal(result.audit.layoutTablesConverted,2);assert.equal(result.audit.textPreserved,true);
  assert.ok(result.html.indexOf('First')<result.html.indexOf('Second'));assert.ok(!result.html.includes('<table'));
  assert.equal(result.contentExtent,'excerpt');
  p.root.children[1].children[0].children[0].children.push(el('td',[text('extra cell')]));
  assert.throws(()=>reviewBaselineSelection(p,{id:'news',title:'News',sourceUrl:'https://www.microbe.ru/news/'}));
});

test('direction root: KNS explicitly excludes roster table, never claims a full transfer',()=>{
  const p=parsed([el('h1',[text('Council')]),el('p',[text('History 2005.'),el('br'),text('Five commissions.')]),el('table',[el('tbody',[el('tr',[el('td',[text('Synthetic roster not part of this excerpt')])])])])]);
  const r=reviewBaselineSelection(p,{id:'kns-root',title:'Council',sourceUrl:'https://www.microbe.ru/kns/'});
  assert.equal(r.contentExtent,'excerpt');assert.match(r.html,/2005/);assert.ok(!r.html.includes('Synthetic roster'));assert.equal(r.audit.sourceTablesNotIncluded,1);
});

test('direction root: consortium heading becomes H2 without rewriting label, source H1 remains exact',()=>{
  const p=parsed([el('h1',[text('Consortium')]),el('h4',[text('Full long source label')]),el('p',[text('Source 2024.')])]);
  const r=reviewBaselineSelection(p,{id:'consortium-root',title:'Consortium',sourceUrl:'https://www.microbe.ru/consorti/'});
  assert.match(r.html,/<h2>Full long source label<\/h2>/);assert.equal(r.contentExtent,'excerpt');assert.equal(r.audit.textPreserved,true);
});
