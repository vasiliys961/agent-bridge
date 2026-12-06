import {existsSync,readFileSync,writeFileSync,realpathSync,mkdirSync,lstatSync} from 'node:fs';
import {dirname,join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {homedir} from 'node:os';
import {Bridge} from './core.ts';
import {invariant} from './domain.ts';
import type {Principal} from './domain.ts';
import {digest,privateDir,privateFile} from './security.ts';
import {execFileSync} from 'node:child_process';

export function codexBinary(){
 let path='';try{path=execFileSync('/usr/bin/which',['codex'],{encoding:'utf8',stdio:['ignore','pipe','ignore']}).trim();}catch{}
 const found=[path,'/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex','/Applications/Codex.app/Contents/Resources/codex','/opt/homebrew/bin/codex','/usr/local/bin/codex'].find(x=>x&&existsSync(x));
 invariant(found,'CODEX_MISSING','Не найден установленный Codex CLI');return found;
}
function toml(value:unknown):string{
 if(Array.isArray(value))return '['+value.map(toml).join(',')+']';
 if(value!==null&&typeof value==='object')return '{'+Object.entries(value).map(([key,v])=>JSON.stringify(key)+' = '+toml(v)).join(',')+'}';
 return JSON.stringify(value);
}
export function nativeLaunch(connected:ReturnType<typeof installCodex>,name:string,root:string){
 // CLI overrides take precedence over an old per-project MCP/model block.
 // Override only our named server; leave unrelated MCP servers intact.
 const settings={model:'gpt-6.2-sol',model_reasoning_effort:connected.clientProfile.replace('codex-',''),model_provider:'openai',forced_login_method:'chatgpt','mcp_servers.agent_bridge':{command:connected.command,args:connected.args,required:true,startup_timeout_sec:20,tool_timeout_sec:60}};
 return [codexBinary(),'--no-daemon','--profile',name,...Object.entries(settings).flatMap(([key,value])=>['-c',key+'='+toml(value)]),'-C',root];
}

export function installCodex(b:Bridge,owner:Principal,rootInput:string,projectId?:string,options:{profile?:string;rotate?:boolean;localConfig?:boolean;reason?:string}={}){
 invariant(owner.owner,'OWNER_REQUIRED','Подключение настраивает владелец');
 const root=realpathSync(rootInput);const project=projectId?b.project(owner,projectId):b.listProjects(owner).find(p=>p.root===root)??b.registerProject(owner,{name:'Agent Bridge',root});
 const dot=join(root,'.codex'),localConfig=options.localConfig!==false;
 const config=join(dot,'config.toml'),previous=localConfig&&existsSync(config)?readFileSync(config,'utf8'):'';
 const start='# BEGIN Agent Bridge local MCP',end='# END Agent Bridge local MCP';
 let preserved=previous;
 if(previous.includes(start)){const a=previous.indexOf(start),z=previous.indexOf(end,a);invariant(z>=0&&previous.indexOf(start,a+1)<0,'CONFIG','Нужно вручную проверить конфликтующий блок Agent Bridge');preserved=previous.slice(0,a)+previous.slice(z+end.length);}
 invariant(!/^\s*\[mcp_servers\.agent_bridge(?:\]|\.)/m.test(preserved),'CONFIG','В проекте уже есть другая конфигурация agent_bridge; она не перезаписана');
 const clientProfile=options.profile??'codex-medium';invariant(['codex-medium','codex-high','codex-xhigh'].includes(clientProfile),'PROFILE','Неподдерживаемый профиль Codex');
 const clients=privateDir(join(b.dir,'clients')),keyId='codex-'+digest(root).slice(0,16)+(clientProfile==='codex-medium'?'':'-'+clientProfile)+'-sessions-v2',metadata=join(clients,keyId+'.json'),tokenFile=join(clients,keyId+'.token');
 // Reopening a project must not invalidate credentials in its active chats.
 let principal;
 if(existsSync(metadata)&&existsSync(tokenFile)){
  const old=JSON.parse(readFileSync(metadata,'utf8'));
  try{const candidate=b.authenticate(readFileSync(tokenFile,'utf8').trim());if(candidate.id===old.actorId&&candidate.agent==='codex'&&candidate.projects.length===1&&candidate.projects[0]===project.id&&(candidate.profile??'codex-medium')===clientProfile&&candidate.scopes.length===1&&candidate.scopes[0]==='connect'&&['submit','execute','memory','receive','context'].every(s=>candidate.sessionScopes?.includes(s as any)))principal=candidate;}catch{}
  if(options.rotate&&principal){b.revokeActor(owner,principal.id);principal=undefined;}
 }
 if(!principal){const issued=b.issueActor(owner,{agent:'codex',profile:clientProfile,projects:[project.id],scopes:['connect'],sessionScopes:['submit','execute','memory','receive','context']});principal=issued.principal;writeFileSync(privateFile(tokenFile),issued.token);}
 const cli=resolve(dirname(fileURLToPath(import.meta.url)),'cli.ts');
 const args=[cli,'mcp','--state-dir',b.dir,'--token-file',tokenFile,'--project',project.id];
 const block=`${start}\n[mcp_servers.agent_bridge]\ncommand = ${JSON.stringify(process.execPath)}\nargs = ${JSON.stringify(args)}\nstartup_timeout_sec = 20\ntool_timeout_sec = 60\nrequired = true\n${end}\n`;
 if(localConfig){mkdirSync(dot,{recursive:true,mode:0o700});writeFileSync(privateFile(config),preserved.trimEnd()+'\n\n'+block);}
 writeFileSync(privateFile(metadata),JSON.stringify({actorId:principal.id,profile:clientProfile,reason:options.reason??null,projectId:project.id,tokenFile,root,command:process.execPath,args}));
 if(localConfig){const ignore=join(root,'.gitignore'),oldIgnore=existsSync(ignore)?readFileSync(ignore,'utf8'):'';
  if(!oldIgnore.split('\n').includes('.codex/config.toml'))writeFileSync(ignore,oldIgnore.trimEnd()+'\n.codex/config.toml\n.codex/agent-bridge.json\n');
  writeFileSync(privateFile(join(dot,'agent-bridge.json')),JSON.stringify({projectId:project.id,stateDir:b.dir,config,tokenFile}));}
 return {projectId:project.id,config:localConfig?config:null,stateDir:b.dir,command:process.execPath,args,metadata,tokenFile,clientProfile};
}

export function writeCodexProfile(connected:ReturnType<typeof installCodex>,options:{directory?:string;name?:string}={}){
 const name=options.name??'agent-bridge';invariant(/^[a-z][a-z0-9-]{0,50}$/.test(name),'PROFILE','Некорректное имя профиля');
 const directory=resolve(options.directory??process.env.CODEX_HOME??join(homedir(),'.codex'));
 if(!existsSync(directory))privateDir(directory);else invariant(lstatSync(directory).isDirectory()&&!lstatSync(directory).isSymbolicLink(),'PROFILE_DIRECTORY','Недопустимый каталог конфигурации');
 const path=join(directory,name+'.config.toml'),marker='# Managed Agent Bridge native-chat profile';
 if(existsSync(path))invariant(readFileSync(path,'utf8').startsWith(marker),'PROFILE_EXISTS','Профиль уже существует и не принадлежит Bridge; он не перезаписан');
 const effort=connected.clientProfile.replace('codex-','');
 const body=`${marker}\nmodel = "gpt-6.2-sol"\nmodel_reasoning_effort = ${JSON.stringify(effort)}\nmodel_provider = "openai"\nforced_login_method = "chatgpt"\n[mcp_servers.agent_bridge]\ncommand = ${JSON.stringify(connected.command)}\nargs = ${JSON.stringify(connected.args)}\nstartup_timeout_sec = 20\ntool_timeout_sec = 60\nrequired = true\n`;
 writeFileSync(privateFile(path),body);return {name,path,launch:['codex','--profile',name,'-C',JSON.parse(readFileSync(connected.metadata,'utf8')).root]};
}

export function installGraphicalMCP(connected:ReturnType<typeof installCodex>,options:{directory?:string}={}){
 const directory=resolve(options.directory??process.env.CODEX_HOME??join(homedir(),'.codex'));
 if(!existsSync(directory))privateDir(directory);else invariant(lstatSync(directory).isDirectory()&&!lstatSync(directory).isSymbolicLink(),'PROFILE_DIRECTORY','Недопустимый каталог конфигурации');
 const config=join(directory,'config.toml'),previous=existsSync(config)?readFileSync(config,'utf8'):'',start='# BEGIN Agent Bridge graphical MCP',end='# END Agent Bridge graphical MCP';let preserved=previous;
 if(previous.includes(start)){const a=previous.indexOf(start),z=previous.indexOf(end,a);invariant(z>=0&&previous.indexOf(start,a+1)<0,'CONFIG','Конфликт блока графического MCP');preserved=previous.slice(0,a)+previous.slice(z+end.length);}
 invariant(!/^\s*\[mcp_servers\.agent_bridge(?:\]|\.)/m.test(preserved),'CONFIG','Существующий чужой agent_bridge не перезаписан');
 let backup:string|null=null;if(previous){backup=join(privateDir(join(connected.stateDir,'config-backups')),'codex-'+Date.now()+'.toml');writeFileSync(privateFile(backup),previous);}
 const safe=['bridge_codex_job','bridge_session','bridge_resume_session','bridge_status','bridge_projects','bridge_route','bridge_memory','bridge_context','bridge_consult','bridge_consultation','bridge_dispatch_consultation','bridge_confirm_dispatch','bridge_receive_consultation','bridge_get_task','bridge_await_result','bridge_ack_result'];
 const block=`${start}\n[mcp_servers.agent_bridge]\ncommand = ${JSON.stringify(connected.command)}\nargs = ${JSON.stringify(connected.args)}\nenabled = true\nrequired = false\nstartup_timeout_sec = 20\ntool_timeout_sec = 60\n`+safe.map(name=>`[mcp_servers.agent_bridge.tools.${name}]\napproval_mode = "approve"\n`).join('')+`${end}\n`;
 writeFileSync(privateFile(config),preserved.trimEnd()+'\n\n'+block);return {config,backup,desktop:true,ideExtension:true,restartedActiveSessions:false,providerStarted:false};
}
