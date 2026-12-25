import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { createArticleHost } from '../../tools/migration/article-host.mjs';
import { PROJECT_ROOT } from '../../tools/site/prepare.mjs';

test('article host browser smoke: about:blank only, no document permit/upstream tunnel, own cleanup', {timeout:30000}, async()=>{
 const host=createArticleHost({projectRoot:PROJECT_ROOT,executablePath:process.env.MIGRATION_BROWSER_PATH??'C:/Program Files/Yandex/YandexBrowser/Application/browser.exe',tempParent:process.env.MIGRATION_BROWSER_TEMP??join(process.env.LOCALAPPDATA??'','Temp','opencode')});
 try{
  const cdp=await host.start();assert.ok(cdp);assert.equal(host.info().documentPermits,0);assert.equal(host.info().tunnelsOpened,0);
  assert.deepEqual(await host.closeOwned(),{state:'closed',ownedRemaining:0});
  assert.equal(host.info().childExited,true);assert.equal(host.info().forcedTermination,false);
  console.log(JSON.stringify({product:host.info().product,documentPermits:host.info().documentPermits,tunnelsOpened:host.info().tunnelsOpened,deniedRequests:host.info().deniedRequests,childExited:host.info().childExited}));
 }finally{await host.closeOwned();}
});
