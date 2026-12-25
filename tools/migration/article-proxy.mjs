import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { ARTICLE_URL, ARTICLE_AUTHORITY } from './article-once.mjs';

// Прокси одного разрешённого туннеля. Соединитель обязателен: tests подставляют только свой loopback.
// TLS остаётся между браузером и сайтом; содержимое туннеля не расшифровывается/не журналируется.
export function createArticleProxy(options) {
  assert.ok(options&&Object.keys(options).every(key=>key==='connectUpstream')&&typeof options.connectUpstream==='function','article proxy: explicit connector required');
  const {connectUpstream}=options;
  let started=false,stopped=false,consumed=false,permitted=false,listenPromise,closePromise;
  const owned=new Set(),upstreams=new Set();
  const stats={documentPermits:0,tunnelsOpened:0,deniedRequests:0,socketErrors:0,upstreamErrors:0};
  const server=createServer((_request,response)=>{stats.deniedRequests++;response.writeHead(403,{Connection:'close'});response.end();});
  function deny(socket){stats.deniedRequests++;socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');}
  server.on('connection',socket=>{
    owned.add(socket);socket.on('error',()=>{stats.socketErrors++;socket.destroy();});socket.on('close',()=>owned.delete(socket));
    socket.setTimeout(15000,()=>socket.destroy());
  });
  server.on('clientError',(_error,socket)=>{stats.deniedRequests++;socket.destroy();});
  server.on('connect',(request,client,head)=>{
    if(stopped||!permitted||consumed||request.url!==ARTICLE_AUTHORITY||request.headers['proxy-authorization']||request.headers.authorization){deny(client);return;}
    consumed=true;permitted=false;client.pause();
    let upstream;
    try {upstream=connectUpstream();assert.ok(upstream&&typeof upstream.pipe==='function'&&typeof upstream.destroy==='function','article proxy: socket connector');}
    catch {stats.upstreamErrors++;client.destroy();return;}
    owned.add(upstream);upstreams.add(upstream);
    const destroy=()=>{upstream.destroy();client.destroy();};
    upstream.on('error',()=>{stats.upstreamErrors++;destroy();});
    upstream.on('close',()=>{owned.delete(upstream);upstreams.delete(upstream);if(!client.writableEnded)client.destroy();});
    client.once('close',()=>upstream.destroy());
    upstream.setTimeout(15000,destroy);
    upstream.once('connect',()=>{
      if(stopped||client.destroyed||upstream.destroyed){destroy();return;}
      try {
        stats.tunnelsOpened++;client.write('HTTP/1.1 200 Connection Established\r\n\r\n');
        if(head.length)upstream.write(head);
        upstream.pipe(client);client.pipe(upstream);client.resume();
      } catch {stats.upstreamErrors++;destroy();}
    });
  });
  return {
    async listen(){
      assert.ok(!started&&!stopped,'article proxy: single listen');started=true;
      listenPromise=new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',()=>{server.removeListener('error',reject);resolve();});});
      await listenPromise;
    },
    address:()=>server.address(),
    permitDocument({url,method}){
      assert.ok(server.listening&&!stopped&&!permitted&&!consumed&&stats.documentPermits===0&&url===ARTICLE_URL&&method==='GET','article proxy: one exact document permit required');
      permitted=true;stats.documentPermits++;
    },
    stopForwarding(){stopped=true;permitted=false;for(const socket of owned)socket.destroy();},
    close(){
      if(closePromise)return closePromise;
      stopped=true;permitted=false;
      closePromise=(async()=>{
        if(listenPromise)try{await listenPromise;}catch{/* no listening socket */}
        const closed=[...owned].map(socket=>new Promise(resolve=>socket.once('close',resolve)));
        for(const socket of owned)socket.destroy();
        if(server.listening)await new Promise((resolve,reject)=>server.close(error=>error?reject(error):resolve()));
        await Promise.all(closed);return{state:'closed',ownedRemaining:owned.size};
      })();return closePromise;
    },
    info:()=>({...stats,ownedSockets:owned.size,upstreamSockets:upstreams.size,stopped}),
  };
}
