import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { validateCollection, runCollection } from './collect.mjs';
import { createCollectionStore } from './collection-store.mjs';
import { PROJECT_ROOT } from '../site/prepare.mjs';

export const ARTICLE_URL='https://www.microbe.ru/news/261111_1/';
export const ARTICLE_AUTHORITY='www.microbe.ru:443';
export const ARTICLE_ID='article-261111-20261226-once';
export const ARTICLE_APPROVAL_REF='docs/content-migration/article-once-20261226.md';
export const ARTICLE_EXCEPTION=Object.freeze({url:ARTICLE_URL,method:'GET',maxRequests:1,maxApplicationBodyBytes:1048576,
  bodyByteScope:'application-delivered-body-bytes',internalBrowserBufferLimitGuaranteed:false,approvalRef:ARTICLE_APPROVAL_REF,singleUse:true});

export function validateArticleOnce(input) {
  const scope=validateCollection(input);
  assert.deepEqual(input.exception,ARTICLE_EXCEPTION,'article once: exact accepted exception required');
  assert.ok(scope.batch.id===ARTICLE_ID&&scope.batch.approvalRef===ARTICLE_APPROVAL_REF&&scope.batch.maxRequests===1&&scope.batch.maxBodyBytes===1048576,
    'article once: fixed one-use ID/approval/request/byte scope required');
  assert.ok(scope.seeds.length===1&&scope.seeds[0].url===ARTICLE_URL&&input.addresses.length===1,'article once: single exact article required');
  return scope;
}

// Нет общего live-CLI. Только конкретное принятое исключение, свой store и одноразовая резервация.
export async function runArticleOnce(input,{projectRoot=PROJECT_ROOT,transport,networkEvidence=()=>null,time,signal}={}) {
  validateArticleOnce(input);
  assert.equal(typeof networkEvidence,'function','article once: evidence provider');
  const store=createCollectionStore({projectRoot});
  const boundary={bodyByteScope:ARTICLE_EXCEPTION.bodyByteScope,internalBrowserBufferLimitGuaranteed:false,exceptionApprovalRef:ARTICLE_APPROVAL_REF};
  const annotate=report=>({...report,...boundary,attempts:report.attempts.map(attempt=>({...attempt,...boundary}))});
  function safeNetworkEvidence() {
    const info=networkEvidence();if(info===null)return null;
    const result={};
    for(const key of ['documentPermits','tunnelsOpened','deniedRequests','socketErrors','upstreamErrors'])result[key]=Number.isSafeInteger(info[key])&&info[key]>=0?info[key]:null;
    for(const key of ['childExited','forcedTermination'])result[key]=typeof info[key]==='boolean'?info[key]:null;
    return result;
  }
  const sink={
    async begin(report){await store.begin(annotate(report));writeFileSync(join(projectRoot,`.migration/batches/${ARTICLE_ID}/accepted-boundary.json`),JSON.stringify(ARTICLE_EXCEPTION,null,2)+'\n',{flag:'wx'});},
    saveAttempt:(attempt,bytes)=>store.saveAttempt({...attempt,...boundary},bytes),
    finish:report=>store.finish({...annotate(report),networkEvidence:safeNetworkEvidence()}),
  };
  const report=await runCollection(input,{transport,sink,...(time?{time}:{}),...(signal?{signal}:{})});
  return {...annotate(report),networkEvidence:safeNetworkEvidence()};
}

if(import.meta.main){console.error('article once: нет автоматического сетевого CLI; требуется явный согласованный вход и проверенный отдельный host.');process.exitCode=1;}
