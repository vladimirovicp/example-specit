import assert from 'node:assert/strict';

const ACTIVE = new Set(['script','style','template']);
const TABLE = new Set(['table','caption','thead','tbody','tfoot','tr','th','td','colgroup','col']);
const SEMANTIC = new Set('body main div span section article p h1 h2 h3 h4 h5 h6 ul ol li dl dt dd blockquote table caption thead tbody tfoot tr th td colgroup col a img strong em b i u s sup sub code pre br hr time abbr address'.split(' '));
const normalize = value => value.replace(/\s+/gu,' ').trim();
const same = (left,right) => JSON.stringify(left) === JSON.stringify(right);

function webTarget(value,base) {
  if(typeof value !== 'string' || !value || /[\u0000-\u0020\\]/.test(value)) return null;
  try {
    const url = new URL(value,base);
    if(!['https:','http:'].includes(url.protocol) || url.username || url.password) return null;
    if([...url.searchParams.keys()].some(key=>/^(?:password|passwd|secret|token|access_token|api_key|authorization)$/i.test(key))) return null;
    return url.href;
  } catch { return null; }
}

// Диагностика уже инертных деревьев, НЕ sanitizer/редактор, не проверка истинности текста и не review approval.
export function reviewProjection({source,candidate,sourceUrl}) {
  assert.ok(source?.root && candidate?.root && source.activeBodyNodes === 0 && candidate.activeBodyNodes === 0, 'review: inert nonempty roots required');
  const base = new URL(sourceUrl); assert.ok(['http:','https:'].includes(base.protocol) && !base.username && !base.password, 'review: source URL');
  function inspect(root) {
    const data = {tables:[],headings:[],ids:[],links:[],counts:{tables:0,images:0,webLinks:0,nonWebOrBlockedLinks:0,activeElements:0},attributes:{},otherElements:{}};
    let nodes=0;
    const layoutCell = root.type==='element' && root.tag==='td' && root.attrs?.some(attr=>attr.name==='class' && attr.value.split(/\s+/).includes('main'));
    function walk(node,depth=0) {
      assert.ok(node && depth<=80 && ++nodes<=10000, 'review: tree limit');
      if(node.type==='text'){assert.equal(typeof node.value,'string','review: text');return node.value;}
      assert.ok(node.type==='element' && typeof node.tag==='string' && Array.isArray(node.attrs) && Array.isArray(node.children),'review: node shape');
      const attrs = new Map(node.attrs.map(attr=>[attr.name.toLowerCase(),attr.value]));
      for(const name of attrs.keys()) data.attributes[name]=(data.attributes[name]??0)+1;
      if(ACTIVE.has(node.tag)){data.counts.activeElements++;return '';}
      if(!SEMANTIC.has(node.tag)) data.otherElements[node.tag]=(data.otherElements[node.tag]??0)+1;
      const id=attrs.get('id') ?? (node.tag==='a'?attrs.get('name'):null); if(id) data.ids.push(id);
      if(TABLE.has(node.tag) && !(node===root && layoutCell)) {
        data.tables.push({tag:node.tag,attrs:[...attrs].filter(([name])=>['rowspan','colspan','span','scope','headers'].includes(name)).sort(([a],[b])=>a.localeCompare(b))});
        if(node.tag==='table') data.counts.tables++;
      }
      if(node.tag==='img'){data.counts.images++;return attrs.get('alt') ?? '';}
      const text = node.children.map(child=>walk(child,depth+1)).join('');
      if(/^h[1-6]$/.test(node.tag)) data.headings.push({tag:node.tag,text:normalize(text)});
      if(node.tag==='a' && attrs.has('href')) {
        const target = webTarget(attrs.get('href'),sourceUrl);
        if(target){data.links.push({target,label:normalize(text)});data.counts.webLinks++;}
        else data.counts.nonWebOrBlockedLinks++;
      }
      return text;
    }
    data.text=normalize(walk(root));data.layoutCell=layoutCell;return data;
  }
  const before=inspect(source.root),after=inspect(candidate.root);
  return {checks:{normalizedTextEqual:before.text===after.text,tableSemanticsEqual:same(before.tables,after.tables),
    headingsEqual:same(before.headings,after.headings),idsEqual:same(before.ids,after.ids),webLinksEqual:same(before.links,after.links)},
    sourceCounts:{...before.counts,normalizedTextCharacters:before.text.length},candidateCounts:{...after.counts,normalizedTextCharacters:after.text.length},
    sourceAttributeKinds:before.attributes,sourceOtherElements:before.otherElements,sourceLayoutCellNeedsNormalization:before.layoutCell,
    comparisonScope:'Normalized selected DOM text (including image alt), headings, IDs, table spans/headers/scope and allowed web-link order/labels/targets. Not CSS visibility, omitted active content, rights, scientific accuracy or complete material boundaries.',
    reviewed:false,contentExtent:null,manualReviewRequired:true};
}
