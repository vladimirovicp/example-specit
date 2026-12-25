import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer, connect } from 'node:net';
import { request } from 'node:http';
import { createArticleProxy } from '../../tools/migration/article-proxy.mjs';
import { ARTICLE_URL, ARTICLE_AUTHORITY } from '../../tools/migration/article-once.mjs';

async function fixture({broken=false}={}){
 const peers=new Set();const server=createServer(socket=>{peers.add(socket);socket.on('error',()=>socket.destroy());socket.on('close',()=>peers.delete(socket));socket.once('data',data=>socket.end(Buffer.concat([Buffer.from('echo:'),data])));});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));let connections=0;
 const proxy=createArticleProxy({connectUpstream(){connections++;if(broken)throw Error('synthetic private upstream diagnostic');return connect({host:'127.0.0.1',port:server.address().port});}});
 await proxy.listen();
 const http=(method,path,headers={})=>new Promise((resolve,reject)=>{
  const req=request({host:'127.0.0.1',port:proxy.address().port,method,path,headers});req.on('error',reject);
  if(method==='CONNECT')req.on('connect',(response,socket)=>{socket.on('error',()=>{});socket.destroy();resolve(response.statusCode);});
  else req.on('response',response=>{response.resume();response.on('end',()=>resolve(response.statusCode));});req.end();
 });
 const raw=payload=>new Promise((resolve,reject)=>{
  const socket=connect({host:'127.0.0.1',port:proxy.address().port});const chunks=[];
  socket.on('error',reject);socket.on('data',data=>chunks.push(data));socket.on('close',()=>resolve(Buffer.concat(chunks).toString('ascii')));
  socket.on('connect',()=>socket.write(payload));
 });
 const close=async()=>{await proxy.close();for(const peer of peers)peer.destroy();await new Promise(resolve=>server.close(resolve));};
 return{proxy,http,raw,close,server,get connections(){return connections;}};
}

test('article proxy: fixed authority, default deny, one tunnel; head/payload passthrough uses only own fixture',async()=>{
 const f=await fixture();
 try{
  assert.equal(f.proxy.address().address,'127.0.0.1');
  assert.equal(await f.http('GET','http://www.microbe.ru/news/261111_1/'),403);
  assert.equal(await f.http('CONNECT',ARTICLE_AUTHORITY),403);assert.equal(f.connections,0);
  f.proxy.permitDocument({url:ARTICLE_URL,method:'GET'});
  assert.equal(await f.http('CONNECT','other.invalid:443'),403);
  assert.equal(await f.http('CONNECT',ARTICLE_AUTHORITY,{'Proxy-Authorization':'synthetic-do-not-forward'}),403);assert.equal(f.connections,0);
  const received=await f.raw(`CONNECT ${ARTICLE_AUTHORITY} HTTP/1.1\r\nHost: ${ARTICLE_AUTHORITY}\r\n\r\nfixture-head`);
  assert.match(received,/200 Connection Established/);assert.match(received,/echo:fixture-head/);assert.equal(f.connections,1);
  assert.equal(await f.http('CONNECT',ARTICLE_AUTHORITY),403);assert.equal(f.connections,1);
  assert.equal(f.proxy.info().tunnelsOpened,1);assert.equal(f.proxy.info().documentPermits,1);
  assert.throws(()=>f.proxy.permitDocument({url:ARTICLE_URL,method:'GET'}),/proxy/);
  assert.ok(!JSON.stringify(f.proxy.info()).includes('synthetic-do-not-forward'));
 }finally{await f.close();}
});

test('article proxy: wrong URL/method cannot arm a tunnel; stop/close cannot be reopened',async()=>{
 const f=await fixture();try{
  for(const scope of [{url:ARTICLE_URL+'other/',method:'GET'},{url:ARTICLE_URL,method:'POST'},{url:'http://www.microbe.ru/news/261111_1/',method:'GET'}])assert.throws(()=>f.proxy.permitDocument(scope),/proxy/);
  assert.equal(f.proxy.info().documentPermits,0);f.proxy.stopForwarding();assert.throws(()=>f.proxy.permitDocument({url:ARTICLE_URL,method:'GET'}),/proxy/);
  assert.equal(await f.http('CONNECT',ARTICLE_AUTHORITY),403);assert.equal(f.connections,0);
  await Promise.all([f.proxy.close(),f.proxy.close()]);assert.equal(f.proxy.info().ownedSockets,0);assert.equal(f.server.listening,true);
 }finally{await f.close();}
});

test('article proxy: failed upstream consumes the only tunnel permission, no reconnect or leaked diagnostics',async()=>{
 const f=await fixture({broken:true});try{
  f.proxy.permitDocument({url:ARTICLE_URL,method:'GET'});
  const result=await f.raw(`CONNECT ${ARTICLE_AUTHORITY} HTTP/1.1\r\nHost: ${ARTICLE_AUTHORITY}\r\n\r\n`);
  assert.ok(!result.includes('private'));assert.equal(f.connections,1);assert.equal(f.proxy.info().upstreamErrors,1);
  assert.equal(await f.http('CONNECT',ARTICLE_AUTHORITY),403);assert.equal(f.connections,1);
 }finally{await f.close();}
});
