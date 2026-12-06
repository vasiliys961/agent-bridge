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
import {installCodex,writeCodexProfile,nativeLaunch,installGraphicalMCP,codexBinary} from './connect.ts';
import {lockServer} from './server-lock.ts';
import {execFileSync} from 'node:child_process';
import {serviceStatus,stopService} from './control.ts';
import {addProject} from './projects.ts';
import {installDesktop,shellQuote} from './desktop.ts';
import {publishNumericReceipt} from './github-cli.ts';
import {probeGraphicalHost} from './codex-host.ts';

const help=`Agent Bridge — native-chat tools and optional local control room

  npm run bridge -- demo                         Two synthetic projects; temporary UI
  npm run bridge -- start                        Start control room until Ctrl+C (foreground)
  npm run bridge -- stop                         Stop this control room through authenticated localhost
  npm run bridge -- restart                      Restart only this control room
  npm run bridge -- install-desktop              Install the Mac menu; autostart stays OFF
  npm run bridge -- service-status               Server, projects and emergency-stop status
  npm run bridge -- project-add --project-root <directory> Register without modifying project files
  npm run bridge -- project-new --project-root <new-directory> Create an empty isolated project
  npm run bridge -- native-command --project <id> Print launch command for native Codex with MCP
  npm run bridge -- connect-gui --project <id>    Shared Desktop / Codex IDE MCP; no active restart
  npm run bridge -- probe-gui                    Read-only existing host check; never starts daemon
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
 const {values:v,positionals}=parseArgs({allowPositionals:true,options:{'state-dir':{type:'string'},'token-file':{type:'string'},'project-root':{type:'string'},project:{type:'string'},task:{type:'string'},profile:{type:'string'},reason:{type:'string'},name:{type:'string'},port:{type:'string'},duration:{type:'string'},method:{type:'string'},input:{type:'string'},open:{type:'boolean'},'inbox-only':{type:'boolean'},rotate:{type:'boolean'},help:{type:'boolean'}}});
 const command=positionals[0]??'help';if(v.help||command==='help'){process.stdout.write(help);return;}
 invariant(['demo','serve','start','stop','restart','open','service-status','status','rpc','mcp','connect-codex','connect-gui','probe-gui','approve','install-desktop','project-add','project-new','project-menu','native-command','desktop-command','emergency-stop','resume','github-publish'].includes(command),'COMMAND','Неизвестная команда');
 const dir=resolve(v['state-dir']??(command==='demo'?mkdtempSync(join(tmpdir(),'agent-bridge-demo-')):join(homedir(),'.local/share/agent-bridge'))),b=new Bridge(dir);
 try{
  if(command==='mcp'){invariant(v['token-file']||process.env.AGENT_BRIDGE_TOKEN,'TOKEN','MCP требует отдельный ключ участника');const token=v['token-file']?readFileSync(v['token-file'],'utf8').trim():process.env.AGENT_BRIDGE_TOKEN;await serveMCP(b,b.authenticate(token),v.project);return;}
  const token=v['token-file']?readFileSync(v['token-file'],'utf8').trim():process.env.AGENT_BRIDGE_TOKEN??readFileSync(join(dir,'owner.token'),'utf8'),p=b.authenticate(token);
  if(command==='status'){process.stdout.write(JSON.stringify(b.status(p),null,2)+'\n');return;}
  if(command==='probe-gui'){invariant(p.owner,'OWNER_REQUIRED','Только владелец');process.stdout.write(JSON.stringify(await probeGraphicalHost(v['project-root']??process.cwd()))+'\n');return;}
  if(command==='project-add'||command==='project-new'){process.stdout.write(JSON.stringify(addProject(b,p,str(v['project-root'],'project-root',1000),v.name,command==='project-new'))+'\n');return;}
  if(command==='project-menu'){invariant(p.owner,'OWNER_REQUIRED','Только владелец');process.stdout.write(b.listProjects(p).map(x=>x.name.replace(/[\r\n\t]/g,' ')+' — '+x.id).join('\n')+'\n');return;}
  if(command==='install-desktop'){invariant(p.owner,'OWNER_REQUIRED','Только владелец');process.stdout.write(JSON.stringify(installDesktop(dir),null,2)+'\n');return;}
  if(command==='emergency-stop'||command==='resume'){process.stdout.write(JSON.stringify(command==='resume'?b.resume(p):b.stop(p))+'\n');return;}
  if(command==='desktop-command'){invariant(p.owner,'OWNER_REQUIRED','Только владелец');const root=b.project(p,str(v.project,'project',100)).root;process.stdout.write([codexBinary(),'app',root].map(shellQuote).join(' ')+'\n');return;}
  if(command==='connect-codex'||command==='native-command'||command==='connect-gui'){
   const root=(command==='native-command'||command==='connect-gui'&&v.project)?b.project(p,str(v.project,'project',100)).root:v['project-root']??process.cwd();
   if(v.profile&&v.profile!=='codex-medium')str(v.reason,'reason',2000);
   const connected=installCodex(b,p,root,v.project,{profile:v.profile,reason:v.reason,rotate:v.rotate,localConfig:command==='connect-codex'}),name=command==='native-command'?'agent-bridge-'+connected.projectId.slice(0,8)+'-'+connected.clientProfile.replace('codex-',''):'agent-bridge',profile=writeCodexProfile(connected,{name});
   if(command==='connect-gui'){process.stdout.write(JSON.stringify(installGraphicalMCP(connected),null,2)+'\n');return;}
   if(command==='native-command')process.stdout.write(nativeLaunch(connected,profile.name,root).map(shellQuote).join(' ')+'\n');
   else process.stdout.write(JSON.stringify({projectId:connected.projectId,config:connected.config,profile,stateDir:connected.stateDir,nativeProviderStarted:false},null,2)+'\n');return;
  }
  if(command==='approve'){const grant=b.approve(p,str(v.project,'project',100),str(v.task,'task',100));process.stdout.write(JSON.stringify({approved:true,taskId:grant.taskId,grantId:grant.id,expiresAt:grant.expiresAt})+'\n');return;}
  if(command==='github-publish'){process.stdout.write(JSON.stringify(publishNumericReceipt(b,p,str(v.project,'project',100),str(v.task,'task',100)))+'\n');return;}
  if(['stop','restart','open','service-status'].includes(command)){
   invariant(p.owner,'OWNER_REQUIRED','Управление сервером доступно владельцу');
   if(command==='service-status'){const state=await serviceStatus(dir,token),status=b.status(p);process.stdout.write(`Диспетчерская: ${state.running?'работает':'остановлена'}\nMCP: работает независимо от веб-сервера\nПроектов: ${status.projects.length}\nАварийная остановка: ${status.stopped?'включена':'выключена'}\nАвтоисполнение, Relay, платные API: выключены\nСтоимость родных чатов: не измерена\n`);return;}
   if(command==='open'){const state=await serviceStatus(dir,token);invariant(state.running,'SERVER_STOPPED','Диспетчерская остановлена');execFileSync('/usr/bin/open',[state.url+'/#key='+token]);return;}
   await stopService(dir,token);if(command==='stop'){process.stdout.write('Диспетчерская остановлена. MCP работает независимо от неё.\n');return;}
  }
  if(command==='rpc'){invariant(v.method,'METHOD','Укажите --method');const input=v.input?object(JSON.parse(readFileSync(v.input,'utf8'))):{};process.stdout.write(JSON.stringify(await rpc(b,p,v.method,input),null,2)+'\n');return;}
  invariant(p.owner,'OWNER_REQUIRED','Интерфейс запускается владельцем',403);if(command==='demo')seedDemo(b,p);
  const port=int(v.port===undefined?0:Number(v.port),'port',0,65535),duration=v.duration===undefined?undefined:int(Number(v.duration),'duration',1,86400);
  const unlock=lockServer(dir);let handle:Awaited<ReturnType<typeof startServer>>;
  try{handle=await startServer(b,{port,durationSeconds:duration});}catch(e){unlock();throw e;}
  // Local-only launch capability. Fragment is never sent in HTTP requests; the UI removes it immediately.
  process.stdout.write(`Agent Bridge: ${handle.url}/#key=${token}\nPrivate state: ${dir}\n${duration===undefined?'Foreground session: until explicit stop.':`Time limit: ${duration}s.`} Ctrl+C or bridge stop ends this server.\n`);
  writeFileSync(privateFile(join(dir,'server.json')),JSON.stringify({url:handle.url,instance:handle.instance,pid:process.pid,durationSeconds:duration??null,providerAPIEnabled:false}));
  if(v.open)execFileSync('/usr/bin/open',[handle.url+(v['inbox-only']?'/?view=execution':'/')+'#key='+token]);
  const stop=()=>void handle.close();process.once('SIGINT',stop);process.once('SIGTERM',stop);
  try{await once(handle.server,'close');await handle.close();}finally{process.off('SIGINT',stop);process.off('SIGTERM',stop);unlock();if(existsSync(join(dir,'server.json'))){const current=JSON.parse(readFileSync(join(dir,'server.json'),'utf8'));if(current.pid===process.pid)unlinkSync(join(dir,'server.json'));}}
 }finally{b.close();}
}
main().catch(e=>{process.stderr.write((e instanceof BridgeError?`${e.code}: ${e.message}`:'Не удалось выполнить команду. Проверьте аргументы и доступ к каталогу.')+'\n');process.exitCode=1;});
