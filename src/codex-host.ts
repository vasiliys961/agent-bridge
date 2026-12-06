import {spawn} from 'node:child_process';
import {createInterface} from 'node:readline';
import {once} from 'node:events';
import {codexBinary} from './connect.ts';
import {BridgeError,invariant} from './domain.ts';

/** Supported local app-server RPC, bounded and read-only. Never starts a daemon or turn. */
export async function openCodexHost(options:{proxy?:boolean;config?:string[];timeoutMs?:number;executable?:string}={}){
 const env={...process.env};for(const key of ['OPENAI_API_KEY','OPENROUTER_API_KEY','ANTHROPIC_API_KEY','GEMINI_API_KEY','GOOGLE_API_KEY'])delete env[key];
 const args=options.proxy?['app-server','proxy']:['--no-daemon',...(options.config??[]).flatMap(x=>['-c',x]),'app-server','--listen','stdio://'];
 const child=spawn(options.executable??codexBinary(),args,{env,stdio:['pipe','pipe','pipe']}),pending=new Map<number,{resolve:(v:any)=>void;reject:(e:Error)=>void;timer:NodeJS.Timeout}>();let seq=0;
 child.stderr.resume();const lines=createInterface({input:child.stdout});
 lines.on('line',line=>{let r:any;try{r=JSON.parse(line);}catch{return;}if(r.id!==undefined&&r.method){child.stdin.write(JSON.stringify({id:r.id,error:{code:-32601,message:'Read-only probe: no approvals, execution or authentication changes'}})+'\n');return;}const p=pending.get(r.id);if(p){clearTimeout(p.timer);pending.delete(r.id);if(r.error)p.reject(new BridgeError('CODEX_RPC','Codex отклонил запрос: '+String(r.error.code),502));else p.resolve(r.result);}});
 child.on('exit',()=>{for(const p of pending.values()){clearTimeout(p.timer);p.reject(new BridgeError('CODEX_HOST','Локальный app-server недоступен',502));}pending.clear();});
 child.on('error',()=>{for(const p of pending.values()){clearTimeout(p.timer);p.reject(new BridgeError('CODEX_HOST','Не удалось открыть установленный Codex',502));}pending.clear();});
 const read=(method:string,params:unknown={})=>{
  invariant(['initialize','config/read','mcpServerStatus/list','account/rateLimits/read','thread/read'].includes(method),'CODEX_READ_ONLY','Проверка не разрешает запускать или менять чаты');
  return new Promise<any>((resolve,reject)=>{const id=++seq,timer=setTimeout(()=>{pending.delete(id);reject(new BridgeError('CODEX_TIMEOUT','Нет ответа локального host; повтор и запуск daemon не выполнены',504));},options.timeoutMs??10000);pending.set(id,{resolve,reject,timer});child.stdin.write(JSON.stringify({id,method,params})+'\n');});
 };
 const close=async()=>{child.stdin.end();if(child.pid&&child.exitCode===null&&child.signalCode===null){const timer=setTimeout(()=>child.kill('SIGTERM'),1000),force=setTimeout(()=>child.kill('SIGKILL'),3000);try{await once(child,'exit');}finally{clearTimeout(timer);clearTimeout(force);}}lines.close();};
 try{const initialized=await read('initialize',{clientInfo:{name:'agent-bridge-readonly-probe',title:'Agent Bridge local connection check',version:'0.5.0'}});child.stdin.write(JSON.stringify({method:'initialized',params:{}})+'\n');return {read,close,initialized};}catch(e){await close();throw e;}
}

export async function probeGraphicalHost(cwd:string){
 const host=await openCodexHost({proxy:true});
 try{
  const config=await host.read('config/read',{cwd,includeLayers:false});const value=config.config??config;
  const inventory=await host.read('mcpServerStatus/list',{serverName:'agent_bridge',detail:'full'}).catch(()=>null);
  const server=inventory?.data?.find((x:any)=>x.name==='agent_bridge');
  return {existingHostConnected:true,bridgeConfigured:!!value.mcp_servers?.agent_bridge,bridgeToolsObserved:server?Object.keys(server.tools??{}):[],activeChatsRestarted:false,modelTurnStarted:false,daemonStarted:false};
 }finally{await host.close();}
}
