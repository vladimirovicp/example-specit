import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { escapeText } from '../site/render.mjs';
import { reviewedFragment } from '../site/fragment.mjs';

const norm = value => value.replace(/\s+/gu, ' ').trim();
const attrs = node => Object.fromEntries((node.attrs ?? []).map(a => [a.name, a.value]));
const element = (tag, children = [], values = {}) => ({ type: 'element', tag, children,
  attrs: Object.entries(values).map(([name, value]) => ({ name, value })) });
const text = value => ({ type: 'text', value });
const BLOCKS = new Set('div p table tr td th h1 h2 h3 h4 h5 h6 li'.split(' '));
const TAGS = new Set('div p br strong em b i u s sup sub a span h1 h2 h3 h4 h5 h6 ul ol li table thead tbody tfoot tr td th'.split(' '));
const PRESENTATION = new Set(['align', 'valign', 'width', 'border', 'cellspacing', 'cellpadding']);
const SEMANTIC = new Set(['id', 'title', 'lang', 'dir', 'href', 'colspan', 'rowspan']);

function walk(root, callback) {
  let count = 0;
  function visit(node, depth = 0) {
    assert.ok(node && ++count <= 10000 && depth <= 80, 'table review: source tree limit');
    if (node.type === 'text') { assert.equal(typeof node.value, 'string'); return; }
    assert.ok(node.type === 'element' && Array.isArray(node.children) && Array.isArray(node.attrs), 'table review: inert node shape');
    callback(node); node.children.forEach(child => visit(child, depth + 1));
  }
  visit(root);
}
function readable(node, ignoreInterface = false) {
  if (node.type === 'text') return node.value;
  if (ignoreInterface && (node.tag === 'caption' || ['table-help', 'table-added-headings'].includes(attrs(node).class))) return '';
  if (node.tag === 'br') return '\n';
  const value = node.children.map(child => readable(child, ignoreInterface)).join('');
  return BLOCKS.has(node.tag) ? '\n' + value + '\n' : value;
}
function rowsOf(table) {
  const rows = [];
  function group(nodes) {
    for (const node of nodes) {
      if (node.type === 'text') { assert.ok(!norm(node.value), 'table review: unexpected text outside a cell'); continue; }
      if (node.tag === 'tr') rows.push(node);
      else if (['thead', 'tbody', 'tfoot'].includes(node.tag)) group(node.children);
      else assert.fail('table review: unsupported table structure');
    }
  }
  group(table.children); return rows;
}
function cellsOf(row) {
  const cells = [];
  for (const node of row.children) {
    if (node.type === 'text') assert.ok(!norm(node.value), 'table review: text outside cells');
    else { assert.ok(['td', 'th'].includes(node.tag), 'table review: unexpected row child'); cells.push(node); }
  }
  assert.ok(cells.length, 'table review: empty row'); return cells;
}
function span(node, name) {
  const value = attrs(node)[name] ?? '1';
  assert.match(value, /^[1-9]\d{0,2}$/, 'table review: positive bounded span'); return Number(value);
}

// Сопоставление исходных ячеек независимо от добавленных caption/thead и td→th.
// Интерфейсные названия отделены явно; строки/значения/colspan/rowspan не теряются.
export function tableCellProjection(root) {
  const tables = [];
  function visit(node) {
    if (node.type !== 'element' || node.tag === 'caption' || attrs(node).class === 'table-added-headings') return;
    if (node.tag === 'table') {
      const copy = { ...node, children: node.children.filter(n => n.tag !== 'caption' && attrs(n).class !== 'table-added-headings') };
      tables.push(rowsOf(copy).map(row => cellsOf(row).map(cell => ({ text: norm(readable(cell)), colspan: span(cell, 'colspan'), rowspan: span(cell, 'rowspan') }))));
      return;
    }
    node.children.forEach(visit);
  }
  visit(root); return tables;
}

// Только draft-предложение по явно заданной и изученной схеме каждой таблицы.
// Это не общий sanitizer и не автоматическое назначение reviewed в реестре.
export function selectTableMaterial(parsed, { id, title, sourceUrl, tables: policies }) {
  assert.ok(parsed?.root?.tag === 'td' && attrs(parsed.root).id === 'Main_Text' && parsed.activeBodyNodes === 0 && !parsed.issues?.length,
    'table review: unique inert Main_Text');
  assert.deepEqual(Object.keys(attrs(parsed.root)), ['id'], 'table review: root attributes');
  assert.match(id ?? '', /^[A-Za-z][A-Za-z0-9_-]*$/, 'table review: ID');
  assert.equal(new URL(sourceUrl).origin, 'https://www.microbe.ru', 'table review: source origin');
  assert.ok(Array.isArray(policies), 'table review: explicit policies required');
  const h1 = parsed.root.children.filter(n => n.tag === 'h1');
  assert.ok(h1.length === 1 && norm(readable(h1[0])) === title, 'table review: exact source H1');
  const ids = new Set(); let sourceTables = 0;
  walk(parsed.root, node => {
    assert.ok(TAGS.has(node.tag), 'table review: unsupported source tag');
    for (const { name } of node.attrs) assert.ok(SEMANTIC.has(name) || PRESENTATION.has(name), 'table review: unsupported/active/hidden source attribute');
    if (attrs(node).id) { assert.ok(!ids.has(attrs(node).id), 'table review: duplicate source ID'); ids.add(attrs(node).id); }
    if (node.tag === 'table') sourceTables++;
  });
  assert.equal(sourceTables, policies.length, 'table review: exact table count');
  const reserve = value => { assert.ok(!ids.has(value), 'table review: generated ID collision'); ids.add(value); return value; };
  const uses = [], audits = []; let tableIndex = 0;
  function clean(node) {
    if (node.type === 'text') return structuredClone(node);
    if (node.tag === 'table') return prepareTable(node, policies[tableIndex], ++tableIndex);
    const values = Object.fromEntries(node.attrs.filter(a => SEMANTIC.has(a.name)).map(a => [a.name, a.value]));
    if (node.tag === 'a') {
      assert.ok(typeof values.href === 'string' && !/[\u0000-\u0020\\]/.test(values.href) && norm(readable(node)), 'table review: named safe link');
      const url = new URL(values.href, sourceUrl);
      assert.ok(url.protocol === 'https:' && !url.username && !url.password && ![...url.searchParams.keys()].some(k => /^(?:password|passwd|secret|token|access_token|api_key|authorization)$/i.test(k)), 'table review: HTTPS reference');
      const contentId = values.id ?? reserve(`link-${id}-${String(uses.length + 1).padStart(3, '0')}`);
      uses.push({ contentId, originalHref: values.href, resolvedUrl: url.href, label: norm(readable(node)) });
      values.id = contentId; values.href = url.href;
    } else assert.ok(!Object.hasOwn(values, 'href'), 'table review: href only on anchor');
    const tag = node.tag === 'h4' ? 'h2' : node.tag === 'h5' ? 'h3' : node.tag === 'h6' ? 'h4' : node.tag;
    return element(tag, node.children.map(clean), values);
  }
  function prepareTable(table, policy, index) {
    let nested = 0; walk(table, n => { if (n.tag === 'table') nested++; });
    assert.equal(nested, 1, 'table review: nested tables require a different recipe');
    const rows = rowsOf(table);
    assert.equal(rows.length, policy.rows, 'table review: exact source row count');
    assert.ok(Number.isInteger(policy.columns) && policy.columns > 0 && policy.columns <= 20, 'table review: bounded explicit column count');
    assert.ok(Number.isInteger(policy.headerRows) && policy.headerRows >= 0 && policy.headerRows < rows.length, 'table review: header rows');
    assert.ok(typeof policy.caption === 'string' && policy.caption.trim(), 'table review: explicit caption');
    assert.ok(Array.isArray(policy.groupRows) && new Set(policy.groupRows).size === policy.groupRows.length &&
      policy.groupRows.every(i => Number.isInteger(i) && i >= policy.headerRows && i < rows.length), 'table review: explicit group rows');
    const added = policy.addedColumnLabels ?? [];
    assert.ok(policy.headerRows > 0 || (added.length === policy.columns && added.every(s => typeof s === 'string' && s.trim())), 'table review: explicit column headers required');
    assert.ok(!added.length || policy.headerRows === 0, 'table review: avoid duplicate column headers');
    assert.ok(Number.isInteger(policy.rowHeaderColumn) && policy.rowHeaderColumn >= 0 && policy.rowHeaderColumn < policy.columns, 'table review: row-header column');
    const prefix = `table-${id}-${index}`, captionId = reserve(prefix + '-caption');
    const grid = Array.from({ length: rows.length }, () => Array(policy.columns).fill(null));
    const records = rows.map((row, ri) => {
      let column = 0;
      return cellsOf(row).map((cell, ci) => {
        while (column < policy.columns && grid[ri][column]) column++;
        const colspan = span(cell, 'colspan'), rowspan = span(cell, 'rowspan');
        assert.ok(column + colspan <= policy.columns && ri + rowspan <= rows.length, 'table review: span exceeds grid');
        const rec = { cell, ri, ci, column, colspan, rowspan };
        for (let y = ri; y < ri + rowspan; y++) for (let x = column; x < column + colspan; x++) {
          assert.equal(grid[y][x], null, 'table review: span overlap'); grid[y][x] = rec;
        }
        column += colspan; return rec;
      });
    });
    assert.ok(grid.every(row => row.every(Boolean)), 'table review: missing cells in explicit grid');
    const columns = [];
    const addedRow = added.length ? element('thead', [element('tr', added.map((label, ci) => {
      const hid = reserve(prefix + '-column-' + (ci + 1)); columns.push({ id: hid, column: ci, colspan: 1, ri: -1 });
      return element('th', [text(label)], { id: hid, scope: 'col' });
    }))], { class: 'table-added-headings' }) : null;
    let currentGroup = null;
    for (const row of records) {
      const ri = row[0].ri, group = policy.groupRows.includes(ri);
      if (group) assert.equal(row.filter(rec => norm(readable(rec.cell))).length, 1, 'table review: row group must be one source label');
      for (const rec of row) {
        const nonempty = Boolean(norm(readable(rec.cell)));
        const values = Object.fromEntries(rec.cell.attrs.filter(a => ['id', 'title', 'lang', 'dir', 'colspan', 'rowspan'].includes(a.name)).map(a => [a.name, a.value]));
        let scope = null;
        if (group && nonempty) scope = 'rowgroup';
        else if (ri < policy.headerRows && nonempty) scope = rec.colspan > 1 ? 'colgroup' : 'col';
        else if (!group && ri >= policy.headerRows && rec.column === policy.rowHeaderColumn && nonempty) scope = 'row';
        rec.tag = scope ? 'th' : 'td'; rec.values = values;
        if (scope) {
          values.id ??= reserve(`${prefix}-r${ri + 1}-c${rec.ci + 1}`); values.scope = scope;
          if (scope === 'rowgroup') currentGroup = values.id;
          if (scope === 'col' || scope === 'colgroup') { assert.ok(ri + rec.rowspan <= policy.headerRows, 'table review: header crosses into body'); columns.push({ ...rec, id: values.id }); }
        }
        rec.groupId = currentGroup;
      }
    }
    const rendered = records.map(row => element('tr', row.map(rec => {
      const own = rec.values.id, ri = rec.ri, group = policy.groupRows.includes(ri);
      const headers = columns.filter(h => h.id !== own && h.ri < (ri < policy.headerRows ? ri : policy.headerRows) &&
        h.column < rec.column + rec.colspan && rec.column < h.column + h.colspan).map(h => h.id);
      if (ri >= policy.headerRows && !group) {
        for (const other of row) if (other.values.scope === 'row' && other.values.id !== own) headers.push(other.values.id);
        if (rec.groupId && rec.groupId !== own) headers.push(rec.groupId);
      }
      if (headers.length && norm(readable(rec.cell)) && !group) rec.values.headers = [...new Set(headers)].join(' ');
      return element(rec.tag, rec.cell.children.map(clean), rec.values);
    })));
    const bodyGroups = []; let current = [];
    rendered.slice(policy.headerRows).forEach((row, offset) => {
      if (policy.groupRows.includes(offset + policy.headerRows) && current.length) { bodyGroups.push(element('tbody', current)); current = []; }
      current.push(row);
    });
    if (current.length) bodyGroups.push(element('tbody', current));
    const content = [element('caption', [text(policy.caption)], { id: captionId })];
    if (addedRow) content.push(addedRow);
    if (policy.headerRows) content.push(element('thead', rendered.slice(0, policy.headerRows)));
    content.push(...bodyGroups);
    audits.push({ rows: rows.length, columns: policy.columns, headerRows: policy.headerRows, groupRows: [...policy.groupRows], addedColumnLabels: added.length });
    const values = { ...('id' in attrs(table) ? { id: attrs(table).id } : {}), class: 'content-table' + (policy.columns >= 6 ? ' content-table--wide' : '') };
    return element('div', [element('p', [text('Таблица может прокручиваться по горизонтали. С клавиатуры: Tab до таблицы, затем стрелки влево и вправо.')], { class: 'table-help' }),
      element('div', [element('table', content, values)], { class: 'table-scroll', role: 'group', tabindex: '0', 'aria-labelledby': captionId })]);
  }
  const original = parsed.root.children.filter(n => n !== h1[0]);
  const root = element('div', original.map(clean), { id: 'Main_Text' });
  const before = norm(original.map(n => readable(n)).join('')), after = norm(readable(root, true));
  assert.equal(after, before, 'table review: original text lost or reordered');
  const beforeCells = tableCellProjection(parsed.root), afterCells = tableCellProjection(root);
  assert.deepEqual(afterCells, beforeCells, 'table review: source cells/spans lost or reordered');
  const serialize = node => node.type === 'text' ? escapeText(node.value) : `<${node.tag}${node.attrs.map(a => ` ${a.name}="${escapeText(a.value)}"`).join('')}>` +
    (node.tag === 'br' ? '' : node.children.map(serialize).join('') + `</${node.tag}>`);
  const html = serialize(root) + '\n'; reviewedFragment(html, node => ({ href: node.attrs.href }));
  return { html, uses, expected: { ...parsed, root }, reviewed: false, proposedExtent: uses.length ? 'excerpt' : 'full',
    audit: { sourceTables, sourceRows: audits.reduce((sum, t) => sum + t.rows, 0), tables: audits,
      textPreserved: true, sourceTextSha256: createHash('sha256').update(before).digest('hex'), normalizedTextCharacters: before.length,
      cellProjectionPreserved: true, sourceCellProjectionSha256: createHash('sha256').update(JSON.stringify(beforeCells)).digest('hex'),
      addedInterfaceColumnLabels: audits.reduce((sum, t) => sum + t.addedColumnLabels, 0), sourceRequests: 0, scientificAccuracyVerified: false } };
}
