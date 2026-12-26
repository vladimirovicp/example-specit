import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { selectTextMaterial } from './review-material.mjs';
import { selectTableMaterial, tableCellProjection } from './review-table.mjs';

const norm = value => value.replace(/\s+/gu, ' ').trim();
const sha = value => createHash('sha256').update(value).digest('hex');
const attrs = node => Object.fromEntries((node.attrs ?? []).map(a => [a.name, a.value]));
const element = (tag, children = [], values = {}) => ({ type: 'element', tag, children,
  attrs: Object.entries(values).map(([name, value]) => ({ name, value })) });
const text = value => ({ type: 'text', value });
const BLOCKS = new Set('div p h1 h2 h3 h4 h5 h6 li dt dd blockquote pre table tr td th'.split(' '));

// Узкий офлайн-рецепт: известные ссылки становятся ТЕКСТОМ, не новым URL-allowlist.
// Каждое исключение привязано к пути и SHA256 инертного узла. Это только draft.
export function selectReferenceMaterial(parsed, { id, title, sourceUrl, inertLinks, omissions, unnamedLinks = [], tables, layoutFlows = [] }) {
  assert.ok(parsed?.activeBodyNodes === 0 && Array.isArray(parsed.issues) && !parsed.issues.length &&
    parsed.root?.tag === 'td' && attrs(parsed.root).id === 'Main_Text', 'reference review: inert source boundary');
  assert.match(id ?? '', /^[A-Za-z][A-Za-z0-9_-]*$/, 'reference review: ID');
  assert.ok(Array.isArray(inertLinks) && Array.isArray(omissions) && Array.isArray(unnamedLinks) && Array.isArray(layoutFlows), 'reference review: explicit policies');
  if (tables !== undefined) assert.ok(Array.isArray(tables), 'reference review: explicit table policies');
  assert.ok(!layoutFlows.length || tables !== undefined, 'reference review: layout flow needs explicit table mode');
  const ids = new Set(); let nodes = 0;
  function inspect(node, depth = 0) {
    assert.ok(node && ++nodes <= 10000 && depth <= 80, 'reference review: tree limit');
    if (node.type === 'text') { assert.equal(typeof node.value, 'string'); return; }
    assert.ok(node.type === 'element' && Array.isArray(node.children) && Array.isArray(node.attrs), 'reference review: node shape');
    assert.ok(!['script', 'style', 'template'].includes(node.tag), 'reference review: active source');
    for (const a of node.attrs) assert.ok(!/^on/i.test(a.name) && !['hidden', 'aria-hidden', 'style', 'srcdoc'].includes(a.name), 'reference review: hidden/active source');
    if (attrs(node).id) { assert.ok(!ids.has(attrs(node).id), 'reference review: duplicate source ID'); ids.add(attrs(node).id); }
    node.children.forEach(n => inspect(n, depth + 1));
  }
  inspect(parsed.root);
  const policies = new Map(), omitted = new Set();
  for (const [kind, entries] of [['link', inertLinks], ['omit', omissions], ['name', unnamedLinks], ['flow', layoutFlows]]) for (const entry of entries) {
    assert.ok(Array.isArray(entry.path) && entry.path.length > 0 && entry.path.length <= 80 &&
      entry.path.every(i => Number.isInteger(i) && i >= 0), 'reference review: explicit node path');
    let node = parsed.root;
    for (const index of entry.path) node = node?.children?.[index];
    assert.ok(node?.type === 'element' && node.tag !== 'h1', 'reference review: exact policy node');
    assert.equal(sha(JSON.stringify(node)), entry.sha256, 'reference review: source node hash changed');
    const key = entry.path.join('.');
    assert.ok(![...policies.keys()].some(p => key === p || key.startsWith(p + '.') || p.startsWith(key + '.')), 'reference review: duplicate/overlapping policies');
    if (kind === 'omit') { assert.ok(['form', 'decorative-layout'].includes(entry.kind), 'reference review: omission kind'); omitted.add(key); }
    policies.set(key, { ...entry, operation: kind });
  }
  const interfaceIds = new Set(), references = [], omissionAudit = [], namedLinks = [], flowAudit = []; let generated = 0;
  const reserve = prefix => {
    const value = `${prefix}-${id}-${++generated}`;
    assert.ok(!ids.has(value), 'reference review: generated ID collision'); ids.add(value); interfaceIds.add(value); return value;
  };
  const note = value => element('span', [text(value)], { id: reserve('reference-note') });
  function readable(node, path = [], source = false) {
    if (source && omitted.has(path.join('.'))) return '';
    if (!source && interfaceIds.has(attrs(node).id)) return '';
    if (node.type === 'text') return node.value;
    if (node.tag === 'br') return '\n';
    const value = node.children.map((n, i) => readable(n, [...path, i], source)).join('');
    return BLOCKS.has(node.tag) ? '\n' + value + '\n' : value;
  }
  function decorative(node) {
    assert.equal(node.tag, 'table', 'reference review: decorative layout must be a table');
    assert.equal(norm(readable(node)), '', 'reference review: decorative layout contains text');
    const visit = n => {
      if (n.type === 'text') return;
      assert.ok(['table', 'tbody', 'tr', 'td', 'img'].includes(n.tag), 'reference review: not a decorative layout');
      for (const a of n.attrs) assert.ok(['border', 'cellspacing', 'cellpadding', 'colspan', 'rowspan', 'src', 'alt', 'width', 'height', 'align', 'valign'].includes(a.name), 'reference review: decorative attributes');
      if (n.tag === 'img') assert.equal(attrs(n).alt, '', 'reference review: meaningful image requires separate review');
      n.children.forEach(visit);
    };
    visit(node);
  }
  function transform(node, path = []) {
    const policy = policies.get(path.join('.'));
    if (policy?.operation === 'flow') {
      assert.equal(node.tag, 'table', 'reference review: layout flow boundary');
      assert.equal(policy.rows, 1, 'reference review: only a reviewed single-row layout');
      assert.equal(policy.columns, 2, 'reference review: only a reviewed two-cell layout');
      const projection = tableCellProjection(node); assert.equal(projection.length, 1);
      assert.equal(projection[0].length, 1, 'reference review: layout row count');
      assert.equal(projection[0][0].length, 2, 'reference review: layout cell count');
      assert.ok(projection[0][0].every(c => c.text && c.colspan === 1 && c.rowspan === 1), 'reference review: layout flow cannot discard spans/empty cells');
      const cells = [], cellContentIds = [];
      function flow(n) {
        if (n.type === 'text') return structuredClone(n);
        if (!['table', 'tbody', 'tr', 'td'].includes(n.tag)) {
          assert.ok(!['th', 'thead', 'tfoot', 'caption', 'col', 'colgroup'].includes(n.tag), 'reference review: data header is not a layout');
          return { ...structuredClone(n), children: n.children.map(flow) };
        }
        const values = attrs(n);
        for (const name of Object.keys(values)) assert.ok(['id', 'title', 'lang', 'dir', 'align', 'valign', 'width', 'border', 'cellspacing', 'cellpadding', 'colspan', 'rowspan'].includes(name), 'reference review: layout attributes');
        for (const name of ['colspan', 'rowspan']) if (values[name]) assert.equal(values[name], '1', 'reference review: layout span');
        const result = element('div', n.children.map(flow), Object.fromEntries(n.attrs.filter(a => ['id', 'title', 'lang', 'dir'].includes(a.name)).map(a => [a.name, a.value])));
        if (n.tag === 'table' || n.tag === 'td') {
          let contentId = attrs(result).id;
          if (!contentId) { contentId = reserve(n.tag === 'table' ? 'layout-flow' : 'layout-cell'); interfaceIds.delete(contentId); result.attrs.push({ name: 'id', value: contentId }); }
          if (n.tag === 'td') { assert.equal(norm(readable(result)), norm(readable(n)), 'reference review: layout cell text'); cells.push(sha(norm(readable(n)))); cellContentIds.push(contentId); }
        }
        return result;
      }
      const result = flow(node);
      assert.equal(cells.length, 2); assert.equal(norm(readable(result)), norm(readable(node)), 'reference review: layout reading order');
      flowAudit.push({ sourcePath: [...path], sourceNodeSha256: policy.sha256, contentId: attrs(result).id, rows: 1, cells: 2, cellContentIds, cellTextSha256: cells, textAndOrderPreserved: true });
      return result;
    }
    if (policy?.operation === 'omit') {
      if (policy.kind === 'form') assert.equal(node.tag, 'form', 'reference review: exact form boundary');
      else decorative(node);
      const sourceTagCounts = {};
      const count = n => { if (n.type !== 'element') return; sourceTagCounts[n.tag] = (sourceTagCounts[n.tag] ?? 0) + 1; n.children.forEach(count); };
      count(node);
      omissionAudit.push({ kind: policy.kind, path: [...path], sourceNodeSha256: policy.sha256, sourceTagCounts });
      return policy.kind === 'form' ? element('p', [note('Форма обратной связи не перенесена: в статическом прототипе отправка сообщений недоступна.')]) : text('');
    }
    if (node.type === 'text') return structuredClone(node);
    if (policy?.operation === 'name') {
      assert.equal(node.tag, 'a', 'reference review: unnamed anchor boundary');
      assert.equal(norm(readable(node)), '', 'reference review: do not rename a source label');
      const values = attrs(node);
      for (const name of Object.keys(values)) assert.ok(['href', 'id', 'title', 'lang', 'dir'].includes(name), 'reference review: unnamed link attributes');
      assert.ok(typeof values.href === 'string' && !/[\u0000-\u0020\\]/.test(values.href), 'reference review: unnamed link URL');
      const url = new URL(values.href, sourceUrl);
      assert.ok(url.protocol === 'https:' && !url.username && !url.password, 'reference review: unnamed HTTPS link');
      const contentId = values.id ?? reserve('source-unnamed-link'); interfaceIds.delete(contentId);
      namedLinks.push({ contentId, sourcePath: [...path], sourceNodeSha256: policy.sha256, targetSha256: sha(url.href) });
      return element('a', [...node.children.map(n => structuredClone(n)), note(`Документ без подписи в источнике: ${url.pathname.split('/').at(-1) || url.hostname} (содержимое не получено).`)], { ...values, id: contentId });
    }
    if (policy?.operation === 'link') {
      assert.equal(node.tag, 'a', 'reference review: expected anchor');
      const values = attrs(node);
      for (const name of Object.keys(values)) assert.ok(['href', 'id', 'title', 'lang', 'dir', 'target'].includes(name), 'reference review: link attributes');
      if (values.target) assert.equal(values.target, '_blank', 'reference review: source target');
      const href = values.href;
      assert.ok(typeof href === 'string' && !/[\u0000-\u0020\\]/.test(href) && norm(readable(node)), 'reference review: named exact reference');
      let target, kind;
      if (href.startsWith('mailto:')) {
        target = href.slice(7); kind = 'mail';
        assert.match(target, /^[A-Za-z0-9.!#$&'*+\-/=_`{|}~]+@[A-Za-z0-9](?:[A-Za-z0-9.-]*[A-Za-z0-9])?\.[A-Za-z]{2,63}$/, 'reference review: simple mail address without headers/encoding');
        assert.ok(target.length <= 254 && !target.includes('..'), 'reference review: bounded mail address');
      } else {
        const url = new URL(href);
        assert.ok(url.protocol === 'http:' && url.hostname && !url.username && !url.password &&
          ![...url.searchParams.keys()].some(k => /^(?:password|passwd|secret|token|access_token|api_key|authorization)$/i.test(k)), 'reference review: exact public HTTP reference');
        target = href; kind = 'http';
      }
      const contentId = values.id ?? reserve('source-reference');
      // Сам target может присутствовать в исходной подписи; иначе виден отдельно,
      // но добавленное пояснение не участвует в хэше исходного текста.
      const children = node.children.map((n, i) => transform(n, [...path, i]));
      if (norm(readable(node)) !== target) children.push(note(kind === 'mail' ? ` (адрес электронной почты: ${target})` : ` (HTTP-адрес: ${target})`));
      const literal = n => n.type === 'text' ? n.value : n.children.map(literal).join('');
      references.push({ contentId, kind, sourcePath: [...path], sourceNodeSha256: policy.sha256,
        targetSha256: sha(target), renderedTextSha256: sha(norm(children.map(literal).join(''))), targetVisible: true, activated: false });
      return element('span', children, { ...Object.fromEntries(node.attrs.filter(a => ['id', 'title', 'lang', 'dir'].includes(a.name)).map(a => [a.name, a.value])), id: contentId });
    }
    return { ...structuredClone(node), children: node.children.map((n, i) => transform(n, [...path, i])) };
  }
  const root = transform(parsed.root);
  // IDs оболочек ссылок — исходный текст, а не интерфейсное добавление.
  for (const ref of references) interfaceIds.delete(ref.contentId);
  const sourceHeading = parsed.root.children.find(n => n.tag === 'h1');
  const before = norm(parsed.root.children.map((n, i) => n === sourceHeading ? '' : readable(n, [i], true)).join(''));
  const after = norm(root.children.map(n => n.tag === 'h1' ? '' : readable(n)).join(''));
  assert.ok(before.length && before === after, 'reference review: retained source text lost/reordered');
  const introduction = [];
  if (references.some(r => r.kind === 'mail')) introduction.push('Адреса электронной почты показаны текстом для копирования; почтовая программа из прототипа не открывается.');
  if (references.some(r => r.kind === 'http')) introduction.push('HTTP-ссылки показаны текстом и не активированы; их протокол не заменён на HTTPS.');
  if (introduction.length) root.children.unshift(element('p', [note(introduction.join(' '))]));
  if (tables !== undefined) {
    const dataSource = (node, path = []) => policies.get(path.join('.'))?.operation === 'flow' ? text('') : node.type === 'text' ? structuredClone(node) : { ...structuredClone(node), children: node.children.map((n, i) => dataSource(n, [...path, i])) };
    assert.deepEqual(tableCellProjection(root), tableCellProjection(dataSource(parsed.root)), 'reference review: source data cells changed during reference projection');
  }
  const selected = tables === undefined ? selectTextMaterial({ ...parsed, root }, { id, title, sourceUrl }) :
    selectTableMaterial({ ...parsed, root }, { id, title, sourceUrl, tables });
  return { ...selected, proposedExtent: 'excerpt', reviewed: false, inertReferences: references, namedLinks,
    audit: { ...selected.audit,
      omittedImages: omissionAudit.reduce((sum, o) => sum + (o.sourceTagCounts.img ?? 0), 0),
      omittedTables: omissionAudit.reduce((sum, o) => sum + (o.sourceTagCounts.table ?? 0), 0),
      omittedForms: omissionAudit.reduce((sum, o) => sum + (o.sourceTagCounts.form ?? 0), 0),
      retainedSourceTextSha256: sha(before), retainedSourceTextCharacters: before.length,
      retainedSourceTextPreserved: true, inertMailReferences: references.filter(r => r.kind === 'mail').length,
      inertHttpReferences: references.filter(r => r.kind === 'http').length, omissions: omissionAudit,
      interfaceIds: [...interfaceIds], interfaceNamedLinks: namedLinks.length, layoutFlows: flowAudit,
      protocolAllowlistExpanded: false } };
}
