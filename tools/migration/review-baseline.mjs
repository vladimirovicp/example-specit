import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { escapeText } from '../site/render.mjs';
import { reviewedFragment } from '../site/fragment.mjs';
import { assertIsoDate } from '../site/check.mjs';

const ELEMENT = (tag, children = [], attrs = {}) => ({ type: 'element', tag, children,
  attrs: Object.entries(attrs).map(([name, value]) => ({ name, value })) });
const TEXT = value => ({ type: 'text', value });
const attrs = node => Object.fromEntries((node.attrs ?? []).map(a => [a.name, a.value]));
const elements = node => node.children.filter(n => n.type === 'element');
const norm = value => value.replace(/\s+/gu, ' ').trim();
const rawText = node => node.type === 'text' ? node.value : node.tag === 'img' ? (attrs(node).alt ?? '') : node.children.map(rawText).join('');
const blocks = new Set('p h1 h2 h3 h4 h5 h6 li dt dd blockquote pre'.split(' '));
function readableText(node) {
  if (node.type === 'text') return node.value;
  if (node.tag === 'img') return attrs(node).alt ?? '';
  if (node.tag === 'br') return '\n';
  const text = node.children.map(readableText).join('');
  return blocks.has(node.tag) ? '\n' + text + '\n' : text;
}
function descendants(root, predicate) {
  const found = []; let count = 0;
  function visit(node, depth = 0) {
    assert.ok(++count <= 10000 && depth <= 80, 'baseline review: tree limit');
    if (node.type === 'element') {
      assert.ok(Array.isArray(node.children) && Array.isArray(node.attrs), 'baseline review: inert node shape');
      if (predicate(node)) found.push(node);
      for (const child of node.children) visit(child, depth + 1);
    } else assert.equal(node.type, 'text', 'baseline review: inert node type');
  }
  visit(root); return found;
}

// Не общий автоматический approval. Изученные границы/рецепты; результат ещё
// сверяется с raw источником и повторным inert-разбором до назначения reviewed в registry.
export function reviewBaselineSelection(parsed, { id, title, sourceUrl, publishedAt = null }) {
  assert.ok(['home', 'news', 'news-kyrgyzstan', 'about', 'education', 'kns-root', 'kspp-root', 'consortium-root'].includes(id), 'baseline review: known recipe required');
  assert.ok(parsed?.root?.tag === 'td' && parsed.activeBodyNodes === 0 && !parsed.issues?.length, 'baseline review: unique inert source required');
  assert.ok(typeof title === 'string' && title.trim(), 'baseline review: title');
  const originalRoot = parsed.root;
  let root = originalRoot;
  if (id === 'kns-root') {
    const roster = root.children.findIndex(node => node.tag === 'table');
    assert.ok(roster > 0, 'baseline review: explicit council roster boundary');
    root = { ...root, children: root.children.slice(0, roster) };
  }
  if (id === 'home') assert.ok((attrs(root).class ?? '').split(/\s+/).includes('main'), 'baseline review: home boundary');
  else assert.equal(attrs(root).id, 'Main_Text', 'baseline review: Main_Text boundary');
  let selected, expectedText, newsEntries = 0, layoutTablesConverted = 0;
  const uses = []; let omittedImages = 0;
  function checkSource(node) {
    for (const element of descendants(node, () => true)) {
      assert.ok(!['script', 'style', 'template', 'iframe', 'object', 'form'].includes(element.tag), 'baseline review: active/unsupported content');
      for (const { name, value } of element.attrs) {
        assert.ok(!/^on/i.test(name) && !['hidden', 'aria-hidden', 'srcdoc'].includes(name), 'baseline review: concealed/active attributes');
        if (name === 'style') assert.ok(!/display\s*:|visibility\s*:|url\s*\(|expression\s*\(/i.test(value), 'baseline review: presentation requires separate review');
      }
    }
  }
  function clean(node) {
    if (node.type === 'text') return structuredClone(node);
    const values = attrs(node);
    if (node.tag === 'img') { omittedImages++; return TEXT(values.alt ?? ''); }
    const kept = Object.fromEntries(Object.entries(values).filter(([name]) => !['class', 'style', 'align', 'valign', 'width', 'height', 'border', 'cellpadding', 'cellspacing'].includes(name)));
    return ELEMENT(node.tag, node.children.map(clean), kept);
  }
  function listEntry(dateNode, anchor, summaryNodes = [], level = 'h2') {
    const label = norm(rawText(dateNode));
    assert.match(label, /^\d{2}\.\d{2}\.\d{4}$/, 'baseline review: exact source date');
    const date = label.slice(6) + '-' + label.slice(3, 5) + '-' + label.slice(0, 2);
    assertIsoDate(date, 'baseline review: calendar date');
    assert.ok(anchor.tag === 'a' && norm(rawText(anchor)), 'baseline review: named news link');
    newsEntries++;
    return ELEMENT('li', [ELEMENT('article', [ELEMENT('time', [TEXT(label)], { datetime: date, class: 'news-card__date' }),
      ELEMENT(level, [clean(anchor)], { class: 'news-card__title' }), ...summaryNodes.map(clean)], { class: 'news-card' })]);
  }
  if (id === 'home') {
    const allLists = descendants(root, node => node.tag === 'ul');
    const sections = ['Новости', 'Последние обновления'].map(heading => {
      const matches = allLists.filter(ul => elements(ul)[0]?.tag === 'li' &&
        elements(elements(ul)[0])[0]?.tag === 'h2' && norm(rawText(elements(elements(ul)[0])[0])) === heading);
      assert.equal(matches.length, 1, 'baseline review: one named home list'); return matches[0];
    });
    const tables = elements(root).filter(node => node.tag === 'table');
    const intros = tables.map(table => descendants(table, node => node.tag === 'p').filter(p => norm(rawText(p))))
      .filter(ps => ps.length === 2 && ps.every(p => !descendants(p, n => ['a', 'img'].includes(n.tag)).length));
    assert.equal(intros.length, 1, 'baseline review: unique two-paragraph introduction');
    const intro = intros[0]; intro.forEach(checkSource); sections.forEach(checkSource);
    expectedText = norm([...intro, ...sections].map(readableText).join('\n'));
    selected = [ELEMENT('div', intro.map(clean), { class: 'home-introduction' }), ...sections.map(ul => {
      const items = elements(ul); const heading = elements(items[0])[0]; const archive = items.at(-1);
      assert.equal(elements(archive).length, 1, 'baseline review: archive link shape');
      assert.equal(elements(archive)[0].tag, 'a', 'baseline review: archive link');
      const entries = items.slice(1, -1).map(item => {
        const inner = elements(item); assert.ok(inner.length === 1 && inner[0].tag === 'ul', 'baseline review: home entry shape');
        const ps = descendants(inner[0], n => n.tag === 'p');
        assert.equal(ps.length, 2, 'baseline review: date/title pair');
        const links = descendants(ps[1], n => n.tag === 'a'); assert.equal(links.length, 1, 'baseline review: one news link');
        return listEntry(ps[0], links[0], [], 'h3');
      });
      return ELEMENT('section', [clean(heading), ELEMENT('ul', entries, { class: 'news-list' }), ELEMENT('p', [clean(elements(archive)[0])])], { class: 'content-section home-news' });
    })];
  } else {
    checkSource(root);
    const headings = elements(root).filter(n => n.tag === 'h1');
    assert.equal(headings.length, 1, 'baseline review: one source H1');
    assert.equal(norm(rawText(headings[0])), title, 'baseline review: source title mismatch');
    selected = root.children.filter(node => node !== headings[0]);
    if (id === 'news-kyrgyzstan') {
      assertIsoDate(publishedAt, 'baseline review: article publication date');
      const dates = selected.filter(n => n.type === 'element' && n.tag === 'p' && /^\d{2}\.\d{2}\.\d{4}$/.test(norm(rawText(n))));
      assert.equal(dates.length, 1, 'baseline review: one article date');
      assert.equal(norm(rawText(dates[0])), publishedAt.slice(8) + '.' + publishedAt.slice(5, 7) + '.' + publishedAt.slice(0, 4), 'baseline review: article date mismatch');
      selected = selected.filter(n => n !== dates[0]);
    }
    expectedText = norm(selected.map(readableText).join(''));
    if (id === 'news') {
      const entries = [], pagination = []; let paginationStarted = false;
      for (const node of selected) {
        if (node.type === 'text') { assert.ok(!norm(node.value), 'baseline review: unexpected news text'); continue; }
        if (node.tag !== 'table') { assert.equal(node.tag, 'p', 'baseline review: news pagination paragraph'); paginationStarted = true; pagination.push(clean(node)); continue; }
        assert.ok(!paginationStarted, 'baseline review: news after pagination');
        // Ровно одна layout-ячейка; настоящую таблицу данных так преобразовывать нельзя.
        const rows = descendants(node, n => n.tag === 'tr'), cells = descendants(node, n => ['td', 'th'].includes(n.tag));
        assert.ok(rows.length === 1 && cells.length === 1 && cells[0].tag === 'td' &&
          !descendants(node, n => ['caption', 'th'].includes(n.tag) || Object.keys(attrs(n)).some(a => ['rowspan', 'colspan', 'scope', 'headers'].includes(a))).length,
        'baseline review: simple news layout table only');
        const children = elements(cells[0]);
        assert.ok(children.length === 3 && children[0].tag === 'p' && children[1].tag === 'a' && children[2].tag === 'p', 'baseline review: news entry schema');
        layoutTablesConverted++; entries.push(listEntry(children[0], children[1], [children[2]]));
      }
      selected = [ELEMENT('ul', entries, { class: 'news-list' }), ...pagination];
      assert.ok(newsEntries > 0, 'baseline review: nonempty news page');
    } else selected = selected.map(clean);
    if (['about','kns-root','kspp-root','consortium-root'].includes(id)) selected = selected.flatMap(node => {
      if (node.tag !== 'p' || !node.children.some(child => child.tag === 'br')) return [node];
      const groups = [[]]; for (const child of node.children) { if (child.tag === 'br') groups.push([]); else groups.at(-1).push(child); }
      return groups.filter(group => norm(group.map(readableText).join(''))).map(group => ELEMENT('p', group));
    });
    if (id === 'consortium-root') selected = selected.map(node => node.tag === 'h4' ? { ...node, tag: 'h2' } : node);
  }
  const preparedRoot = ELEMENT('div', selected, id === 'home' ? {} : { id: 'Main_Text' });
  const actualText = norm(readableText(preparedRoot));
  assert.equal(actualText, expectedText, 'baseline review: text lost or reordered within reviewed selection');
  for (const anchor of descendants(preparedRoot, n => n.tag === 'a')) {
    const originalHref = attrs(anchor).href;
    assert.ok(typeof originalHref === 'string' && norm(rawText(anchor)), 'baseline review: named anchor required');
    const url = new URL(originalHref, sourceUrl);
    assert.ok(url.protocol === 'https:' && !url.username && !url.password && !/[\u0000-\u0020\\]/.test(originalHref) &&
      ![...url.searchParams.keys()].some(key => /^(?:password|passwd|secret|token|access_token|api_key|authorization)$/i.test(key)), 'baseline review: safe HTTPS target');
    assert.ok(!attrs(anchor).id, 'baseline review: existing link ID needs separate mapping');
    const contentId = `link-${id}-${String(uses.length + 1).padStart(3, '0')}`;
    anchor.attrs.push({ name: 'id', value: contentId });
    anchor.attrs = anchor.attrs.map(a => a.name === 'href' ? { ...a, value: url.href } : a);
    uses.push({ contentId, originalHref, resolvedUrl: url.href, label: norm(rawText(anchor)) });
  }
  const voidTags = new Set(['br', 'hr', 'col', 'img']);
  const serialize = node => node.type === 'text' ? escapeText(node.value) : `<${node.tag}${node.attrs.map(a => ` ${a.name}="${escapeText(a.value)}"`).join('')}>` +
    (voidTags.has(node.tag) ? '' : node.children.map(serialize).join('') + `</${node.tag}>`);
  const html = serialize(preparedRoot) + '\n';
  reviewedFragment(html, node => ({ href: node.attrs.href }));
  const contentExtent = id === 'about' && omittedImages === 0 ? 'full' : 'excerpt';
  return { html, uses, contentExtent, expected: { ...parsed, root: preparedRoot },
    audit: { textPreserved: true, normalizedTextCharacters: actualText.length,
      selectedTextSha256: createHash('sha256').update(actualText).digest('hex'), omittedImages,
      sourceImagesNotIncluded: descendants(originalRoot, node => node.tag === 'img').length,
      sourceTablesNotIncluded: id === 'kns-root' ? descendants(originalRoot, node => node.tag === 'table').length : 0, newsEntries, layoutTablesConverted,
      excludesLegacyChrome: true, scientificAccuracyVerified: false, newSourceRequests: 0 } };
}
