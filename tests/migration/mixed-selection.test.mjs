import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { selectReferenceMaterial } from '../../tools/migration/review-reference.mjs';
import { tableCellProjection } from '../../tools/migration/review-table.mjs';
const text = value => ({ type: 'text', value });
const el = (tag, children = [], values = {}) => ({ type: 'element', tag, children, attrs: Object.entries(values).map(([name, value]) => ({ name, value })) });
const row = labels => el('tr', labels.map(v => el('td', [text(v)])));
const table = rows => el('table', [el('tbody', rows)], { border: '1' });
const source = () => ({ root: el('td', [el('h1', [text('Synthetic mixed')]), el('p', [text('Source 42. '), el('a', [text('synthetic@example.test')], { href: 'mailto:synthetic@example.test' })]), table([row(['Code', 'Count']), row(['A', '17'])])], { id: 'Main_Text' }), issues: [], activeBodyNodes: 0 });
const pin = (p, path, extra = {}) => { let n = p.root; for (const i of path) n = n.children[i]; return { path, sha256: createHash('sha256').update(JSON.stringify(n)).digest('hex'), ...extra }; };
const options = p => ({ id: 'mixed-example', title: 'Synthetic mixed', sourceUrl: 'https://www.microbe.ru/synthetic/', inertLinks: [pin(p, [1, 1])], omissions: [], tables: [{ rows: 2, columns: 2, headerRows: 1, rowHeaderColumn: 0, groupRows: [], caption: 'Synthetic source table' }] });

test('mixed selection: reference projection outside data tables preserves every source cell/span and text', () => {
  const p = source(), before = JSON.stringify(p), r = selectReferenceMaterial(p, options(p));
  assert.equal(JSON.stringify(p), before); assert.equal(r.reviewed, false); assert.equal(r.proposedExtent, 'excerpt');
  assert.equal(r.audit.inertMailReferences, 1); assert.equal(r.audit.sourceTables, 1); assert.equal(r.audit.sourceRows, 2);
  assert.deepEqual(tableCellProjection(r.expected.root), tableCellProjection(p.root)); assert.ok(r.audit.retainedSourceTextPreserved);
  assert.match(r.html, /headers="/); assert.ok(!r.html.includes('href="mailto:'));
});

test('mixed selection: explicit layout flow keeps both source cells in order, not a missing or invented data table', () => {
  const p = source(); p.root.children.push(table([row(['First list 11.', 'Second list 22.'])]));
  const o = options(p); o.layoutFlows = [pin(p, [3], { rows: 1, columns: 2 })];
  const r = selectReferenceMaterial(p, o); assert.equal(r.audit.sourceTables, 1); assert.equal(r.audit.layoutFlows.length, 1);
  assert.equal(r.audit.layoutFlows[0].cells, 2); assert.equal(r.audit.layoutFlows[0].textAndOrderPreserved, true);
  assert.ok(r.html.indexOf('First list 11.') < r.html.indexOf('Second list 22.'));
  assert.equal((r.html.match(/<table/g) ?? []).length, 1); assert.equal(r.audit.omittedTables, 0);
});

for (const [label, change] of [
  ['changed layout node hash', (p, o) => { p.root.children[3].children[0].children[0].children[0].children[0].value = 'Changed'; }],
  ['multiple layout rows', (p, o) => { p.root.children[3].children[0].children.push(row(['More', 'Data'])); o.layoutFlows[0] = pin(p, [3], { rows: 1, columns: 2 }); }],
  ['layout has cell span', (p, o) => { p.root.children[3].children[0].children[0].children[0].attrs.push({ name: 'colspan', value: '2' }); o.layoutFlows[0] = pin(p, [3], { rows: 1, columns: 2 }); }],
  ['layout has a source header', (p, o) => { p.root.children[3].children[0].children[0].children[0].tag = 'th'; o.layoutFlows[0] = pin(p, [3], { rows: 1, columns: 2 }); }],
  ['missing explicit table mode', (p, o) => { delete o.tables; }],
  ['wrong data grid policy', (p, o) => { o.tables[0].columns = 3; }],
  ['nested table', (p, o) => { p.root.children[3].children[0].children[0].children[0].children.push(table([row(['Nested', 'Data'])])); o.layoutFlows[0] = pin(p, [3], { rows: 1, columns: 2 }); }],
]) test('mixed selection refuses ' + label, () => {
  const p = source(); p.root.children.push(table([row(['First list.', 'Second list.'])]));
  const o = options(p); o.layoutFlows = [pin(p, [3], { rows: 1, columns: 2 })]; change(p, o);
  assert.throws(() => selectReferenceMaterial(p, o));
});

test('mixed selection refuses silently changing data-cell text to add a reference target', () => {
  const p = source(), o = options(p); p.root.children[2].children[0].children[1].children[1].children = [el('a', [text('Contact')], { href: 'mailto:other@example.test' })];
  o.inertLinks.push(pin(p, [2, 0, 1, 1, 0])); assert.throws(() => selectReferenceMaterial(p, o), /source data cells changed/);
});

test('mixed selection: exact unnamed external document retained alongside unchanged data tables', () => {
  const p = source(); p.root.children.push(el('p', [el('a', [], { href: '/distinct.pdf' })]));
  const o = options(p); o.unnamedLinks = [pin(p, [3, 0])];
  const r = selectReferenceMaterial(p, o); assert.equal(r.audit.interfaceNamedLinks, 1);
  assert.equal(r.uses.at(-1).originalHref, '/distinct.pdf'); assert.equal(r.audit.sourceTables, 1);
  assert.deepEqual(tableCellProjection(r.expected.root), tableCellProjection(p.root));
});
