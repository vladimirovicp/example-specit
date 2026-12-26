import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { buildSite } from '../../tools/site/build.mjs';
import { readOutput } from '../../tools/site/audit.mjs';
import { PROJECT_ROOT, ensureDirectory } from '../../tools/site/prepare.mjs';
import { createOfflineBrowserHost } from '../../tools/migration/browser-host.mjs';

// Отдельный явный тест реального reviewed-состава; требует локальные свидетельства.
// Обычный npm test его НЕ запускает. Единственная сеть — собственный loopback.
test('real navigation preview: all ready routes, directions, keyboard, native disclosure and no-JS', {timeout:120000}, async t=>{
  const built=await buildSite({mode:'preview'}),files=readOutput(built.buildRoot),registry=JSON.parse(readFileSync(join(PROJECT_ROOT,'src/content/site/registry.json')));
  const homeSource=readFileSync(join(PROJECT_ROOT,registry.materials.find(m=>m.id==='home').bodyPath),'utf8');
  const tableReceipt=JSON.parse(readFileSync(join(PROJECT_ROOT,'src/content/site/reviewed-tables.json')));
  const referenceReceipt=JSON.parse(readFileSync(join(PROJECT_ROOT,'src/content/site/reviewed-references.json')));
  const complexReceipt=JSON.parse(readFileSync(join(PROJECT_ROOT,'src/content/site/reviewed-complex.json')));
  const tableProofs=[...tableReceipt.materials,...complexReceipt.materials.filter(p=>p.audit.sourceTables>0)];
  const referenceProofs=[...referenceReceipt.materials,...complexReceipt.materials];
  const run=mkdtempSync(join(ensureDirectory(PROJECT_ROOT,'.migration/reviews'),'navigation-ui-'));
  const prefix='/demo/navigation/',sockets=new Set(),missing=[],foreign=[],measurements=[],referenceChecks=[],homeChecks=[];
  const mime={html:'text/html; charset=utf-8',css:'text/css; charset=utf-8',js:'text/javascript; charset=utf-8',woff2:'font/woff2',ttf:'font/ttf'};
  const server=createServer((request,response)=>{
    const url=new URL(request.url,'http://127.0.0.1');let path=url.pathname.startsWith(prefix)?decodeURIComponent(url.pathname.slice(prefix.length)):null;
    if(path===''||path?.endsWith('/'))path+='index.html';
    if(!files.has(path)){if(!url.pathname.endsWith('/favicon.ico'))missing.push(url.pathname);response.writeHead(404);response.end();return;}
    response.setHeader('Content-Type',mime[path.split('.').at(-1)]??'application/octet-stream');response.end(files.get(path));
  });
  server.on('connection',socket=>{sockets.add(socket);socket.on('error',()=>socket.destroy());socket.on('close',()=>sockets.delete(socket));});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const origin=`http://127.0.0.1:${server.address().port}`;
  const host=createOfflineBrowserHost({executablePath:process.env.MIGRATION_BROWSER_PATH??'C:/Program Files/Yandex/YandexBrowser/Application/browser.exe',
    tempParent:process.env.MIGRATION_BROWSER_TEMP??join(process.env.LOCALAPPDATA??'','Temp','opencode')});
  let cdp,contextId,targetId,send,sessionId;let passed=0,cleanup;
  const evaluate=async expression=>{const r=await send('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});assert.ok(!r.exceptionDetails,'own browser expression');return r.result.value;};
  async function navigate(path){
    let timer,off,done;const ready=new Promise((resolve,reject)=>{done=resolve;off=cdp.subscribe(m=>{if(m.sessionId===sessionId&&m.method==='Page.loadEventFired')resolve();});timer=setTimeout(()=>reject(Error('own load timeout')),5000);});ready.catch(()=>{});
    try{const url=origin+prefix+path;host.assertUrlAllowed(url);const r=await send('Page.navigate',{url});assert.ok(!r.errorText);if(!r.loaderId)done();await ready;}
    finally{clearTimeout(timer);off?.();}
    assert.equal(await evaluate('document.readyState'), 'complete');
  }
  async function key(key,code,vk,modifiers=0){
    const text=key==='Enter'?'\r':key===' '?' ':'';
    await send('Input.dispatchKeyEvent',{type:text?'keyDown':'rawKeyDown',key,code,windowsVirtualKeyCode:vk,nativeVirtualKeyCode:vk,modifiers,...(text?{text,unmodifiedText:text}:{})});
    await send('Input.dispatchKeyEvent',{type:'keyUp',key,code,windowsVirtualKeyCode:vk,nativeVirtualKeyCode:vk,modifiers});
  }
  async function activate(expression){
    let timer,off;const loaded=new Promise((resolve,reject)=>{off=cdp.subscribe(m=>{if(m.sessionId===sessionId&&m.method==='Page.loadEventFired')resolve();});timer=setTimeout(()=>reject(Error('own link load timeout')),5000);});loaded.catch(()=>{});
    try{assert.equal(await evaluate(`(()=>{const a=${expression};if(!a)return false;a.focus();return true;})()`),true);await key('Enter','Enter',13);await loaded;}
    finally{clearTimeout(timer);off?.();}
  }
  async function subtest(name,body){await t.test(name,async()=>{await body();passed++;});}
  function inspect(){
    const pairs=new Map();const rgb=v=>v.match(/[\d.]+/g)?.map(Number);const lum=c=>c.slice(0,3).map(v=>{v/=255;return v<=0.04045?v/12.92:((v+0.055)/1.055)**2.4;}).reduce((s,v,i)=>s+v*[0.2126,0.7152,0.0722][i],0);
    let unknown=0;
    for(const node of document.querySelectorAll('h1,h2,h3,p,a,span,summary,button,time,th,td,caption')){
      if(!node.textContent.trim()||!node.getClientRects().length)continue;const fg=rgb(getComputedStyle(node).color);let el=node,bg;
      while(el){const c=rgb(getComputedStyle(el).backgroundColor);if(c&&(c.length===3||c[3]===1)){bg=c;break;}if(c&&c[3]!==0){unknown++;break;}el=el.parentElement;}
      bg??=[255,255,255];if(!fg||fg.length>3&&fg[3]!==1){unknown++;continue;}const a=lum(fg),b=lum(bg);pairs.set(fg.slice(0,3).join(',')+'/'+bg.slice(0,3).join(','),(Math.max(a,b)+0.05)/(Math.min(a,b)+0.05));
    }
    const layout=document.querySelector('.registry-page-layout'),context=layout?.querySelector('.section-context'),body=layout?.querySelector('.page-body');
    const geometry=context&&body?{columns:getComputedStyle(layout).gridTemplateColumns.split(/\s+/).length,contextRight:context.getBoundingClientRect().right,bodyLeft:body.getBoundingClientRect().left,contextTop:context.getBoundingClientRect().top,bodyTop:body.getBoundingClientRect().top}:null;
    const blocks=new Set('div p table tr td th h1 h2 h3 h4 h5 h6 li'.split(' '));
    const readable=n=>{if(n.nodeType===3)return n.data;if(n.localName==='br')return '\n';const s=[...n.childNodes].map(readable).join('');return blocks.has(n.localName)?'\n'+s+'\n':s;};
    const tableProjection=[...document.querySelectorAll('.content-table')].map(table=>[...table.rows].filter(row=>!row.closest('.table-added-headings')).map(row=>[...row.cells].map(cell=>({text:readable(cell).replace(/\s+/gu,' ').trim(),colspan:Number(cell.getAttribute('colspan')??'1'),rowspan:Number(cell.getAttribute('rowspan')??'1')}))));
    const tableRegions=[...document.querySelectorAll('.table-scroll')].map(region=>({clientWidth:region.clientWidth,scrollWidth:region.scrollWidth,role:region.getAttribute('role'),tabindex:region.tabIndex,named:document.getElementById(region.getAttribute('aria-labelledby'))?.localName==='caption',tableDisplay:getComputedStyle(region.querySelector('table')).display}));
    const brokenHeaders=[...document.querySelectorAll('th[headers],td[headers]')].filter(cell=>cell.getAttribute('headers').split(/\s+/).some(id=>{const h=document.getElementById(id);return h?.localName!=='th'||h.closest('table')!==cell.closest('table');})).length;
    const oversizedCellHeadings=[...document.querySelectorAll('.content-table :is(h2,h3,h4,h5,h6)')].filter(h=>parseFloat(getComputedStyle(h).fontSize)>parseFloat(getComputedStyle(h.closest('table')).fontSize)).length;
    const wrappingRowKeys=[...document.querySelectorAll('.content-table th[scope="row"]')].filter(h=>getComputedStyle(h).whiteSpace!=='nowrap').length;
    const eightColumnHeaders=[...document.querySelectorAll('.content-table')].filter(table=>[...table.querySelectorAll('tbody tr')].some(row=>row.children.length>=8)).map(table=>({height:table.querySelector('thead').getBoundingClientRect().height,minimumWidth:parseFloat(getComputedStyle(table).minInlineSize)}));
    return{width:innerWidth,scrollWidth:document.documentElement.scrollWidth,h1:document.querySelectorAll('h1').length,main:document.querySelectorAll('main').length,geometry,
      tableProjection,tableRegions,brokenHeaders,oversizedCellHeadings,wrappingRowKeys,eightColumnHeaders,
      directions:[...document.querySelectorAll('.section-directory__direction h2 a')].map(a=>new URL(a.href).pathname),pending:document.querySelectorAll('.section-directory__pending').length,
      pendingAnchors:document.querySelectorAll('.section-directory__pending a').length,fonts:document.fonts.check('16px "Golos Text"'),
      clipped:[...document.querySelectorAll('a,summary,h1,h2,h3,th,td,caption')].filter(n=>n.getClientRects().length&&(getComputedStyle(n).textOverflow==='ellipsis'||getComputedStyle(n).overflow==='hidden')).length,
      textCharacters:document.querySelector('.page-body').textContent.replace(/\s+/gu,' ').trim().length,
      minimumContrast:Math.min(...pairs.values()),pairs:[...pairs],unknownContrast:unknown};
  }
  function inspectReferences(proof){
    const root=document.querySelector('.page-body #Main_Text'),notes=new Set(proof.audit.interfaceIds);
    const blocks=new Set('div p h1 h2 h3 h4 h5 h6 li dt dd blockquote pre table tr td th'.split(' '));
    const norm=value=>value.replace(/\s+/gu,' ').trim();
    function readable(node){
      // Пробел прямо перед external-note добавлен нашим render, не источником.
      if(node.nodeType===3)return node.data===' '&&node.nextSibling?.classList?.contains('external-note')&&node.previousSibling?.localName==='a'?'':node.data;
      if(notes.has(node.id)||node.localName==='caption'||['external-note','table-help','table-added-headings'].some(c=>node.classList.contains(c)))return '';
      if(node.localName==='br')return '\n';
      const value=[...node.childNodes].map(readable).join('');return blocks.has(node.localName)?'\n'+value+'\n':value;
    }
    const references=proof.inertReferences.map(ref=>{
      const node=document.getElementById(ref.contentId),selection=window.getSelection(),range=document.createRange();
      selection.removeAllRanges();range.selectNodeContents(node);selection.addRange(range);
      const selected=norm(selection.toString()),rendered=norm(node.textContent);selection.removeAllRanges();
      return {id:ref.contentId,text:rendered,selectedSame:selected===rendered,
        plain:node.localName==='span'&&node.tabIndex===-1&&!node.closest('a,button,[role="button"],[role="link"]'),
        visible:node.getClientRects().length>0&&getComputedStyle(node).visibility==='visible'&&getComputedStyle(node).userSelect!=='none'};
    });
    const flows=(proof.audit.layoutFlows??[]).map(flow=>{
      const container=document.getElementById(flow.contentId);
      return {id:flow.contentId,plain:container.localName==='div'&&!container.querySelector('table'),
        order:[...container.querySelectorAll('[id]')].filter(n=>flow.cellContentIds.includes(n.id)).map(n=>n.id),
        cellTexts:flow.cellContentIds.map(id=>norm(readable(document.getElementById(id))))};
    });
    return {text:norm(readable(root)),references,flows,forbidden:root.querySelectorAll('form,input,textarea,button,iframe,img,video,a[href^="mailto:"],a[href^="http:"]').length,
      interfaceNodes:proof.audit.interfaceIds.every(id=>document.getElementById(id)?.getClientRects().length>0),
      namedLinks:proof.namedLinks.every(ref=>document.getElementById(ref.contentId)?.localName==='a'&&document.getElementById(ref.contentId).textContent.includes('Документ без подписи в источнике:'))};
  }
  function verifyReferences(proof,result){
    const textSha256=createHash('sha256').update(result.text).digest('hex');
    assert.equal(textSha256,proof.audit.retainedSourceTextSha256,'retained source text in real DOM, without separately recorded interface additions');
    assert.equal(result.forbidden,0);assert.ok(result.interfaceNodes&&result.namedLinks);
    for(const [index,ref]of result.references.entries()){
      assert.ok(ref.plain&&ref.visible&&ref.selectedSame,'visible/selectable text, no false contact action');
      assert.equal(createHash('sha256').update(ref.text).digest('hex'),proof.inertReferences[index].renderedTextSha256);
    }
    assert.equal(result.flows.length,(proof.audit.layoutFlows??[]).length);
    for(const [index,flow]of result.flows.entries()){
      const expected=proof.audit.layoutFlows[index];assert.ok(flow.plain);assert.deepEqual(flow.order,expected.cellContentIds);
      assert.deepEqual(flow.cellTexts.map(v=>createHash('sha256').update(v).digest('hex')),expected.cellTextSha256);
    }
    return {textSha256,plainReferences:result.references.length,retainedLayoutCells:result.flows.reduce((sum,f)=>sum+f.cellTexts.length,0),visibleAndSelectable:true,forbidden:result.forbidden};
  }
  function inspectHome(originalHtml,bindings){
    const original=new DOMParser().parseFromString(originalHtml,'text/html'),norm=v=>v.replace(/\s+/gu,' ').trim();
    const intro=document.querySelector('.home-introduction'),lists=[...document.querySelectorAll('.home-content > .home-news')];
    const times=root=>[...root.querySelectorAll('time')].map(t=>[t.getAttribute('datetime'),t.textContent]);
    return{width:innerWidth,newsTop:Math.round(lists[0].getBoundingClientRect().top+scrollY),
      introAfterUpdates:lists[1].getBoundingClientRect().bottom<=intro.getBoundingClientRect().top,
      introTextUnchanged:norm(intro.textContent)===norm(original.querySelector('.home-introduction').textContent),
      datesUnchanged:JSON.stringify(times(document.querySelector('.page-body')))===JSON.stringify(times(original)),
      titlesUnchanged:[...original.querySelectorAll('a[id]')].every(a=>norm(document.getElementById(a.id)?.textContent??'')===norm(a.textContent)),
      exactTargets:bindings.every(b=>document.getElementById(b.id)?.href===b.href),
      newsItems:lists.map(l=>l.querySelectorAll('.news-card').length),headings:[...document.querySelectorAll('main h2')].map(h=>h.textContent),
      duplicateBlocks:document.querySelectorAll('main .section-context,main .home-sections').length,
      noticeVisible:document.querySelector('.prototype-notice').getClientRects().length>0&&document.querySelector('.prototype-notice').textContent.includes('Перенос содержания не завершён'),
      detailsBelowIntro:document.querySelector('.home-provenance').getBoundingClientRect().top>intro.getBoundingClientRect().bottom,
      externalNotesVisible:[...document.querySelectorAll('.home-news .external-note')].every(n=>n.getClientRects().length>0&&getComputedStyle(n).display==='block'&&getComputedStyle(n).fontWeight==='400')};
  }
  const homeBindings=registry.uses.filter(u=>u.materialId==='home').map(u=>({id:u.contentId,
    href:u.targetKind==='external'?u.targetId:origin+prefix+registry.materials.find(m=>m.id===u.targetId).targetPath}));
  const homeInspection=`(${inspectHome.toString()})(${JSON.stringify(homeSource)},${JSON.stringify(homeBindings)})`;
  function verifyHome(result){
    assert.ok(result.introAfterUpdates&&result.introTextUnchanged&&result.datesUnchanged&&result.titlesUnchanged&&result.exactTargets);
    assert.deepEqual(result.newsItems,[3,3]);assert.equal(result.duplicateBlocks,0);
    assert.deepEqual(result.headings,['Новости','Последние обновления','Об институте','О прототипе и источниках']);
    assert.ok(result.noticeVisible&&result.detailsBelowIntro&&result.externalNotesVisible);
  }
  try{
    cdp=await host.start();({browserContextId:contextId}=await cdp.send('Target.createBrowserContext',{disposeOnDetach:true}));
    ({targetId}=await cdp.send('Target.createTarget',{url:'about:blank',browserContextId:contextId}));
    ({sessionId}=await cdp.send('Target.attachToTarget',{targetId,flatten:true}));send=(method,params={})=>cdp.send(method,params,sessionId);
    await send('Page.enable');await send('Network.enable');
    cdp.subscribe(m=>{if(m.sessionId===sessionId&&m.method==='Network.requestWillBeSent'&&/^https?:/.test(m.params.request.url)&&!m.params.request.url.startsWith(origin+'/'))foreign.push(m.params.type);});
    const expectedDirections=['index.html','kns/index.html','kspp/index.html','consorti/index.html'].map(p=>prefix+p);
    for(const width of [360,1440]){
      await send('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:false});
      await subtest(`home default ${width}px: news first, exact source components, visible limits and no duplicate menus`,async()=>{
        await navigate('index.html');await evaluate('(async()=>{await document.fonts.ready;scrollTo(0,0);return true;})()');
        assert.equal(await evaluate(`document.querySelector('.section-directory details').open`),false);
        const result=await evaluate(homeInspection);verifyHome(result);homeChecks.push({noJs:false,...result});
        assert.ok(result.newsTop<(width===1440?700:900),'news begins on first viewport, without technical paragraphs');
        const shot=await send('Page.captureScreenshot',{format:'png',fromSurface:true,captureBeyondViewport:false});
        writeFileSync(join(run,`home-default-${width}.png`),Buffer.from(shot.data,'base64'),{flag:'wx'});
        await evaluate(`document.querySelector('.home-about').scrollIntoView({block:'start'})`);
        const about=await send('Page.captureScreenshot',{format:'png',fromSurface:true,captureBeyondViewport:false});
        writeFileSync(join(run,`home-about-${width}.png`),Buffer.from(about.data,'base64'),{flag:'wx'});
      });
      for(const page of built.pages)await subtest(`${page.id} ${width}px: opened directory and branch, full labels, local fonts and contrast`,async()=>{
        await navigate(page.path);await evaluate(`(async()=>{await document.fonts.ready;for(const item of document.querySelectorAll('.section-directory details'))item.open=true;const branch=document.querySelector('.section-context details');if(branch)branch.open=true;return true;})()`);
        const value=await evaluate(`(${inspect.toString()})()`);
        value.tableCellProjectionSha256=createHash('sha256').update(JSON.stringify(value.tableProjection)).digest('hex');delete value.tableProjection;
        assert.ok(value.scrollWidth<=width&&value.h1===1&&value.main===1&&value.fonts&&value.clipped===0);
        assert.deepEqual(value.directions,expectedDirections);assert.equal(value.pendingAnchors,0);assert.ok(value.pending>0);
        assert.ok(value.minimumContrast>=4.5&&value.unknownContrast===0);assert.ok(value.textCharacters>0);
        if(width===1440&&page.id!=='home'&&value.geometry){assert.equal(value.geometry.columns,2,'no implicit grid columns inherited from pilot');assert.ok(value.geometry.bodyLeft>value.geometry.contextRight&&Math.abs(value.geometry.bodyTop-value.geometry.contextTop)<2,'desktop branch beside main body');}
        const tableProof=tableProofs.find(p=>p.id===page.id);
        if(tableProof){assert.equal(value.tableCellProjectionSha256,tableProof.audit.sourceCellProjectionSha256,'all source cells/spans in real DOM');assert.equal(value.tableRegions.length,tableProof.audit.sourceTables);assert.equal(value.brokenHeaders,0);assert.equal(value.oversizedCellHeadings,0);assert.equal(value.wrappingRowKeys,0);assert.ok(value.tableRegions.every(r=>r.named&&r.tabindex===0&&r.role==='group'&&r.tableDisplay==='table'&&(width!==360||r.scrollWidth>r.clientWidth)),'native named table scroll groups');}
        if(page.id==='detail-education-aspirant'){assert.equal(value.eightColumnHeaders.length,2);assert.ok(value.eightColumnHeaders.every(h=>h.height<360&&h.minimumWidth>=1536),'readable eight-column headers, not 600px bands of narrow columns');}
        const referenceProof=referenceProofs.find(p=>p.id===page.id);
        if(referenceProof){
          const result=await evaluate(`(${inspectReferences.toString()})(${JSON.stringify(referenceProof)})`);
          referenceChecks.push({id:page.id,width,noJs:false,...verifyReferences(referenceProof,result)});
        }
        measurements.push({id:page.id,...value});
        await evaluate(`for(const item of document.querySelectorAll('.section-directory__branch'))item.open=false;scrollTo(0,document.querySelector('.section-directory').getBoundingClientRect().top+scrollY-16)`);
        const screenshot=await send('Page.captureScreenshot',{format:'png',fromSurface:true,captureBeyondViewport:false});
        writeFileSync(join(run,`${page.id.replace(/[^\w-]/g,'_')}-${width}.png`),Buffer.from(screenshot.data,'base64'),{flag:'wx'});
        if(['text-education-sveden-document','text-institute-nid','text-institute-konkurs','archive-news-2','archive-updates-0','news-kyrgyzstan'].includes(page.id)){
          await evaluate(`(()=>{document.querySelector('.section-directory details').open=false;const c=document.querySelector('.section-context details');if(c)c.open=false;scrollTo(0,document.querySelector('main').getBoundingClientRect().top+scrollY)})()`);
          const content=await send('Page.captureScreenshot',{format:'png',fromSurface:true,captureBeyondViewport:false});
          writeFileSync(join(run,`body-${page.id.replace(/[^\w-]/g,'_')}-${width}.png`),Buffer.from(content.data,'base64'),{flag:'wx'});
        }
        if(tableProof){
          await evaluate(`(()=>{document.querySelector('.section-directory details').open=false;const c=document.querySelector('.section-context details');if(c)c.open=false;document.querySelector('.table-scroll').scrollIntoView({block:'start'});scrollBy(0,-80)})()`);
          const content=await send('Page.captureScreenshot',{format:'png',fromSurface:true,captureBeyondViewport:false});
          writeFileSync(join(run,`table-${page.id.replace(/[^\w-]/g,'_')}-${width}.png`),Buffer.from(content.data,'base64'),{flag:'wx'});
          if(tableProof.audit.tables.some(t=>t.columns>=8)){
            await evaluate(`document.querySelector('.table-scroll').scrollLeft=document.querySelector('.table-scroll').scrollWidth`);
            const end=await send('Page.captureScreenshot',{format:'png',fromSurface:true,captureBeyondViewport:false});
            writeFileSync(join(run,`table-end-${page.id.replace(/[^\w-]/g,'_')}-${width}.png`),Buffer.from(end.data,'base64'),{flag:'wx'});
          }
        }
        if(referenceProof){
          await evaluate(`(()=>{document.querySelector('.section-directory details').open=false;const c=document.querySelector('.section-context details');if(c)c.open=false;document.querySelector('.page-body #Main_Text').scrollIntoView({block:'start'});scrollBy(0,-16)})()`);
          const content=await send('Page.captureScreenshot',{format:'png',fromSurface:true,captureBeyondViewport:false});
          writeFileSync(join(run,`reference-${page.id.replace(/[^\w-]/g,'_')}-${width}.png`),Buffer.from(content.data,'base64'),{flag:'wx'});
          for(const [flowIndex,flow]of (referenceProof.audit.layoutFlows??[]).entries())for(const [cellIndex,contentId]of flow.cellContentIds.entries()){
            await evaluate(`document.getElementById(${JSON.stringify(contentId)}).scrollIntoView({block:'start'});scrollBy(0,-16)`);
            const cell=await send('Page.captureScreenshot',{format:'png',fromSurface:true,captureBeyondViewport:false});
            writeFileSync(join(run,`flow-${page.id}-${flowIndex+1}-${cellIndex+1}-${width}.png`),Buffer.from(cell.data,'base64'),{flag:'wx'});
          }
          if(referenceProof.audit.retainedSourceTextCharacters>20000){
            await evaluate(`[...document.querySelectorAll('.page-body #Main_Text p')].reverse().find(p=>p.textContent.trim()).scrollIntoView({block:'end'})`);
            const end=await send('Page.captureScreenshot',{format:'png',fromSurface:true,captureBeyondViewport:false});
            writeFileSync(join(run,`reference-end-${page.id}-${width}.png`),Buffer.from(end.data,'base64'),{flag:'wx'});
          }
          if(referenceProof.audit.omittedForms){
            await evaluate(`document.querySelector('.page-body #Main_Text').lastElementChild.scrollIntoView({block:'center'})`);
            const end=await send('Page.captureScreenshot',{format:'png',fromSurface:true,captureBeyondViewport:false});
            writeFileSync(join(run,`reference-end-${page.id.replace(/[^\w-]/g,'_')}-${width}.png`),Buffer.from(end.data,'base64'),{flag:'wx'});
          }
        }
      });
    }
    await send('Emulation.setDeviceMetricsOverride',{width:360,height:900,deviceScaleFactor:1,mobile:false});
    await subtest('home skip-link and Tab reach first real news link without a duplicated overview',async()=>{
      await navigate('index.html');await evaluate(`document.querySelector('.skip-link').focus()`);await key('Enter','Enter',13);
      assert.equal(await evaluate(`document.activeElement.id`),'main');
      await key('Tab','Tab',9);assert.equal(await evaluate(`document.activeElement.id`),'link-home-001');
      assert.equal(await evaluate(`document.activeElement.matches(':focus-visible')&&parseFloat(getComputedStyle(document.activeElement).outlineWidth)>=3`),true);
    });
    await subtest('home more-about interface link reaches the existing exact local About page',async()=>{
      await navigate('index.html');await activate(`document.querySelector('.home-about__link a')`);
      assert.equal(await evaluate('location.pathname'),prefix+'about/index.html');
    });
    await subtest('home CSS type scale 200% smoke preserves all content, not native text-only zoom',async()=>{
      await navigate('index.html');await evaluate(`document.documentElement.style.fontSize='200%'`);
      assert.equal(await evaluate(`document.documentElement.scrollWidth<=innerWidth`),true);
      assert.ok(await evaluate(`parseFloat(getComputedStyle(document.querySelector('.home-introduction p')).fontSize)>=32`));
      verifyHome(await evaluate(homeInspection));await evaluate(`document.documentElement.style.fontSize=''`);
    });
    await subtest('native directory Enter/Space, Tab/Shift+Tab and unchanged URL',async()=>{
      await navigate('index.html');const before=await evaluate('location.href');
      await evaluate(`document.querySelector('.section-directory summary').focus()`);await key('Enter','Enter',13);
      assert.equal(await evaluate(`document.querySelector('.section-directory details').open`),true);
      await key('Tab','Tab',9);assert.equal(await evaluate(`document.activeElement.matches('.section-directory a')`),true);
      await key('Tab','Tab',9,8);assert.equal(await evaluate(`document.activeElement.matches('.section-directory summary')`),true);
      assert.equal(await evaluate(`document.activeElement.matches(':focus-visible')&&parseFloat(getComputedStyle(document.activeElement).outlineWidth)>=3`),true);
      await key(' ','Space',32);assert.equal(await evaluate(`document.querySelector('.section-directory details').open`),false);
      assert.equal(await evaluate('location.href'),before);
    });
    await subtest('original mobile menu Enter/Space/Escape, focus and URL remain correct',async()=>{
      await navigate('index.html');const before=await evaluate('location.href');await evaluate(`document.querySelector('.site-navigation__toggle').focus()`);
      await key('Enter','Enter',13);assert.equal(await evaluate(`document.querySelector('.site-navigation__toggle').getAttribute('aria-expanded')`),'true');
      await key('Tab','Tab',9);await key('Escape','Escape',27);assert.equal(await evaluate(`document.activeElement.matches('.site-navigation__toggle')`),true);
      assert.equal(await evaluate(`document.querySelector('.site-navigation__toggle').getAttribute('aria-expanded')`),'false');
      await key(' ','Space',32);assert.equal(await evaluate(`document.querySelector('.site-navigation__toggle').getAttribute('aria-expanded')`),'true');
      assert.equal(await evaluate('location.href'),before);
    });
    for(const path of ['kns/index.html','kspp/index.html','consorti/index.html'])await subtest('directory local entry '+path,async()=>{
      await navigate('index.html');await evaluate(`document.querySelector('.section-directory details').open=true;document.querySelector('.section-directory a[href="./${path}"]').focus()`);await key('Enter','Enter',13);
      assert.equal(await evaluate('location.pathname'),prefix+path);
      assert.equal(await evaluate(`document.querySelector('.breadcrumbs a').getAttribute('href')`),'../index.html');
    });
    await subtest('direct nested article has News parent, correct local return and no false current News',async()=>{
      await navigate('news/kyrgyzstan-courses/index.html');
      assert.equal(await evaluate(`document.querySelectorAll('.site-navigation [aria-current="page"]').length`),0);
      await evaluate(`document.querySelector('.section-parent a').focus()`);await key('Enter','Enter',13);
      assert.equal(await evaluate('location.pathname'),prefix+'news/index.html');
    });
    const transitions=[['education','text-education-sveden-document'],['text-institute-service','education'],['archive-news-2','archive-news-11'],['archive-updates-0','archive-updates-2'],
      ['education','reference-education-common'],['education','reference-education-education'],['text-institute-service','reference-institute-rid'],['text-admissions','reference-education-celevoe'],
      ['text-admissions','detail-education-aspirant'],['text-institute-npd','detail-products-description']];
    for(const[from,to]of transitions){
      const source=registry.materials.find(m=>m.id===from),target=registry.materials.find(m=>m.id===to);if(!source&&!target)continue;
      await subtest('real local content link '+from+' -> '+to,async()=>{
        assert.ok(source&&target);const use=registry.uses.find(u=>u.materialId===from&&u.targetKind==='material'&&u.targetId===to);assert.ok(use,'verified exact source binding');
        await navigate(source.targetPath);await activate(`document.getElementById(${JSON.stringify(use.contentId)})`);assert.equal(await evaluate('location.pathname'),prefix+target.targetPath);
      });
    }
    if(registry.archivePages.length)await subtest('article -> exact page1 -> article round trip and both source lists visible',async()=>{
      await navigate('news/kyrgyzstan-courses/index.html');const expected=[prefix+'news/index.html',prefix+'news/page1/index.html'];
      assert.deepEqual(await evaluate(`[...document.querySelectorAll('.article-return a')].map(a=>new URL(a.href).pathname)`),expected);
      await activate(`[...document.querySelectorAll('.article-return a')].find(a=>a.pathname.endsWith('/news/page1/index.html'))`);assert.equal(await evaluate('location.pathname'),prefix+'news/page1/index.html');
      const use=registry.uses.find(u=>u.materialId==='archive-news-1'&&u.targetKind==='material'&&u.targetId==='news-kyrgyzstan');assert.ok(use);
      await activate(`document.getElementById(${JSON.stringify(use.contentId)})`);assert.equal(await evaluate('location.pathname'),prefix+'news/kyrgyzstan-courses/index.html');
    });
    await subtest('product description -> real production parent -> exact source content link round trip',async()=>{
      const product=registry.materials.find(m=>m.id==='detail-products-description'),parent=registry.materials.find(m=>m.id==='text-institute-npd');
      await navigate(product.targetPath);assert.equal(await evaluate(`new URL(document.querySelector('.section-parent a').href).pathname`),prefix+parent.targetPath);
      await activate(`document.querySelector('.section-parent a')`);assert.equal(await evaluate('location.pathname'),prefix+parent.targetPath);
      const use=registry.uses.find(u=>u.materialId===parent.id&&u.targetKind==='material'&&u.targetId===product.id);assert.ok(use);
      await activate(`document.getElementById(${JSON.stringify(use.contentId)})`);assert.equal(await evaluate('location.pathname'),prefix+product.targetPath);
    });
    for(const proof of tableProofs){
      const m=registry.materials.find(m=>m.id===proof.id);
      await subtest('table native keyboard scroll and Tab exit '+proof.id,async()=>{
        await navigate(m.targetPath);const before=await evaluate('location.href');
        await evaluate(`document.querySelector('.table-scroll').focus();document.querySelector('.table-scroll').scrollLeft=0`);
        await key('ArrowRight','ArrowRight',39);
        await send('Page.captureScreenshot',{format:'png',fromSurface:true,captureBeyondViewport:false});
        assert.ok(await evaluate(`document.querySelector('.table-scroll').scrollLeft>0`),'native arrow scroll');
        assert.equal(await evaluate(`document.activeElement.matches('.table-scroll:focus-visible')&&parseFloat(getComputedStyle(document.activeElement).outlineWidth)>=3`),true);
        await key('Tab','Tab',9);assert.equal(await evaluate(`document.activeElement===document.querySelector('.table-scroll')`),false);
        assert.equal(await evaluate('location.href'),before);
      });
      await subtest('table CSS type scale 200% smoke, not native text-only '+proof.id,async()=>{
        await navigate(m.targetPath);await evaluate(`document.documentElement.style.fontSize='200%'`);
        assert.equal(await evaluate(`document.documentElement.scrollWidth<=innerWidth`),true);
        assert.ok(await evaluate(`parseFloat(getComputedStyle(document.querySelector('.content-table td,.content-table th')).fontSize)>=32`));
        await evaluate(`document.documentElement.style.fontSize=''`);
      });
    }
    for(const proof of referenceProofs)await subtest('reference CSS type scale 200% smoke, not native text-only '+proof.id,async()=>{
      const m=registry.materials.find(m=>m.id===proof.id);await navigate(m.targetPath);await evaluate(`document.documentElement.style.fontSize='200%'`);
      assert.equal(await evaluate(`document.documentElement.scrollWidth<=innerWidth`),true);
      assert.ok(await evaluate(`parseFloat(getComputedStyle(document.querySelector('.page-body p')).fontSize)>=32`));
      await evaluate(`document.documentElement.style.fontSize=''`);
    });
    await send('Emulation.setScriptExecutionDisabled',{value:true});
    for(const width of [360,1440]){
      await send('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:false});
      for(const page of built.pages)await subtest(`no-JS ${page.id} ${width}px: native directory and identical body`,async()=>{
        await navigate(page.path);const url=await evaluate('location.href');
        if(page.id==='home'){const home=await evaluate(homeInspection);verifyHome(home);homeChecks.push({noJs:true,...home});}
        await evaluate(`document.querySelector('.section-directory summary').focus()`);await key('Enter','Enter',13);
        assert.equal(await evaluate(`document.querySelector('.section-directory details').open`),true);
        await evaluate(`document.querySelector('.section-directory__branch summary').focus()`);await key('Enter','Enter',13);
        assert.equal(await evaluate(`document.querySelector('.section-directory__branch').open`),true);
        const result=await evaluate(`({enhanced:document.querySelector('.site-navigation').hasAttribute('data-enhanced'),links:[...document.querySelectorAll('.site-navigation__link')].every(a=>a.getClientRects().length>0),scroll:document.documentElement.scrollWidth,text:document.querySelector('.page-body').textContent.replace(/\\s+/gu,' ').trim().length})`);
         assert.ok(!result.enhanced&&result.links&&result.scroll<=width);assert.equal(result.text,measurements.find(m=>m.id===page.id&&m.width===width).textCharacters);
         const proof=referenceProofs.find(p=>p.id===page.id);
         if(proof)referenceChecks.push({id:page.id,width,noJs:true,...verifyReferences(proof,await evaluate(`(${inspectReferences.toString()})(${JSON.stringify(proof)})`))});
        assert.equal(await evaluate('location.href'),url);
      });
    }
    await subtest('package resources present and source network not contacted',async()=>{assert.deepEqual(missing,[]);assert.deepEqual(foreign,[]);});
  }finally{
    if(cdp&&targetId)try{await cdp.send('Target.closeTarget',{targetId});}catch{}
    if(cdp&&contextId)try{await cdp.send('Target.disposeBrowserContext',{browserContextId:contextId});}catch{}
    cleanup=await host.closeOwned();for(const socket of sockets)socket.destroy();await new Promise(resolve=>server.close(resolve));
    const summary={pages:built.pages,buildPath:relative(PROJECT_ROOT,built.buildRoot).replaceAll('\\','/'),passedSubtests:passed,measurements,referenceChecks,homeChecks,missing,foreign,sourceRequests:0,cleanup,
      product:host.info().product,childExited:host.info().childExited,deniedProxyRequests:host.info().deniedProxyRequests,nativeTextOnlyZoomVerified:false};
    writeFileSync(join(run,'summary.json'),JSON.stringify(summary,null,2)+'\n',{flag:'wx'});
    console.log(JSON.stringify({summaryPath:relative(PROJECT_ROOT,join(run,'summary.json')).replaceAll('\\','/'),pages:built.pages.length,passedSubtests:passed,
      minimumContrast:Math.min(...measurements.map(m=>m.minimumContrast)),sourceRequests:0,cleanup,product:summary.product,childExited:summary.childExited,deniedProxyRequests:summary.deniedProxyRequests}));
  }
  assert.ok(cleanup.state==='closed'&&host.info().childExited,'own browser cleanup');
});
