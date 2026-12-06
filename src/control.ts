import {existsSync,readFileSync} from 'node:fs';
import {join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {invariant} from './domain.ts';
import {equal,secret,sign} from './security.ts';

export async function serviceStatus(dir:string,token:string){
 const file=join(dir,'server.json');if(!existsSync(file))return {running:false,reason:'not-started'} as const;
 const info=JSON.parse(readFileSync(file,'utf8')),url=new URL(info.url);
 invariant(url.protocol==='http:'&&url.hostname==='127.0.0.1'&&url.pathname==='/'&&!url.username&&!url.password&&!url.search&&!url.hash,'SERVER','Неверные координаты сервера');
 if(typeof info.instance!=='string')return {running:false,reason:'legacy-descriptor'} as const;
 const challenge=secret();
 try{
  const response=await fetch(new URL('api/identity?challenge='+challenge,url),{signal:AbortSignal.timeout(1500),redirect:'error'}),data=await response.json();
  invariant(response.ok&&data.instance===info.instance&&typeof data.proof==='string'&&equal(data.proof,sign(token,{instance:info.instance,challenge})),'SERVER_IDENTITY','Ответил другой процесс. Ключ ему не передан.');
  return {running:true,url:url.origin,pid:info.pid} as const;
 }catch(e){if(e instanceof Error&&'code'in e&&e.code==='SERVER_IDENTITY')throw e;return {running:false,reason:'unreachable'} as const;}
}
export async function stopService(dir:string,token:string){
 const state=await serviceStatus(dir,token);if(!state.running)return state;
 const response=await fetch(state.url+'/api/rpc',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},body:JSON.stringify({method:'server.stop'}),signal:AbortSignal.timeout(5000),redirect:'error'}),result=await response.json();
 invariant(response.ok&&result.ok,'SERVER','Не удалось подтвердить остановку');
 for(let i=0;i<40;i++){if(!existsSync(join(dir,'server.lock')))return {running:false,reason:'stopped'};await delay(50);}
 invariant(false,'SERVER_STOPPING','Сервер ещё останавливается. Повторный экземпляр не запущен.');
}
