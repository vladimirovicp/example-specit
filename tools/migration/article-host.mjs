import assert from 'node:assert/strict';
import { connect } from 'node:net';
import { spawn } from 'node:child_process';
import { lstatSync,mkdtempSync } from 'node:fs';
import { isAbsolute,join } from 'node:path';
import { ensureDirectory,assertRuntime,PROJECT_ROOT } from '../site/prepare.mjs';
import { readBoundedFile } from './files.mjs';
import { createPipeCdp } from './cdp.mjs';
import { createArticleProxy } from './article-proxy.mjs';
import { ARTICLE_URL,ARTICLE_APPROVAL_REF } from './article-once.mjs';

// Отдельный host конкретного исключения; обычный offline-host и общий collect CLI не расширяются.
export function createArticleHost(options) {
  assert.ok(options&&Object.keys(options).every(key=>['executablePath','tempParent','projectRoot'].includes(key)),'article host: unknown options');
  const {executablePath,tempParent,projectRoot=PROJECT_ROOT}=options;
  assert.ok(typeof executablePath==='string'&&isAbsolute(executablePath)&&typeof tempParent==='string'&&isAbsolute(tempParent),'article host: explicit absolute executable/temp required');
  let started=false,closing=false,ready=false,forcedTermination=false,childExited=false,profilePath=null,product=null;
  let cdp,child,childDone,proxy,closePromise;
  function assertUrlAllowed(url){assert.equal(url,ARTICLE_URL,'article host: exact approved URL only');}
  async function waitForExit(ms){
    if(!child||childExited)return true;let timer;
    try{return await Promise.race([childDone,new Promise(resolve=>{timer=setTimeout(()=>resolve(false),ms);})]);}finally{clearTimeout(timer);}
  }
  function closeOwned(){
    if(closePromise)return closePromise;closing=true;ready=false;
    closePromise=(async()=>{
      let failed=false;proxy?.stopForwarding();
      if(child&&!childExited){
        try{await cdp?.send('Browser.close');}catch{/* inspect owned process exit, not protocol reply */}
        if(!await waitForExit(5000)){
          forcedTermination=true;try{child.kill();}catch{failed=true;}
          if(!await waitForExit(2000))failed=true;
        }
      }
      cdp?.dispose();
      try{if(proxy){const result=await proxy.close();if(result.ownedRemaining!==0)failed=true;}}catch{failed=true;}
      return !failed&&!forcedTermination?{state:'closed',ownedRemaining:0}:{state:'unverified',ownedRemaining:child&&!childExited?1:null};
    })();return closePromise;
  }
  return {
    assertUrlAllowed,
    beforeDocumentRequest({url,method}){
      assertUrlAllowed(url);assert.ok(ready&&!closing&&method==='GET','article host: ready single GET required');proxy.permitDocument({url,method});
    },
    async start(){
      assertRuntime();assert.ok(!started&&!closing,'article host: single-use host');started=true;
      try{
        readBoundedFile(projectRoot,ARTICLE_APPROVAL_REF,8*1024*1024);
        const info=lstatSync(executablePath);assert.ok(info.isFile()&&!info.isSymbolicLink(),'article host: installed browser required');
        // Единственный production connector фиксирован в коде; тесты proxy используют отдельный loopback connector.
        proxy=createArticleProxy({connectUpstream:()=>connect({host:'www.microbe.ru',port:443})});
        await proxy.listen();if(closing)throw Error('article host: closing');
        profilePath=mkdtempSync(join(ensureDirectory(tempParent,'migration-browser-article-once'),'profile-'));
        const env=Object.fromEntries(Object.entries(process.env).filter(([name])=>/^(?:SystemRoot|WINDIR|TEMP|TMP|LOCALAPPDATA|APPDATA|PROGRAMFILES(?:\(X86\))?|USERPROFILE|PATH)$/i.test(name)));
        child=spawn(executablePath,['--headless=new','--remote-debugging-pipe',`--user-data-dir=${profilePath}`,
          '--no-first-run','--no-default-browser-check','--disable-background-networking','--disable-component-update','--disable-sync',
          '--disable-extensions','--disable-default-apps','--disable-quic','--disable-crash-reporter',
          `--proxy-server=http://127.0.0.1:${proxy.address().port}`,'--proxy-bypass-list=127.0.0.1',
          '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1','about:blank'],
        {windowsHide:true,shell:false,env,stdio:['ignore','ignore','ignore','pipe','pipe']});
        childDone=new Promise(resolve=>{child.once('close',()=>{childExited=true;resolve(true);});child.once('error',()=>cdp?.dispose());});
        cdp=createPipeCdp({input:child.stdio[3],output:child.stdio[4]});child.once('exit',()=>cdp.dispose());
        const version=await cdp.send('Browser.getVersion');product=typeof version.product==='string'?version.product:null;
        if(closing)throw Error('article host: closing');ready=true;return cdp;
      }catch{await closeOwned();throw Error('article host: startup-failed');}
    },
    closeOwned,
    info:()=>({...(proxy?.info()??{documentPermits:0,tunnelsOpened:0,deniedRequests:0,socketErrors:0,upstreamErrors:0}),profilePath,product,childExited,forcedTermination}),
  };
}
