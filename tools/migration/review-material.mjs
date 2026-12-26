import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { escapeText } from '../site/render.mjs';
import { reviewedFragment } from '../site/fragment.mjs';

const norm=value=>value.replace(/\s+/gu,' ').trim();
const attrs=node=>Object.fromEntries((node.attrs??[]).map(a=>[a.name,a.value]));
const element=(tag,children=[],values={})=>({type:'element',tag,children,attrs:Object.entries(values).map(([name,value])=>({name,value}))});
const BLOCKS=new Set('div p h1 h2 h3 h4 h5 h6 li dt dd blockquote pre'.split(' '));
const TAGS=new Set('p br strong em b i u s sup sub a span h2 h3 h4 h5 h6 ul ol li dl dt dd blockquote pre code abbr'.split(' '));
function readable(node){if(node.type==='text')return node.value;if(node.tag==='br')return '\n';const s=node.children.map(readable).join('');return BLOCKS.has(node.tag)?'\n'+s+'\n':s;}
function visit(root,callback){let count=0;function walk(n,depth=0){assert.ok(n&&++count<=10000&&depth<=80,'material selection: tree limit');if(n.type==='text'){assert.equal(typeof n.value,'string');return;}assert.ok(n.type==='element'&&Array.isArray(n.children)&&Array.isArray(n.attrs),'material selection: inert tree');callback(n);n.children.forEach(c=>walk(c,depth+1));}walk(root);}

// Draft-предложение для уже обследованных простых текстовых Main_Text. Не parser,
// sanitizer общего HTML или approval; таблицы/формы/медиа требуют отдельного рецепта.
export function selectTextMaterial(parsed,{id,title,sourceUrl}){
  assert.ok(parsed?.activeBodyNodes===0&&Array.isArray(parsed.issues)&&!parsed.issues.length&&parsed.root?.tag==='td'&&attrs(parsed.root).id==='Main_Text','material selection: unique inert Main_Text');
  assert.deepEqual(Object.keys(attrs(parsed.root)),['id'],'material selection: source root attributes need separate review');
  assert.match(id??'',/^[a-zA-Z][a-zA-Z0-9_-]*$/,'material selection: ID');
  const source=new URL(sourceUrl);assert.equal(source.origin,'https://www.microbe.ru','material selection: source origin');
  const headings=parsed.root.children.filter(n=>n.tag==='h1');assert.equal(headings.length,1,'material selection: one H1');assert.equal(norm(readable(headings[0])),title,'material selection: source title');
  const original=parsed.root.children.filter(n=>n!==headings[0]);
  const uses=[],ids=new Set();let emptyDuplicateLinksRemoved=0;
  visit(parsed.root,n=>{
    for(const a of n.attrs)assert.ok(!/^on/i.test(a.name)&&!['hidden','aria-hidden','style','srcdoc'].includes(a.name),'material selection: hidden/active source');
    if(attrs(n).id){assert.ok(!ids.has(attrs(n).id),'material selection: duplicate ID');ids.add(attrs(n).id);}
  });
  function cleanChildren(children){
    return children.flatMap((n,index)=>{
      if(n.tag==='a'&&!norm(readable(n))&&Object.keys(attrs(n)).length===1&&attrs(n).href){
        const previous=children.slice(0,index).filter(c=>c.type!=='text'||norm(c.value)).at(-1);
        if(previous?.tag==='a'&&norm(readable(previous))&&attrs(previous).href===attrs(n).href){emptyDuplicateLinksRemoved++;return[];}
      }
      return[clean(n)];
    });
  }
  function clean(n){
    if(n.type==='text')return structuredClone(n);
    assert.ok(TAGS.has(n.tag),'material selection: unsupported tag requires separate review');
    const values=attrs(n);for(const name of Object.keys(values))assert.ok(['id','title','lang','dir','href','align'].includes(name),'material selection: unknown attribute requires separate review');
    if(values.align)assert.ok(['left','center','right','justify'].includes(values.align),'material selection: presentation');
    const kept=Object.fromEntries(Object.entries(values).filter(([name])=>name!=='align'));
    if(n.tag==='a'){
      assert.ok(typeof values.href==='string'&&values.href&&!/[\u0000-\u0020\\]/.test(values.href)&&norm(readable(n)),'material selection: named safe link');
      const url=new URL(values.href,sourceUrl);assert.ok(url.protocol==='https:'&&!url.username&&!url.password&&![...url.searchParams.keys()].some(k=>/^(password|passwd|secret|token|access_token|api_key|authorization)$/i.test(k)),'material selection: safe HTTPS target');
      const contentId=values.id??`link-${id}-${String(uses.length+1).padStart(3,'0')}`;
      if(!values.id){assert.ok(!ids.has(contentId),'material selection: generated ID collision');ids.add(contentId);}
      kept.href=url.href;kept.id=contentId;uses.push({contentId,originalHref:values.href,resolvedUrl:url.href,label:norm(readable(n))});
    }else assert.ok(!Object.hasOwn(values,'href'),'material selection: href only on anchor');
    const tag=n.tag==='h4'?'h2':n.tag==='h5'?'h3':n.tag==='h6'?'h4':n.tag;
    return element(tag,cleanChildren(n.children),kept);
  }
  const selected=cleanChildren(original).flatMap(n=>{
    if(n.tag!=='p'||!n.children.some(c=>c.tag==='br'))return[n];
    const groups=[[]];for(const c of n.children){if(c.tag==='br')groups.push([]);else groups.at(-1).push(c);}
    // ID/атрибуты относятся к исходному абзацу, не дублируются при делении.
    const paragraphs=groups.filter(g=>norm(g.map(readable).join(''))).map(g=>element('p',g));
    if(!paragraphs.length)return[n];paragraphs[0].attrs=n.attrs;return paragraphs;
  });
  const root=element('div',selected,{id:'Main_Text'}),before=norm(original.map(readable).join('')),after=norm(readable(root));
  assert.equal(after,before,'material selection: text lost or reordered');assert.ok(after.length,'material selection: empty content');
  const serialize=n=>n.type==='text'?escapeText(n.value):`<${n.tag}${n.attrs.map(a=>` ${a.name}="${escapeText(a.value)}"`).join('')}>`+(n.tag==='br'?'':n.children.map(serialize).join('')+`</${n.tag}>`);
  const html=serialize(root)+'\n';reviewedFragment(html,n=>({href:n.attrs.href}));
  return{html,uses,expected:{...parsed,root},proposedExtent:uses.length?'excerpt':'full',reviewed:false,
    audit:{textPreserved:true,sourceTextSha256:createHash('sha256').update(before).digest('hex'),normalizedTextCharacters:after.length,webLinks:uses.length,emptyDuplicateLinksRemoved,omittedImages:0,omittedTables:0,sourceRequests:0,scientificAccuracyVerified:false}};
}

export function compareSnapshotVariants({leftBytes,rightBytes,left,right,leftUrl,rightUrl}){
  assert.ok(Buffer.isBuffer(leftBytes)&&Buffer.isBuffer(rightBytes)&&leftBytes.equals(rightBytes),'variant: exact snapshot bytes differ');
  assert.ok(left?.root&&right?.root&&left.activeBodyNodes===0&&right.activeBodyNodes===0&&!left.issues.length&&!right.issues.length,'variant: inert roots');
  assert.equal(JSON.stringify(left.root),JSON.stringify(right.root),'variant: selected source tree differs');
  function references(root,base){const found=[];visit(root,n=>{for(const a of n.attrs.filter(a=>['src','href','data','poster','action'].includes(a.name)))found.push({tag:n.tag,attribute:a.name,target:new URL(a.value,base).href});});return found;}
  const a=references(left.root,leftUrl),b=references(right.root,rightUrl);assert.deepEqual(a,b,'variant: resolved material references differ');
  return{method:'identical-snapshot-and-resolved-material-references',snapshotSha256:createHash('sha256').update(leftBytes).digest('hex'),resolvedReferencesSha256:createHash('sha256').update(JSON.stringify(a)).digest('hex'),resolvedReferenceCount:a.length};
}
