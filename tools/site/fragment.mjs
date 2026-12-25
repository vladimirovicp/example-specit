import assert from 'node:assert/strict';
import { escapeText } from './render.mjs';

const TAGS = new Set('div span section article p h2 h3 h4 h5 h6 ul ol li dl dt dd blockquote table caption thead tbody tfoot tr th td colgroup col a strong em b i u s sup sub code pre br hr time abbr address img'.split(' '));
const VOID = new Set(['br', 'hr', 'col', 'img']);
const GLOBAL = new Set(['id', 'class', 'title', 'lang', 'dir']);
const ATTRS = { a: ['href'], img: ['src', 'alt', 'width', 'height', 'loading', 'decoding'],
  td: ['headers', 'colspan', 'rowspan'], th: ['headers', 'colspan', 'rowspan', 'scope'],
  col: ['span'], colgroup: ['span'], ol: ['start', 'reversed'], li: ['value'], time: ['datetime'] };

function decode(value) {
  assert.ok(!/[<>]/.test(value), 'fragment: raw angle bracket');
  const result = value.replace(/&([^;\s&]+);/g, (entity, name) => {
    const known = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0' };
    if (Object.hasOwn(known, name)) return known[name];
    assert.match(name, /^#(?:\d+|x[\da-fA-F]+)$/, 'fragment: unknown entity');
    const number = name[1] === 'x' ? Number.parseInt(name.slice(2), 16) : Number(name.slice(1));
    assert.ok(number > 0 && number <= 0x10ffff && !(number >= 0xd800 && number <= 0xdfff), 'fragment: invalid entity');
    return String.fromCodePoint(number);
  });
  assert.ok(!/&(?!(?:amp|lt|gt|quot|apos|nbsp|#\d+|#x[\da-fA-F]+);)/.test(value), 'fragment: unescaped ampersand');
  assert.ok(!/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\ufffd]/.test(result), 'fragment: invalid character');
  return result;
}
function url(value, source = false) {
  assert.ok(value && value !== '#' && !/[\u0000-\u0020\\]/.test(value), 'fragment: invalid URL');
  if (/^[a-z][\w+.-]*:/i.test(value)) {
    const parsed = new URL(value);
    assert.ok(parsed.protocol === 'https:' && !parsed.username && !parsed.password, 'fragment: unsafe URL scheme/credentials');
  } else assert.ok(source || (!value.startsWith('/') && !value.startsWith('//')), 'fragment: local relative URL required');
}

// Валидатор намеренно УЗКОГО канонического формата проверенных фрагментов, не HTML-парсер старого сайта.
// Raw импортируется только через inert-parser. Здесь неизвестная грамматика отвергается, а не исправляется.
export function reviewedFragment(html, resolveResource = null) {
  assert.ok(typeof html === 'string' && html.length > 0 && html.length <= 1000000, 'fragment: bounded nonempty content required');
  const stack = []; const ids = new Set(); const output = []; const references = []; let position = 0; let nodes = 0;
  while (position < html.length) {
    const rest = html.slice(position);
    if (!rest.startsWith('<')) {
      const end = html.indexOf('<', position); const segment = html.slice(position, end === -1 ? html.length : end);
      decode(segment); output.push(segment); position += segment.length; continue;
    }
    if (rest.startsWith('<!--')) {
      const comment = rest.match(/^<!--([^<>]*?)-->/);
      assert.ok(comment && !comment[1].includes('--'), 'fragment: unsupported comment');
      output.push(comment[0]); position += comment[0].length; continue;
    }
    const closing = rest.match(/^<\/([a-z][a-z0-9-]*)>/);
    if (closing) {
      const current = stack.pop();
      assert.equal(current?.tag, closing[1], 'fragment: unbalanced element'); output.push(closing[0]);
      if (current.externalNote) output.push(' <span class="external-note">(внешний сайт)</span>');
      position += closing[0].length; continue;
    }
    const opening = rest.match(/^<([a-z][a-z0-9-]*)((?:\s+[a-z][\w:-]*="[^"<>]*")*)\s*>/);
    assert.ok(opening && TAGS.has(opening[1]) && ++nodes <= 10000 && stack.length < 80, 'fragment: unsupported tag/grammar/limit');
    const tag = opening[1]; const attrs = {};
    for (const match of opening[2].matchAll(/\s+([a-z][\w:-]*)="([^"<>]*)"/g)) {
      const name = match[1];
      assert.ok(!Object.hasOwn(attrs, name) && (GLOBAL.has(name) || (ATTRS[tag] ?? []).includes(name)), 'fragment: unsupported/duplicate attribute');
      attrs[name] = decode(match[2]);
      if (name === 'id') {
        assert.ok(attrs.id && !/[\s"'<>`=]/u.test(attrs.id) && !ids.has(attrs.id), 'fragment: invalid/duplicate id'); ids.add(attrs.id);
      }
    }
    const resources = ['href', 'src'].filter((name) => Object.hasOwn(attrs, name));
    let externalNote = false;
    if (resources.length) {
      for (const name of resources) url(attrs[name], true);
      assert.equal(typeof resolveResource, 'function', 'fragment: URL resolver required');
      const replacement = resolveResource({ tag, attrs: { ...attrs } });
      assert.ok(replacement && resources.every((name) => typeof replacement[name] === 'string'), 'fragment: resolved resources required');
      for (const name of resources) {
        url(replacement[name]);
        if (name === 'src') assert.ok(!/^https:/.test(replacement[name]), 'fragment: local subresource required');
        attrs[name] = replacement[name]; references.push({ tag, attribute: name, value: attrs[name], id: attrs.id ?? null });
      }
      externalNote = tag === 'a' && replacement.externalNote === true;
      output.push(`<${tag}${Object.entries(attrs).map(([name, value]) => ` ${name}="${escapeText(value)}"`).join('')}>`);
    } else output.push(opening[0]);
    if (tag === 'img') {
      assert.ok(Object.hasOwn(attrs, 'src') && Object.hasOwn(attrs, 'alt'), 'fragment: local image/alt required');
      assert.ok(['width', 'height'].every((name) => /^\d+$/.test(attrs[name] ?? '') && Number(attrs[name]) > 0 && Number(attrs[name]) <= 100000), 'fragment: reviewed image dimensions required');
    }
    if (tag === 'a') assert.ok(Object.hasOwn(attrs, 'href'), 'fragment: anchor requires href; use span for an ID');
    if (!VOID.has(tag)) stack.push({ tag, externalNote });
    position += opening[0].length;
  }
  assert.equal(stack.length, 0, 'fragment: unclosed element');
  return { html: output.join(''), ids, references };
}
