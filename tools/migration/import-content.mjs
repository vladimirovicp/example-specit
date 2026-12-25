import assert from 'node:assert/strict';

const TAGS = new Set('div span section article p h1 h2 h3 h4 h5 h6 ul ol li dl dt dd blockquote table caption thead tbody tfoot tr th td colgroup col a strong em b i u s sup sub code pre br hr time abbr address'.split(' '));
const VOID = new Set(['br', 'hr', 'col']);
const ACTIVE = new Set(['script', 'style', 'template']);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

function safeUrl(original, base) {
  if (typeof original !== 'string' || !original.trim() || /[\u0000-\u0020\\]/.test(original)) return null;
  try {
    const url = new URL(original, base);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return null;
    if ([...url.searchParams.keys()].some((key) => /^(?:password|passwd|secret|token|access_token|api_key|authorization)$/i.test(key))) return null;
    return url.href;
  } catch { return null; }
}

// Вход — данные инертного DOM, не доверенный HTML. Только явная семантика и экранированные значения.
export function projectContent(parsed, sourceUrl, options = {}) {
  assert.ok(parsed && typeof parsed === 'object' && parsed.root, 'import content: selected root required');
  assert.ok(options && typeof options === 'object' && !Array.isArray(options) && Object.keys(options).every(key=>key==='normalizeLayoutRoot'), 'import content: unknown option');
  const normalizeLayoutRoot = options.normalizeLayoutRoot === undefined ? false : options.normalizeLayoutRoot;
  assert.equal(typeof normalizeLayoutRoot,'boolean','import content: explicit layout normalization flag');
  if(normalizeLayoutRoot) assert.ok(parsed.root.type==='element' && parsed.root.tag==='td' && Array.isArray(parsed.root.attrs) &&
    parsed.root.attrs.some(attr=>attr.name==='class' && typeof attr.value==='string' && attr.value.split(/\s+/).includes('main')), 'import content: known td.main layout root required');
  const source = new URL(sourceUrl);
  assert.ok(['http:', 'https:'].includes(source.protocol) && !source.username && !source.password, 'import content: source URL');
  const issues = []; const uses = []; const ids = new Set(); const localFragments = []; const headerRefs = [];
  const issuesByCode = new Map();
  let nodes = 0; let textLength = 0;
  const issue = (code, node = null) => {
    let problem = issuesByCode.get(code);
    if (!problem) {
      assert.ok(issues.length < 1000, 'import content: distinct issue limit');
      problem = { code, node, state: 'open', occurrences: 0, sampleNodes: [], nodesTruncated: false };
      issuesByCode.set(code, problem); issues.push(problem);
    }
    problem.occurrences++;
    if (node !== null) {
      if (problem.sampleNodes.length < 16) problem.sampleNodes.push(node);
      else problem.nodesTruncated = true;
    }
  };
  for (const problem of parsed.issues ?? []) {
    assert.ok(typeof problem.code === 'string' && /^[a-z][a-z0-9-]*$/.test(problem.code), 'import content: parser issue');
    issue(problem.code);
  }
  function visit(node, depth = 0) {
    assert.ok(node && typeof node === 'object' && depth <= 80 && ++nodes <= 10000, 'import content: tree limit');
    if (node.type === 'text') {
      assert.equal(typeof node.value, 'string', 'import content: text');
      textLength += node.value.length;
      assert.ok(textLength <= 1000000, 'import content: text limit');
      if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\ufffd]/.test(node.value)) issue('text-character-review-required', nodes);
      return esc(node.value);
    }
    assert.ok(node.type === 'element' && typeof node.tag === 'string' && /^[a-z][a-z0-9-]*$/.test(node.tag) &&
      Array.isArray(node.children) && Array.isArray(node.attrs), 'import content: element');
    const index = nodes; const attrs = new Map();
    for (const attr of node.attrs) {
      assert.ok(typeof attr.name === 'string' && typeof attr.value === 'string', 'import content: attributes');
      const name = attr.name.toLowerCase();
      assert.ok(!attrs.has(name), 'import content: duplicate attribute');
      attrs.set(name, attr.value);
    }
    if (ACTIVE.has(node.tag)) { issue('active-element-omitted', index); return ''; }
    if (node.tag === 'img') { issue('image-review-required', index); return esc(attrs.get('alt') ?? ''); }
    let tag = node.tag;
    if(normalizeLayoutRoot && node===parsed.root) tag = 'div';
    if (tag === 'main') tag = 'section';
    if (!TAGS.has(tag)) {
      issue('unsupported-element', index);
      return node.children.map((child) => visit(child, depth + 1)).join('');
    }
    const output = [];
    const children = () => node.children.map((child) => visit(child, depth + 1)).join('');
    let href = null;
    for (const [name, value] of attrs) {
      if (/^on/i.test(name) || ['srcdoc', 'formaction', 'action'].includes(name)) { issue('active-attribute-omitted', index); continue; }
      if (['style', 'class', 'hidden', 'aria-hidden'].includes(name)) { issue('presentation-review-required', index); continue; }
      if (name === 'id' || (tag === 'a' && name === 'name' && !attrs.has('id'))) {
        if (!value || /[\s"'<>`=]/u.test(value)) issue('invalid-id', index);
        else if (ids.has(value)) issue('duplicate-id', index);
        else { ids.add(value); output.push(['id', value]); }
      } else if (['title', 'lang', 'dir'].includes(name)) {
        if (name === 'dir' && !['ltr', 'rtl', 'auto'].includes(value)) issue('unsupported-attribute', index);
        else output.push([name, value]);
      } else if (tag === 'a' && name === 'href') {
        href = safeUrl(value, sourceUrl);
        if (!href) issue('unsafe-url', index);
        else {
          output.push(['href', href]);
          uses.push({ originalHref: value, resolvedUrl: href, originalFragment: new URL(href).hash.slice(1) || null, state: 'observed', node: index });
          if (value.startsWith('#')) localFragments.push(value.slice(1));
        }
      } else if (['td', 'th', 'col', 'colgroup'].includes(tag) && ['rowspan', 'colspan', 'span', 'scope', 'headers'].includes(name)) {
        if (['rowspan', 'colspan', 'span'].includes(name) && /^\d+$/.test(value) && Number(value) >= (name === 'rowspan' ? 0 : 1) && Number(value) <= 1000) output.push([name, value]);
        else if (name === 'scope' && tag === 'th' && ['row', 'col', 'rowgroup', 'colgroup'].includes(value)) output.push([name, value]);
        else if (name === 'headers' && ['td', 'th'].includes(tag) && value.trim()) { output.push([name, value]); headerRefs.push(...value.trim().split(/\s+/)); }
        else issue('invalid-table-attribute', index);
      } else if (tag === 'time' && name === 'datetime') {
        output.push([name, value]); // Дата не пересчитывается; семантическая проверка остаётся ручной.
      } else if (tag === 'ol' && ['start', 'reversed'].includes(name)) {
        if (name === 'reversed' || /^-?\d+$/.test(value)) output.push([name, value]); else issue('unsupported-attribute', index);
      } else if (tag === 'li' && name === 'value' && /^-?\d+$/.test(value)) output.push([name, value]);
      else if (!(tag === 'a' && name === 'name')) issue('unsupported-attribute', index);
    }
    const body = children();
    // Удалённая небезопасная цель не превращается в фиктивный href; подпись остаётся.
    if (tag === 'a' && !href && !output.some(([name]) => name === 'id')) return body;
    const opening = `<${tag}${output.map(([name, value]) => ` ${name}="${esc(value)}"`).join('')}>`;
    return VOID.has(tag) ? opening : `${opening}${body}</${tag}>`;
  }
  const html = visit(parsed.root);
  for (const fragment of localFragments) {
    let decoded;
    try { decoded = decodeURIComponent(fragment); } catch { issue('unresolved-local-fragment'); continue; }
    if (!ids.has(decoded)) issue('unresolved-local-fragment');
  }
  for (const id of headerRefs) if (!ids.has(id)) issue('unresolved-table-header');
  if (!html.trim() || textLength === 0) issue('empty-selected-content');
  const references = (parsed.references ?? []).map((reference, position) => {
    const resolvedUrl = safeUrl(reference.value, sourceUrl);
    if (!resolvedUrl) { issue('unsafe-discovered-url'); return { position, kind: reference.kind, originalValue: null, resolvedUrl: null, state: 'blocked' }; }
    return { position, kind: reference.kind, originalValue: reference.value, resolvedUrl, state: 'observed' };
  });
  return { html, uses, references, issues, reviewRequired: true, sourceIds: [...ids], normalizations:normalizeLayoutRoot?['legacy-layout-td-to-div']:[] };
}
