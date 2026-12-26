import test from 'node:test';
import assert from 'node:assert/strict';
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
  const run=mkdtempSync(join(ensureDirectory(PROJECT_ROOT,'.migration/reviews'),'navigation-ui-'));
  const prefix='/demo/navigation/',sockets=new Set(),missing=[],foreign=[],measurements=[];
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
    for(const node of document.querySelectorAll('h1,h2,h3,p,a,span,summary,button,time')){
      if(!node.textContent.trim()||!node.getClientRects().length)continue;const fg=rgb(getComputedStyle(node).color);let el=node,bg;
      while(el){const c=rgb(getComputedStyle(el).backgroundColor);if(c&&(c.length===3||c[3]===1)){bg=c;break;}if(c&&c[3]!==0){unknown++;break;}el=el.parentElement;}
      bg??=[255,255,255];if(!fg||fg.length>3&&fg[3]!==1){unknown++;continue;}const a=lum(fg),b=lum(bg);pairs.set(fg.slice(0,3).join(',')+'/'+bg.slice(0,3).join(','),(Math.max(a,b)+0.05)/(Math.min(a,b)+0.05));
    }
    const layout=document.querySelector('.registry-page-layout'),context=layout?.querySelector('.section-context'),body=layout?.querySelector('.page-body');
    const geometry=context&&body?{columns:getComputedStyle(layout).gridTemplateColumns.split(/\s+/).length,contextRight:context.getBoundingClientRect().right,bodyLeft:body.getBoundingClientRect().left,contextTop:context.getBoundingClientRect().top,bodyTop:body.getBoundingClientRect().top}:null;
    return{width:innerWidth,scrollWidth:document.documentElement.scrollWidth,h1:document.querySelectorAll('h1').length,main:document.querySelectorAll('main').length,geometry,
      directions:[...document.querySelectorAll('.section-directory__direction h2 a')].map(a=>new URL(a.href).pathname),pending:document.querySelectorAll('.section-directory__pending').length,
      pendingAnchors:document.querySelectorAll('.section-directory__pending a').length,fonts:document.fonts.check('16px "Golos Text"'),
      clipped:[...document.querySelectorAll('a,summary,h1,h2,h3')].filter(n=>n.getClientRects().length&&(getComputedStyle(n).textOverflow==='ellipsis'||getComputedStyle(n).overflow==='hidden')).length,
      textCharacters:document.querySelector('.page-body').textContent.replace(/\s+/gu,' ').trim().length,
      minimumContrast:Math.min(...pairs.values()),pairs:[...pairs],unknownContrast:unknown};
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
      for(const page of built.pages)await subtest(`${page.id} ${width}px: opened directory and branch, full labels, local fonts and contrast`,async()=>{
        await navigate(page.path);await evaluate(`(async()=>{await document.fonts.ready;for(const item of document.querySelectorAll('.section-directory details'))item.open=true;const branch=document.querySelector('.section-context details');if(branch)branch.open=true;return true;})()`);
        const value=await evaluate(`(${inspect.toString()})()`);measurements.push({id:page.id,...value});
        assert.ok(value.scrollWidth<=width&&value.h1===1&&value.main===1&&value.fonts&&value.clipped===0);
        assert.deepEqual(value.directions,expectedDirections);assert.equal(value.pendingAnchors,0);assert.ok(value.pending>0);
        assert.ok(value.minimumContrast>=4.5&&value.unknownContrast===0);assert.ok(value.textCharacters>0);
        if(width===1440&&page.id!=='home'&&value.geometry){assert.equal(value.geometry.columns,2,'no implicit grid columns inherited from pilot');assert.ok(value.geometry.bodyLeft>value.geometry.contextRight&&Math.abs(value.geometry.bodyTop-value.geometry.contextTop)<2,'desktop branch beside main body');}
        await evaluate(`for(const item of document.querySelectorAll('.section-directory__branch'))item.open=false;scrollTo(0,document.querySelector('.section-directory').getBoundingClientRect().top+scrollY-16)`);
        const screenshot=await send('Page.captureScreenshot',{format:'png',fromSurface:true,captureBeyondViewport:false});
        writeFileSync(join(run,`${page.id.replace(/[^\w-]/g,'_')}-${width}.png`),Buffer.from(screenshot.data,'base64'),{flag:'wx'});
        if(['text-education-sveden-document','text-institute-nid','text-institute-konkurs','archive-news-2','archive-updates-0','news-kyrgyzstan'].includes(page.id)){
          await evaluate(`document.querySelector('.section-directory details').open=false;const c=document.querySelector('.section-context details');if(c)c.open=false;scrollTo(0,document.querySelector('main').getBoundingClientRect().top+scrollY)`);
          const content=await send('Page.captureScreenshot',{format:'png',fromSurface:true,captureBeyondViewport:false});
          writeFileSync(join(run,`body-${page.id.replace(/[^\w-]/g,'_')}-${width}.png`),Buffer.from(content.data,'base64'),{flag:'wx'});
        }
      });
    }
    await send('Emulation.setDeviceMetricsOverride',{width:360,height:900,deviceScaleFactor:1,mobile:false});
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
    const transitions=[['education','text-education-sveden-document'],['text-institute-service','education'],['archive-news-2','archive-news-11'],['archive-updates-0','archive-updates-2']];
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
    await send('Emulation.setScriptExecutionDisabled',{value:true});
    for(const width of [360,1440]){
      await send('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:false});
      for(const page of built.pages)await subtest(`no-JS ${page.id} ${width}px: native directory and identical body`,async()=>{
        await navigate(page.path);const url=await evaluate('location.href');
        await evaluate(`document.querySelector('.section-directory summary').focus()`);await key('Enter','Enter',13);
        assert.equal(await evaluate(`document.querySelector('.section-directory details').open`),true);
        await evaluate(`document.querySelector('.section-directory__branch summary').focus()`);await key('Enter','Enter',13);
        assert.equal(await evaluate(`document.querySelector('.section-directory__branch').open`),true);
        const result=await evaluate(`({enhanced:document.querySelector('.site-navigation').hasAttribute('data-enhanced'),links:[...document.querySelectorAll('.site-navigation__link')].every(a=>a.getClientRects().length>0),scroll:document.documentElement.scrollWidth,text:document.querySelector('.page-body').textContent.replace(/\\s+/gu,' ').trim().length})`);
        assert.ok(!result.enhanced&&result.links&&result.scroll<=width);assert.equal(result.text,measurements.find(m=>m.id===page.id&&m.width===width).textCharacters);
        assert.equal(await evaluate('location.href'),url);
      });
    }
    await subtest('package resources present and source network not contacted',async()=>{assert.deepEqual(missing,[]);assert.deepEqual(foreign,[]);});
  }finally{
    if(cdp&&targetId)try{await cdp.send('Target.closeTarget',{targetId});}catch{}
    if(cdp&&contextId)try{await cdp.send('Target.disposeBrowserContext',{browserContextId:contextId});}catch{}
    cleanup=await host.closeOwned();for(const socket of sockets)socket.destroy();await new Promise(resolve=>server.close(resolve));
    const summary={pages:built.pages,buildPath:relative(PROJECT_ROOT,built.buildRoot).replaceAll('\\','/'),passedSubtests:passed,measurements,missing,foreign,sourceRequests:0,cleanup,
      product:host.info().product,childExited:host.info().childExited,deniedProxyRequests:host.info().deniedProxyRequests,nativeTextOnlyZoomVerified:false};
    writeFileSync(join(run,'summary.json'),JSON.stringify(summary,null,2)+'\n',{flag:'wx'});
    console.log(JSON.stringify({summaryPath:relative(PROJECT_ROOT,join(run,'summary.json')).replaceAll('\\','/'),pages:built.pages.length,passedSubtests:passed,
      minimumContrast:Math.min(...measurements.map(m=>m.minimumContrast)),sourceRequests:0,cleanup,product:summary.product,childExited:summary.childExited,deniedProxyRequests:summary.deniedProxyRequests}));
  }
  assert.ok(cleanup.state==='closed'&&host.info().childExited,'own browser cleanup');
});
