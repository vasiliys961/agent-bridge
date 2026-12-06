import {spawn} from 'node:child_process';
import {createInterface} from 'node:readline';
import {once} from 'node:events';
import {copyFileSync,existsSync,readFileSync,writeFileSync,unlinkSync,realpathSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {homedir} from 'node:os';
import {codexBinary} from './connect.ts';
import {BridgeError,invariant} from './domain.ts';
import {privateDir,privateFile} from './security.ts';

export interface CodexEvent {method:string;params:any}
export interface CodexPeer {
 request(method:string,params?:unknown):Promise<any>;
 cursor():number;
 events(after:number):CodexEvent[];
 wait(after:number,signal?:AbortSignal):Promise<void>;
 close():Promise<void>;
}
const methods=new Set(['account/read','account/rateLimits/read','config/read','thread/start','thread/read','thread/resume','turn/start','turn/interrupt']);
const disabled=['apps','browser_use','in_app_browser','shell_tool','unified_exec','view_image','image_generation','multi_agent','multi_agent_v2','hooks','code_mode','code_mode_host','skill_mcp_dependency_install'];
export const pilotConfig={model:'gpt-6.2-sol',model_provider:'openai',forced_login_method:'chatgpt',cli_auth_credentials_store:'file',model_reasoning_effort:'medium',web_search:'disabled',sandbox_mode:'read-only',features:{...Object.fromEntries(disabled.map(x=>[x,false])),skip_host_skill_discovery:true},mcp_servers:{}};
const marker='# Managed Agent Bridge isolated app-server pilot';
function toml(v:any):string{if(Array.isArray(v))return '['+v.map(toml).join(',')+']';if(v!==null&&typeof v==='object')return '{'+Object.entries(v).map(([k,x])=>JSON.stringify(k)+'='+toml(x)).join(',')+'}';return JSON.stringify(v);}

/** Own finite stdio process; no daemon, socket listener, UI driving, model or auth mutation on connect. */
export async function connectPilot(home:string,root:string,options:{executable?:string;authFile?:string;timeoutMs?:number}={}):Promise<CodexPeer>{
 home=privateDir(home);const config=join(home,'config.toml');
 if(existsSync(config))invariant(readFileSync(config,'utf8').startsWith(marker),'CODEX_CONFIG','Чужая конфигурация app-server не перезаписана');
 writeFileSync(privateFile(config),marker+'\n'+Object.entries(pilotConfig).map(([k,v])=>k+'='+toml(v)).join('\n')+'\n');
 const auth=join(home,'auth.json'),source=resolve(options.authFile??join(process.env.CODEX_HOME??join(homedir(),'.codex'),'auth.json'));
 invariant(existsSync(source)&&realpathSync(source)!==resolve(auth),'CODEX_LOGIN','Нужен существующий файловый вход ChatGPT; автоматический вход и API-ключи не подключаются');
 try{privateFile(auth);copyFileSync(source,auth);privateFile(auth);}catch(e){if(existsSync(auth))unlinkSync(auth);throw e;}
 const env:NodeJS.ProcessEnv={};for(const key of ['PATH','HOME','USER','LOGNAME','SHELL','TMPDIR','LANG','LC_ALL','HTTPS_PROXY','HTTP_PROXY','ALL_PROXY','NO_PROXY','SSL_CERT_FILE','SSL_CERT_DIR'])if(process.env[key])env[key]=process.env[key];env.CODEX_HOME=home;
 let executable:string;try{executable=options.executable??codexBinary();}catch(e){unlinkSync(auth);throw e;}
 const child=spawn(executable,['--no-daemon','-C',root,'app-server','--listen','stdio://'],{env,stdio:['pipe','pipe','pipe']});child.stderr.resume();
 const queue:CodexEvent[]=[],pending=new Map<number,{resolve:(v:any)=>void;reject:(e:Error)=>void;timer:NodeJS.Timeout}>(),watchers=new Set<()=>void>();let seq=0,closed=false,failed:Error|undefined;
 const wake=()=>{for(const fn of [...watchers])fn();};
 const fail=(error:Error)=>{failed=error;for(const p of pending.values()){clearTimeout(p.timer);p.reject(error);}pending.clear();wake();};
 const lines=createInterface({input:child.stdout});
 lines.on('line',line=>{
  if(Buffer.byteLength(line)>512*1024){fail(new BridgeError('CODEX_PROTOCOL','Слишком большое сообщение Codex'));child.kill('SIGTERM');return;}
  let message:any;try{message=JSON.parse(line);}catch{fail(new BridgeError('CODEX_PROTOCOL','Неверный JSON app-server'));child.kill('SIGTERM');return;}
  if(message.method){
   if(message.id!==undefined){child.stdin.write(JSON.stringify({id:message.id,error:{code:-32601,message:'Synthetic pilot does not grant tools, permissions, login or authentication changes'}})+'\n');queue.push({method:'bridge/blockedRequest',params:{method:message.method}});}
   else queue.push({method:message.method,params:message.params});
   if(queue.length>512){fail(new BridgeError('CODEX_PROTOCOL','Превышен предел событий'));child.kill('SIGTERM');}wake();return;
  }
  const p=pending.get(message.id);if(!p)return;clearTimeout(p.timer);pending.delete(message.id);
  if(message.error)p.reject(new BridgeError('CODEX_RPC','Codex отклонил запрос: '+String(message.error.code),502));else p.resolve(message.result);
 });
 child.on('error',()=>fail(new BridgeError('CODEX_HOST','Не удалось открыть установленный Codex',502)));
 child.on('exit',()=>{closed=true;fail(new BridgeError('CODEX_CLOSED','Соединение app-server закрыто; повтор не выполнен',502));});
 child.stdin.on('error',()=>fail(new BridgeError('CODEX_CLOSED','Соединение app-server недоступно',502)));
 const request=(method:string,params:unknown={})=>{
  invariant(method==='initialize'||methods.has(method),'CODEX_METHOD','Метод не входит в ограниченный протокол пилота');
  return new Promise<any>((resolve,reject)=>{if(closed||failed){reject(failed??new BridgeError('CODEX_CLOSED','app-server закрыт'));return;}
   const id=++seq,timer=setTimeout(()=>{pending.delete(id);reject(new BridgeError('CODEX_TIMEOUT','Нет подтверждения app-server; слепого повтора нет',504));},options.timeoutMs??15000);pending.set(id,{resolve,reject,timer});
   child.stdin.write(JSON.stringify({id,method,params})+'\n');
  });
 };
 const close=async()=>{child.stdin.end();if(child.pid&&!closed){const timer=setTimeout(()=>child.kill('SIGTERM'),500),force=setTimeout(()=>child.kill('SIGKILL'),2000);try{await once(child,'exit');}finally{clearTimeout(timer);clearTimeout(force);}}lines.close();if(existsSync(auth))unlinkSync(auth);};
 const peer:CodexPeer={request,cursor:()=>queue.length,events:after=>queue.slice(after),wait:(after,signal)=>new Promise((resolve,reject)=>{if(failed){reject(failed);return;}if(queue.length>after){resolve();return;}let timer:NodeJS.Timeout;const done=()=>{clearTimeout(timer);watchers.delete(done);signal?.removeEventListener('abort',abort);failed?reject(failed):resolve();},abort=()=>{done();};watchers.add(done);timer=setTimeout(done,250);signal?.addEventListener('abort',abort,{once:true});if(signal?.aborted)done();}),close};
 try{await request('initialize',{clientInfo:{name:'agent-bridge-approved-pilot',title:'Agent Bridge owner-approved synthetic pilot',version:'0.5.0'}});child.stdin.write(JSON.stringify({method:'initialized',params:{}})+'\n');return peer;}catch(e){await close();throw e;}
}
