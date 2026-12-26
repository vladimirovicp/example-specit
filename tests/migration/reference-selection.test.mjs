import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { selectReferenceMaterial } from '../../tools/migration/review-reference.mjs';
import { reviewedFragment } from '../../tools/site/fragment.mjs';

const text = value => ({ type: 'text', value });
const el = (tag, children = [], values = {}) => ({ type: 'element', tag, children, attrs: Object.entries(values).map(([name, value]) => ({ name, value })) });
const options = { id: 'synthetic-reference', title: 'Synthetic reference', sourceUrl: 'https://www.microbe.ru/synthetic/' };
const source = () => ({ root: el('td', [el('h1', [text(options.title)]), el('p', [text('Source 42. '), el('a', [text('synthetic@example.test')], { href: 'mailto:synthetic@example.test' }), el('br'), el('a', [text('Official resource')], { href: 'http://example.test/record?v=2' })])], { id: 'Main_Text' }), issues: [], activeBodyNodes: 0 });
const policy = (p, path, extra = {}) => {
  let node = p.root; for (const index of path) node = node.children[index];
  return { path, sha256: createHash('sha256').update(JSON.stringify(node)).digest('hex'), ...extra };
};
const settings = p => ({ ...options, inertLinks: [policy(p, [1, 1]), policy(p, [1, 3])], omissions: [] });

test('reference selection: immutable source, exact labels and targets visible, no new active schemes or approval', () => {
  const p = source(), before = JSON.stringify(p), r = selectReferenceMaterial(p, settings(p));
  assert.equal(JSON.stringify(p), before); assert.equal(r.reviewed, false); assert.equal(r.proposedExtent, 'excerpt');
  assert.equal(r.audit.retainedSourceTextPreserved, true); assert.equal(r.audit.inertMailReferences, 1); assert.equal(r.audit.inertHttpReferences, 1);
  assert.match(r.html, /synthetic@example.test/); assert.match(r.html, /http:\/\/example.test\/record\?v=2/);
  assert.ok(!/href="(?:mailto|http):/.test(r.html)); assert.equal(reviewedFragment(r.html).references.length, 0);
  assert.ok(r.inertReferences.every(v => v.targetVisible && !v.activated)); assert.equal(r.audit.protocolAllowlistExpanded, false);
});

test('reference selection: a contact label distinct from the address retains both, not just its hash', () => {
  const p = source(); p.root.children[1].children[1].children[0].value = 'Contact the institution';
  const r = selectReferenceMaterial(p, settings(p));
  assert.match(r.html, /Contact the institution/); assert.match(r.html, /адрес электронной почты: synthetic@example.test/);
});

test('reference selection: ordinary HTTPS documents remain exact tracked links, not local files', () => {
  const p = source(); p.root.children.push(el('p', [el('a', [text('Document label')], { href: '/file.pdf' })]));
  const r = selectReferenceMaterial(p, settings(p)); assert.equal(r.uses.length, 1);
  assert.equal(r.uses[0].resolvedUrl, 'https://www.microbe.ru/file.pdf'); assert.equal(r.proposedExtent, 'excerpt');
});

test('reference selection: exact form subtree omitted, no controls/action/values or false success', () => {
  const p = source(); p.root.children.push(el('form', [text('Old form labels'), el('input', [], { type: 'text', value: 'DO-NOT-COPY' })], { action: '/old-service', method: 'post' }));
  const o = settings(p); o.omissions = [policy(p, [2], { kind: 'form' })];
  const r = selectReferenceMaterial(p, o); assert.equal(r.audit.omissions.length, 1);
  assert.ok(!/DO-NOT-COPY|old-service|Old form labels|<form|<input|<button/.test(r.html));
  assert.match(r.html, /отправка сообщений недоступна/); assert.equal(r.audit.retainedSourceTextPreserved, true);
  assert.equal(r.audit.omittedForms, 1); assert.equal(r.audit.omissions[0].sourceTagCounts.input, 1);
});

test('reference selection: only exact reviewed empty decorative layout omitted, not data tables', () => {
  const p = source(); p.root.children.push(el('table', [el('tbody', [el('tr', [el('td', [el('img', [], { src: '/line.jpg', alt: '' })])])])]));
  const o = settings(p); o.omissions = [policy(p, [2], { kind: 'decorative-layout' })];
  const r = selectReferenceMaterial(p, o); assert.equal(r.audit.omissions[0].kind, 'decorative-layout'); assert.ok(!/<table|<img/.test(r.html));
  assert.equal(r.audit.omittedImages, 1); assert.equal(r.audit.omittedTables, 1);
  p.root.children[2].children[0].children[0].children[0].children.push(text('Important data 17'));
  o.omissions = [policy(p, [2], { kind: 'decorative-layout' })]; assert.throws(() => selectReferenceMaterial(p, o), /contains text/);
});

for (const [label, change] of [
  ['changed source hash', (p, o) => { p.root.children[1].children[1].children[0].value = 'Changed'; }],
  ['unknown exception path', (p, o) => { o.inertLinks[0].path = [999]; }],
  ['missing explicit link policy', (p, o) => { o.inertLinks.pop(); }],
  ['duplicate policy', (p, o) => { o.inertLinks.push(o.inertLinks[0]); }],
  ['overlapping policy', (p, o) => { o.omissions.push(policy(p, [1], { kind: 'form' })); }],
  ['attempted title omission', (p, o) => { o.omissions.push(policy(p, [0], { kind: 'form' })); }],
  ['wrong omission boundary', (p, o) => { o.inertLinks = []; o.omissions = [policy(p, [1], { kind: 'form' })]; }],
  ['HTML parser issue', (p, o) => { p.issues.push({ code: 'unresolved-entity' }); }],
  ['unapproved form', p => { p.root.children.push(el('form')); }],
  ['unapproved image', p => { p.root.children.push(el('img', [], { src: '/missing.png', alt: 'Important image' })); }],
  ['unapproved frame', p => { p.root.children.push(el('iframe', [], { src: 'https://example.test/' })); }],
  ['hidden source', p => { p.root.children.push(el('p', [text('Hidden')], { style: 'display:none' })); }],
  ['active source', p => { p.root.children.push(el('script', [text('active()')])); }],
]) test('reference selection refuses ' + label, () => { const p = source(), o = settings(p); change(p, o); assert.throws(() => selectReferenceMaterial(p, o)); });

for (const href of ['javascript:active()', 'data:text/plain,x', 'mailto:synthetic@example.test?subject=Header', 'mailto:synthetic@example.test%0d%0aBcc:other@example.test', 'mailto:one@example.test,two@example.test', 'http://user:password@example.test/', 'http://example.test/?token=secret', 'http://example.test/with space', 'https://example.test/']) {
  test('reference selection refuses activating or accepting special target ' + href.split('?')[0], () => {
    const p = source(); p.root.children[1].children[1].attrs[0].value = href;
    assert.throws(() => selectReferenceMaterial(p, settings(p)));
  });
}

test('reference selection: canonical fragment and original text recipe still refuse active mailto/HTTP', () => {
  for (const href of ['mailto:synthetic@example.test', 'http://example.test/']) assert.throws(() => reviewedFragment(`<a href="${href}">Label</a>`, () => ({ href })));
});

test('reference selection: exact distinct unnamed document is retained with explicit interface filename, not dropped as a duplicate', () => {
  const p = source(); p.root.children.push(el('p', [el('a', [text('Named source document')], { href: '/one.pdf' }), el('a', [text(' ')], { href: '/two.pdf' })]));
  assert.throws(() => selectReferenceMaterial(p, settings(p)), /named safe link/);
  const o = { ...settings(p), unnamedLinks: [policy(p, [2, 1])] }, r = selectReferenceMaterial(p, o);
  assert.equal(r.audit.interfaceNamedLinks, 1); assert.equal(r.audit.retainedSourceTextPreserved, true);
  assert.match(r.html, /Документ без подписи в источнике: two.pdf/); assert.equal(r.uses.length, 2);
  assert.equal(r.uses[1].resolvedUrl, 'https://www.microbe.ru/two.pdf');
  assert.equal(r.audit.emptyDuplicateLinksRemoved, 0);
  p.root.children[2].children[1].children[0].value = 'Existing source label';
  o.unnamedLinks = [policy(p, [2, 1])]; assert.throws(() => selectReferenceMaterial(p, o), /do not rename/);
});

test('reference selection: explicitly named document still rejects credential/query secrets and active children', () => {
  for (const href of ['javascript:active()', 'https://user:secret@example.test/a.pdf', '/file.pdf?token=secret']) {
    const p = source(); p.root.children.push(el('p', [el('a', [text(' ')], { href })]));
    assert.throws(() => selectReferenceMaterial(p, { ...settings(p), unnamedLinks: [policy(p, [2, 0])] }));
  }
});

test('reference selection: even a pinned form cannot conceal executable or hidden source', () => {
  for (const child of [el('script', [text('active()')]), el('p', [text('Hidden')], { hidden: '' })]) {
    const p = source(); p.root.children.push(el('form', [child]));
    assert.throws(() => selectReferenceMaterial(p, { ...settings(p), omissions: [policy(p, [2], { kind: 'form' })] }));
  }
});

test('reference selection: generated reference IDs stay unique when only some links need added details', () => {
  const p = source(); p.root.children[1].children.push(el('a', [text('Other contact')], { href: 'mailto:other@example.test' }));
  const r = selectReferenceMaterial(p, { ...settings(p), inertLinks: [...settings(p).inertLinks, policy(p, [1, 4])] });
  const ids = [...r.html.matchAll(/\bid="([^"]+)"/g)].map(m => m[1]);
  assert.equal(new Set(ids).size, ids.length); assert.equal(r.inertReferences.length, 3);
  assert.ok(r.inertReferences.every(v => /^[a-f0-9]{64}$/.test(v.renderedTextSha256)));
});
