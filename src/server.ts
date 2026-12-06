import {createServer} from 'node:http';
import type {IncomingMessage,ServerResponse} from 'node:http';
import {readFileSync} from 'node:fs';
import {Bridge} from './core.ts';
import {BridgeError,invariant,object,str} from './domain.ts';
import type {CodexPeer} from './codex-protocol.ts';
import {rpc} from './rpc.ts';
import {secret,sign} from './security.ts';
import {join} from 'node:path';
const assets:Record<string,[string,string]>={'/':['../web/index.html','text/html; charset=utf-8'],'/app.js':['../web/app.js','text/javascript; charset=utf-8'],'/style.css':['../web/style.css','text/css; charset=utf-8']};
function json(res:ServerResponse,status:number,value:unknown){res.writeHead(status,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify(value));}
async function body(req:IncomingMessage):Promise<unknown>{const parts:Buffer[]=[];let size=0;for await(const part of req){const buf=Buffer.from(part);size+=buf.length;invariant(size<=128*1024,'BODY_LIMIT','Запрос слишком большой',413);parts.push(buf);}try{return JSON.parse(Buffer.concat(parts).toString('utf8'));}catch{throw new BridgeError('JSON','Некорректный JSON');}}
export async function startServer(bridge:Bridge,options:{port?:number;durationSeconds?:number;connectCodex?:(home:string,root:string)=>Promise<CodexPeer>}={}){
 const controller=new AbortController(),pending=new Set<Promise<void>>();
 const instance=secret();
 const server=createServer((req,res)=>{
  const work=(async()=>{
   res.setHeader('Cache-Control','no-store');res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Referrer-Policy','no-referrer');res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
   const address=server.address();invariant(address&&typeof address!=='string','SERVER','Сервер ещё не готов');
   const host=`127.0.0.1:${address.port}`,origin=`http://${host}`;
   invariant(req.headers.host===host,'HOST','Недопустимый Host',403);
   if(req.headers.origin)invariant(req.headers.origin===origin,'ORIGIN','Запрос с другого сайта запрещён',403);
   if(req.method==='GET'&&req.url?.startsWith('/api/identity?')){const challenge=new URL(req.url,origin).searchParams.get('challenge');invariant(challenge&&/^[a-f0-9]{64}$/.test(challenge),'CHALLENGE','Неверный challenge');json(res,200,{instance,proof:sign(readFileSync(join(bridge.dir,'owner.token'),'utf8'),{instance,challenge})});return;}
   const assetPath=new URL(req.url??'/',origin).pathname;
   if(req.method==='GET'&&Object.hasOwn(assets,assetPath)){const [path,type]=assets[assetPath];res.writeHead(200,{'Content-Type':type});res.end(readFileSync(new URL(path,import.meta.url)));return;}
   invariant(req.method==='POST'&&req.url==='/api/rpc','NOT_FOUND','Маршрут не найден',404);
   const p=bridge.authenticate(req.headers.authorization?.replace(/^Bearer /,''));
   invariant(req.headers['content-type']?.split(';')[0]==='application/json','CONTENT_TYPE','Ожидается application/json',415);
   const request=object(await body(req)),method=str(request.method,'method',100);
   if(method==='server.stop'){invariant(p.owner,'OWNER_REQUIRED','Остановка сервера доступна владельцу',403);json(res,200,{ok:true,result:{stopping:true}});setImmediate(()=>void close());return;}
   const result=await rpc(bridge,p,method,request.params??{},controller.signal,options.connectCodex);json(res,200,{ok:true,result:result??null});
  })().catch(e=>{if(!res.headersSent){const known=e instanceof BridgeError;json(res,known?e.status:500,{ok:false,error:{code:known?e.code:'INTERNAL',message:known?e.message:'Внутренняя ошибка. Проверьте состояние задачи.'}});}else res.end();});
  pending.add(work);void work.finally(()=>pending.delete(work));
 });
 server.requestTimeout=15000;server.headersTimeout=10000;
 await new Promise<void>((resolve,reject)=>{server.once('error',reject);server.listen(options.port??0,'127.0.0.1',()=>{server.off('error',reject);resolve();});});
 const address=server.address();invariant(address&&typeof address!=='string','SERVER','Нет адреса сервера');
 let closing:Promise<void>|undefined;let timer:NodeJS.Timeout|undefined;
 const close=()=>closing??=(async()=>{clearTimeout(timer);controller.abort();server.closeIdleConnections();const drained=new Promise<void>(r=>server.close(()=>r()));const force=setTimeout(()=>server.closeAllConnections(),200);await drained;clearTimeout(force);await Promise.allSettled([...pending]);})();
 if(options.durationSeconds!==undefined)timer=setTimeout(()=>void close(),options.durationSeconds*1000);
 return {server,url:`http://127.0.0.1:${address.port}`,instance,close};
}
