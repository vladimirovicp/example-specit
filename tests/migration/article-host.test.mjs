import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { join } from 'node:path';
import { createArticleHost } from '../../tools/migration/article-host.mjs';
import { ARTICLE_URL } from '../../tools/migration/article-once.mjs';
import { ensureDirectory, PROJECT_ROOT } from '../../tools/site/prepare.mjs';

const options=()=>({executablePath:process.execPath,tempParent:PROJECT_ROOT,projectRoot:PROJECT_ROOT});
test('article host: unknown flags/profile/endpoint/connector and alternate URL refused before launch',async()=>{
 for(const key of ['args','userDataDir','debuggingEndpoint','ignoreCertificateErrors','connectUpstream'])assert.throws(()=>createArticleHost({...options(),[key]:true}),/article host/);
 const host=createArticleHost(options());
 for(const url of ['https://www.microbe.ru/','https://www.microbe.ru/news/261111_2/','http://www.microbe.ru/news/261111_1/',ARTICLE_URL+'?x=1',ARTICLE_URL+'#part','https://name:password@www.microbe.ru/news/261111_1/'])assert.throws(()=>host.assertUrlAllowed(url),/article host/);
 assert.doesNotThrow(()=>host.assertUrlAllowed(ARTICLE_URL));assert.throws(()=>host.beforeDocumentRequest({url:ARTICLE_URL,method:'GET'}),/article host/);
 assert.equal(host.info().profilePath,null);assert.deepEqual(await host.closeOwned(),{state:'closed',ownedRemaining:0});
});

test('article host: absent local proof refuses before profile/proxy/browser creation',async()=>{
 const root=mkdtempSync(join(ensureDirectory(PROJECT_ROOT,'.generated/test-fixtures'),'article-host-'));
 const host=createArticleHost({...options(),projectRoot:root});
 await assert.rejects(()=>host.start(),/article host/);assert.equal(host.info().profilePath,null);assert.equal(host.info().documentPermits,0);
});
