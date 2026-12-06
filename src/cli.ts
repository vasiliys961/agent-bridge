import {parseArgs} from 'node:util';
import {readFileSync,mkdtempSync,writeFileSync,existsSync,unlinkSync} from 'node:fs';
import {homedir,tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {once} from 'node:events';
import {Bridge} from './core.ts';
import {BridgeError,invariant,int,object,str} from './domain.ts';
import {seedDemo} from './demo.ts';
import {startServer} from './server.ts';
import {rpc} from './rpc.ts';
import {serveMCP} from './mcp.ts';
import {privateFile} from './security.ts';
import {installCodex,writeCodexProfile} from './connect.ts';
import {lockServer} from './server-lock.ts';

const help=`Agent Bridge — native-chat tools and optional local control room

  npm run bridge -- demo                         Two synthetic projects; temporary UI
  npm run bridge -- start                        Start control room until Ctrl+C (foreground)
  npm run bridge -- stop                         Stop this control room through authenticated localhost
  npm run bridge -- connect-codex --project-root <directory> Install project-scoped MCP
  npm run bridge -- approve --project <id> --task <id> Approve exact task without the web UI
  npm run bridge -- serve --state-dir <directory> Existing private state; no default time limit
  npm run bridge -- status --state-dir <directory>
  npm run bridge -- rpc --state-dir <directory> --method <method> --input <json-file>
  npm run bridge -- mcp --state-dir <directory> --token-file <actor-token-file>

Options: --port <number> (default: random), --duration <seconds> (optional; no default deadline)
The server is foreground-only and stops on Ctrl+C or the stop command. MCP works
without this web server. No daemon, schedule, cloud Relay or provider API is started.
Use the one-time local launch link in your terminal; do not share its access key.
`;
export async function main(){
 const {values:v,positionals}=parseArgs({allowPositionals:true,options:{'state-dir':{type:'string'},'token-file':{type:'string'},'project-root':{type:'string'},project:{type:'string'},task:{type:'string'},port:{type:'string'},duration:{type:'string'},method:{type:'string'},input:{type:'string'},help:{type:'boolean'}}});
 const command=positionals[0]??'help';if(v.help||command==='help'){process.stdout.write(help);return;}
 invariant(['demo','serve','start','stop','status','rpc','mcp','connect-codex','approve'].includes(command),'COMMAND','Неизвестная команда');
 const dir=resolve(v['state-dir']??(command==='demo'?mkdtempSync(join(tmpdir(),'agent-bridge-demo-')):join(homedir(),'.local/share/agent-bridge'))),b=new Bridge(dir);
 try{
  if(command==='mcp'){invariant(v['token-file']||process.env.AGENT_BRIDGE_TOKEN,'TOKEN','MCP требует отдельный ключ участника');const token=v['token-file']?readFileSync(v['token-file'],'utf8').trim():process.env.AGENT_BRIDGE_TOKEN;await serveMCP(b,b.authenticate(token),v.project);return;}
  const token=v['token-file']?readFileSync(v['token-file'],'utf8').trim():process.env.AGENT_BRIDGE_TOKEN??readFileSync(join(dir,'owner.token'),'utf8'),p=b.authenticate(token);
  if(command==='status'){process.stdout.write(JSON.stringify(b.status(p),null,2)+'\n');return;}
  if(command==='connect-codex'){const connected=installCodex(b,p,v['project-root']??process.cwd(),v.project),profile=writeCodexProfile(connected);process.stdout.write(JSON.stringify({projectId:connected.projectId,config:connected.config,profile,stateDir:connected.stateDir,nativeProviderStarted:false},null,2)+'\n');return;}
  if(command==='approve'){const grant=b.approve(p,str(v.project,'project',100),str(v.task,'task',100));process.stdout.write(JSON.stringify({approved:true,taskId:grant.taskId,grantId:grant.id,expiresAt:grant.expiresAt})+'\n');return;}
  if(command==='stop'){if(!existsSync(join(dir,'server.json'))){process.stdout.write('Локальная диспетчерская не запущена. MCP работает независимо от неё.\n');return;}const info=JSON.parse(readFileSync(join(dir,'server.json'),'utf8'));const url=new URL(info.url);invariant(url.protocol==='http:'&&url.hostname==='127.0.0.1'&&url.pathname==='/','SERVER','Неверные локальные координаты сервера');const response=await fetch(url+'api/rpc',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},body:JSON.stringify({method:'server.stop'}),signal:AbortSignal.timeout(5000)});const result=await response.json();invariant(response.ok&&result.ok,'SERVER','Не удалось подтвердить остановку');process.stdout.write('Остановка локального сервера подтверждена. MCP-сессии и данные сохранены.\n');return;}
  if(command==='rpc'){invariant(v.method,'METHOD','Укажите --method');const input=v.input?object(JSON.parse(readFileSync(v.input,'utf8'))):{};process.stdout.write(JSON.stringify(await rpc(b,p,v.method,input),null,2)+'\n');return;}
  invariant(p.owner,'OWNER_REQUIRED','Интерфейс запускается владельцем',403);if(command==='demo')seedDemo(b,p);
  const port=int(v.port===undefined?0:Number(v.port),'port',0,65535),duration=v.duration===undefined?undefined:int(Number(v.duration),'duration',1,86400);
  const unlock=lockServer(dir);let handle:Awaited<ReturnType<typeof startServer>>;
  try{handle=await startServer(b,{port,durationSeconds:duration});}catch(e){unlock();throw e;}
  // Local-only launch capability. Fragment is never sent in HTTP requests; the UI removes it immediately.
  process.stdout.write(`Agent Bridge: ${handle.url}/#key=${token}\nPrivate state: ${dir}\n${duration===undefined?'Foreground session: until explicit stop.':`Time limit: ${duration}s.`} Ctrl+C or bridge stop ends this server.\n`);
  writeFileSync(privateFile(join(dir,'server.json')),JSON.stringify({url:handle.url,pid:process.pid,durationSeconds:duration??null,providerAPIEnabled:false}));
  const stop=()=>void handle.close();process.once('SIGINT',stop);process.once('SIGTERM',stop);
  try{await once(handle.server,'close');await handle.close();}finally{process.off('SIGINT',stop);process.off('SIGTERM',stop);unlock();if(existsSync(join(dir,'server.json'))){const current=JSON.parse(readFileSync(join(dir,'server.json'),'utf8'));if(current.pid===process.pid)unlinkSync(join(dir,'server.json'));}}
 }finally{b.close();}
}
main().catch(e=>{process.stderr.write((e instanceof BridgeError?`${e.code}: ${e.message}`:'Не удалось выполнить команду. Проверьте аргументы и доступ к каталогу.')+'\n');process.exitCode=1;});
