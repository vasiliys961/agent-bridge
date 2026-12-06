import {randomUUID} from 'node:crypto';
import {readFileSync,writeFileSync,existsSync,realpathSync,unlinkSync} from 'node:fs';
import {join} from 'node:path';
import {Bridge} from './core.ts';
import type {Principal} from './domain.ts';
import {invariant,object,str,BridgeError} from './domain.ts';
import {canonical,digest,privateDir,privateFile} from './security.ts';
import {connectPilot,pilotConfig} from './codex-protocol.ts';
import type {CodexPeer} from './codex-protocol.ts';

/** Development adapter. Called only by an explicit owner approval, never by an inbox poller. */
export async function launchApprovedNumeric(b:Bridge,owner:Principal,input:{projectId:string;taskId:string;expectedHash:string;expectedEpoch?:number;confirmSubscriptionRun:boolean},connect:(home:string,root:string)=>Promise<CodexPeer>=connectPilot,signal?:AbortSignal){
 b.requireOwner(owner);invariant(input.confirmSubscriptionRun===true,'APPROVAL_PENDING','Нужно подтверждение одного подписочного запуска');
 const task=b.task(owner,input.projectId,input.taskId),project=b.project(owner,input.projectId);
 invariant(task.hash===input.expectedHash,'STALE_TASK','Поручение изменилось после показа владельцу');
 invariant(task.execution==='session'&&task.profile==='codex-medium'&&['sum','sort'].includes(task.operation)&&task.context===''&&task.input.length<=100&&task.input.every(n=>Math.abs(n)<=1000000),'PILOT_ONLY','Первый адаптер разрешает только несекретный числовой пилот Medium');
 const marker=join(project.root,'BRIDGE-SYNTHETIC-PILOT.json');invariant(existsSync(marker),'PILOT_ROOT','Нужен отдельный синтетический проект, рабочие каталоги не используются');
 const m=JSON.parse(readFileSync(marker,'utf8'));invariant(m.projectId===project.id&&m.root===realpathSync(project.root),'PILOT_ROOT','Не совпала привязка синтетического каталога');
 b.db.exec('CREATE TABLE IF NOT EXISTS appserver_targets(project_id TEXT PRIMARY KEY, task_id TEXT NOT NULL)');
 b.db.exec('CREATE TABLE IF NOT EXISTS appserver_launches(task_id TEXT PRIMARY KEY,project_id TEXT NOT NULL,state TEXT NOT NULL,data TEXT NOT NULL)');
 const epoch=()=>String(b.db.prepare("SELECT value FROM meta WHERE key='epoch'").get()?.value),approvedEpoch=epoch();
 invariant(input.expectedEpoch===undefined||String(input.expectedEpoch)===approvedEpoch,'STALE_APPROVAL','Разрешение отозвано остановкой');
 invariant(!b.status(owner).stopped,'STOPPED','Включена аварийная остановка');b.transaction(()=>{invariant(!b.db.prepare('SELECT task_id FROM appserver_launches WHERE task_id=?').get(task.id),'LAUNCH_REPLAY','Запуск уже начат; сверка вместо повтора');invariant(!b.db.prepare('SELECT task_id FROM appserver_targets WHERE project_id=?').get(project.id),'THREAD_LOCK','Чат занят или требует сверки');b.db.prepare('INSERT INTO appserver_targets VALUES(?,?)').run(project.id,task.id);b.db.prepare('INSERT INTO appserver_launches VALUES(?,?,?,?)').run(task.id,project.id,'PREPARING',canonical({taskHash:task.hash}));});
 const home=privateDir(join(b.dir,'app-server',project.id)),binding=join(home,'thread.json');let peer:CodexPeer|undefined,threadId:string|undefined,turnId:string|undefined,attempt:ReturnType<Bridge['claim']>|undefined,worker:Principal|undefined,launched=false,timer:NodeJS.Timeout|undefined,heartbeatError:unknown,stage='connect',createdThread=false,threadResumed=false;
 const save=(state:string,data:unknown)=>b.db.prepare('UPDATE appserver_launches SET state=?,data=? WHERE task_id=?').run(state,canonical({taskHash:task.hash,threadId:threadId??null,turnId:turnId??null,...object(data)}),task.id);
 const check=()=>{if(heartbeatError)throw heartbeatError;invariant(epoch()===approvedEpoch,'STOPPED','Разрешение отозвано остановкой');invariant(!signal?.aborted,'STOPPED','Запуск остановлен');invariant(!b.status(owner).stopped,'STOPPED','Аварийная остановка');};
 try{
  const preflight=async()=>{const response=await peer!.request('config/read',{cwd:project.root,includeLayers:false}),config=response.config;invariant(config&&config.model==='gpt-6.2-sol'&&config.model_provider==='openai'&&config.sandbox_mode==='read-only'&&Object.keys(config.mcp_servers??{}).length===0&&Object.entries(pilotConfig.features).every(([key,value])=>config.features?.[key]===value),'CODEX_CONFIG','Не подтверждено отключение инструментов и изоляция Codex');
   const account=await peer!.request('account/read',{refreshToken:false});invariant(account.account?.type==='chatgpt','SUBSCRIPTION','Разрешён только существующий вход ChatGPT');
   const limits=await peer!.request('account/rateLimits/read');const buckets=Object.values(limits.rateLimitsByLimitId??{default:limits.rateLimits}) as any[];invariant(buckets.length&&buckets.every(x=>x&&(x.primary||x.secondary)&&[x.primary,x.secondary].every(w=>!w||(typeof w.usedPercent==='number'&&Number.isFinite(w.usedPercent)&&w.usedPercent>=0&&w.usedPercent<100))),'RATE_LIMIT','Подписочный лимит недоступен; повтор не запущен');};
  peer=await connect(home,project.root);stage='preflight';await preflight();
  check();
  const verify=(response:any)=>invariant(response.thread?.id===threadId&&response.thread.status?.type==='idle'&&response.cwd===project.root&&response.model==='gpt-6.2-sol'&&response.modelProvider==='openai'&&response.sandbox?.type==='readOnly','THREAD_BINDING','Эффективные параметры отдельного чата Codex не совпали');
  if(existsSync(binding)){
   const data=JSON.parse(readFileSync(binding,'utf8'));invariant(data.projectId===project.id&&data.root===project.root,'THREAD_BINDING','Чат относится к другому проекту');threadId=str(data.threadId,'threadId',200);
   stage='thread-read';const read=await peer.request('thread/read',{threadId,includeTurns:false});invariant(read.thread?.id===threadId&&read.thread.cwd===project.root&&['idle','notLoaded'].includes(read.thread.status?.type)&&read.thread.modelProvider==='openai','THREAD_BUSY','Чат занят, недоступен или относится к другому проекту');
   check();stage='thread-resume';const resumed=await peer.request('thread/resume',{threadId,excludeTurns:true,cwd:project.root,model:'gpt-6.2-sol',modelProvider:'openai',sandbox:'read-only',approvalPolicy:'never',config:pilotConfig});verify(resumed);threadResumed=true;
  }else{
   stage='thread-start';const started=await peer.request('thread/start',{cwd:project.root,model:'gpt-6.2-sol',modelProvider:'openai',sandbox:'read-only',approvalPolicy:'never',config:pilotConfig,ephemeral:false,developerInstructions:'Synthetic arithmetic only. Do not call tools, read files, change files, contact agents or run commands.'});threadId=str(started.thread?.id,'threadId',200);verify(started);createdThread=true;
   writeFileSync(privateFile(binding),canonical({projectId:project.id,root:project.root,threadId}));
   // An empty thread may not be persisted yet. Keep this connection until its first turn ends.
  }
  check();stage='grant';
  const issued=b.issueActor(owner,{agent:'codex',profile:'codex-medium',projects:[project.id],scopes:['execute']});worker=b.authenticate(issued.token);const grant=b.approve(owner,project.id,task.id,{executorPrincipal:worker.id,ttlSeconds:300});attempt=b.claim(worker,project.id,grant.id);
  const liveAttempt=attempt,liveWorker=worker;timer=setInterval(()=>{try{check();b.heartbeat(liveWorker,project.id,liveAttempt.id,liveAttempt.fence);}catch(e){heartbeatError=e;}},1000);
  const correlation=randomUUID(),cursor=peer.cursor();check();b.transition(worker,project.id,attempt.id,attempt.fence,'LAUNCHING');save('UNKNOWN',{correlation});launched=true;
  stage='turn-start';const started=await peer.request('turn/start',{threadId,clientUserMessageId:correlation,cwd:project.root,model:'gpt-6.2-sol',effort:'medium',approvalPolicy:'never',sandboxPolicy:{type:'readOnly',networkAccess:false},input:[{type:'text',text:'Compute '+task.operation+' for '+JSON.stringify(task.input)+'. No tools or commands. Return only JSON with value (decimal string for sum, ascending integer array for sort).'}],outputSchema:{type:'object',properties:{value:task.operation==='sum'?{type:'string',pattern:'^-?[0-9]+$'}:{type:'array',items:{type:'integer'},maxItems:100}},required:['value'],additionalProperties:false}});
  turnId=str(started.turn?.id,'turnId',200);b.transition(worker,project.id,attempt.id,attempt.fence,'RUNNING');save('RUNNING',{correlation});stage='collect';let offset=cursor,text='',completed=false;const deadline=Date.now()+120000;
  while(!completed){check();b.checkAttempt(worker,project.id,attempt.id,attempt.fence);invariant(Date.now()<deadline,'CODEX_TIMEOUT','Ход не завершён; повтор запрещён');
   for(const event of peer.events(offset)){offset++;if(event.method==='bridge/blockedRequest')throw new Error('Codex requested a prohibited tool or permission');if(!['item/started','item/completed','turn/completed'].includes(event.method))continue;
    const p=event.params;invariant(p.threadId===threadId&&(p.turnId??p.turn?.id)===turnId,'TURN_BINDING','Получено событие другого чата или хода');
    if(event.method==='turn/completed'){invariant(p.turn.status==='completed'&&!p.turn.error,'TURN_FAILED','Codex не завершил ход');completed=true;}
    else{invariant(['userMessage','agentMessage','reasoning'].includes(p.item?.type),'PILOT_TOOL','В числовом пилоте запрещены действия инструментов');if(event.method==='item/completed'&&p.item.type==='agentMessage')text=p.item.text;}
   }
   if(!completed)await peer.wait(offset,signal);
  }
  check();stage='validation';const value=object(JSON.parse(text)).value;b.completeSessionAttempt(worker,project.id,attempt.id,attempt.fence,value,'gpt-6.2-sol');save('COMPLETED',{correlation,resultHash:digest(canonical(value)),transport:'official-app-server',costMicros:null});b.db.prepare('DELETE FROM appserver_targets WHERE project_id=? AND task_id=?').run(project.id,task.id);return {taskId:task.id,value,threadResumed,transport:'official-app-server',costMicros:null};
 }catch(e){if(!launched)b.db.prepare('DELETE FROM appserver_targets WHERE project_id=? AND task_id=?').run(project.id,task.id);save(launched?'UNKNOWN':'FAILED',{requiresReconciliation:launched,error:{code:e instanceof BridgeError?e.code:'APP_SERVER_FAILED',stage,modelStarted:launched}});if(!launched&&createdThread&&existsSync(binding)){const saved=JSON.parse(readFileSync(binding,'utf8'));if(saved.threadId===threadId)unlinkSync(binding);}if(attempt)try{b.cancel(owner,project.id,task.id);}catch{}if(peer&&threadId&&turnId)try{await peer.request('turn/interrupt',{threadId,turnId});}catch{}throw e;
 }finally{clearInterval(timer);try{if(peer)await peer.close();}finally{if(worker)b.revokeActor(owner,worker.id);}}
}
