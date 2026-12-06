import {randomUUID} from 'node:crypto';
import {readFileSync,writeFileSync,existsSync,realpathSync} from 'node:fs';
import {join} from 'node:path';
import {Bridge} from './core.ts';
import type {Principal} from './domain.ts';
import {invariant,object,str} from './domain.ts';
import {canonical,digest,privateDir,privateFile} from './security.ts';
import {connectPilot} from './codex-protocol.ts';
import type {CodexPeer} from './codex-protocol.ts';

/** Development adapter. Called only by an explicit owner approval, never by an inbox poller. */
export async function launchApprovedNumeric(b:Bridge,owner:Principal,input:{projectId:string;taskId:string;expectedHash:string;confirmSubscriptionRun:boolean},connect:(home:string,root:string)=>Promise<CodexPeer>=connectPilot,signal?:AbortSignal){
 b.requireOwner(owner);invariant(input.confirmSubscriptionRun===true,'APPROVAL_PENDING','Нужно подтверждение одного подписочного запуска');
 const task=b.task(owner,input.projectId,input.taskId),project=b.project(owner,input.projectId);
 invariant(task.hash===input.expectedHash,'STALE_TASK','Поручение изменилось после показа владельцу');
 invariant(task.execution==='session'&&task.profile==='codex-medium'&&['sum','sort'].includes(task.operation)&&task.context===''&&task.input.length<=100&&task.input.every(n=>Math.abs(n)<=1000000),'PILOT_ONLY','Первый адаптер разрешает только несекретный числовой пилот Medium');
 const marker=join(project.root,'BRIDGE-SYNTHETIC-PILOT.json');invariant(existsSync(marker),'PILOT_ROOT','Нужен отдельный синтетический проект, рабочие каталоги не используются');
 const m=JSON.parse(readFileSync(marker,'utf8'));invariant(m.projectId===project.id&&m.root===realpathSync(project.root),'PILOT_ROOT','Не совпала привязка синтетического каталога');
 b.db.exec('CREATE TABLE IF NOT EXISTS appserver_launches(task_id TEXT PRIMARY KEY,project_id TEXT NOT NULL,state TEXT NOT NULL,data TEXT NOT NULL)');
 invariant(!b.status(owner).stopped,'STOPPED','Включена аварийная остановка');b.transaction(()=>{invariant(!b.db.prepare('SELECT task_id FROM appserver_launches WHERE task_id=?').get(task.id),'LAUNCH_REPLAY','Запуск уже начат; сверка вместо повтора');b.db.prepare('INSERT INTO appserver_launches VALUES(?,?,?,?)').run(task.id,project.id,'PREPARING',canonical({taskHash:task.hash}));});
 const home=privateDir(join(b.dir,'app-server',project.id)),binding=join(home,'thread.json');let peer:CodexPeer|undefined,threadId:string|undefined,turnId:string|undefined,attempt:ReturnType<Bridge['claim']>|undefined,worker:Principal|undefined,launched=false,timer:NodeJS.Timeout|undefined;
 const save=(state:string,data:unknown)=>b.db.prepare('UPDATE appserver_launches SET state=?,data=? WHERE task_id=?').run(state,canonical({taskHash:task.hash,threadId:threadId??null,turnId:turnId??null,...object(data)}),task.id);
 const check=()=>{invariant(!signal?.aborted,'STOPPED','Запуск остановлен');invariant(!b.status(owner).stopped,'STOPPED','Аварийная остановка');};
 try{
  peer=await connect(home,project.root);const account=await peer.request('account/read',{refreshToken:false});invariant(account.account?.type==='chatgpt','SUBSCRIPTION','Разрешён только существующий вход ChatGPT');
  const limits=await peer.request('account/rateLimits/read');const buckets=Object.values(limits.rateLimitsByLimitId??{default:limits.rateLimits}) as any[];invariant(buckets.length&&buckets.every(x=>x&&[x.primary,x.secondary].every(w=>!w||w.usedPercent<100)),'RATE_LIMIT','Подписочный лимит недоступен; повтор не запущен');
  check();
  if(existsSync(binding)){const data=JSON.parse(readFileSync(binding,'utf8'));invariant(data.projectId===project.id&&data.root===project.root,'THREAD_BINDING','Чат относится к другому проекту');threadId=str(data.threadId,'threadId',200);}
  else{
   const started=await peer.request('thread/start',{cwd:project.root,model:'gpt-6.2-sol',modelProvider:'openai',sandbox:'read-only',approvalPolicy:'never',ephemeral:false,developerInstructions:'Synthetic arithmetic only. Do not call tools, read files, change files, contact agents or run commands.'});threadId=str(started.thread?.id,'threadId',200);
   writeFileSync(privateFile(binding),canonical({projectId:project.id,root:project.root,threadId}));
   // Prove the address survives a connection break: reopen and resume this exact saved chat.
   await peer.close();peer=await connect(home,project.root);
  }
  const read=await peer.request('thread/read',{threadId,includeTurns:false});invariant(read.thread?.id===threadId&&read.thread.cwd===project.root&&['idle','notLoaded'].includes(read.thread.status?.type)&&read.thread.modelProvider==='openai','THREAD_BUSY','Чат занят, недоступен или относится к другому проекту');
  check();const resumed=await peer.request('thread/resume',{threadId,excludeTurns:true,cwd:project.root,model:'gpt-6.2-sol',modelProvider:'openai',sandbox:'read-only',approvalPolicy:'never'});
  invariant(resumed.thread?.id===threadId&&resumed.cwd===project.root&&resumed.model==='gpt-6.2-sol'&&resumed.modelProvider==='openai'&&resumed.sandbox?.type==='readOnly','THREAD_BINDING','Эффективные параметры Codex не совпали');
  const issued=b.issueActor(owner,{agent:'codex',profile:'codex-medium',projects:[project.id],scopes:['execute']});worker=b.authenticate(issued.token);const grant=b.approve(owner,project.id,task.id,{executorPrincipal:worker.id,ttlSeconds:300});attempt=b.claim(worker,project.id,grant.id);
  const liveAttempt=attempt,liveWorker=worker;timer=setInterval(()=>{try{check();b.heartbeat(liveWorker,project.id,liveAttempt.id,liveAttempt.fence);}catch{/* The main bounded loop checks before accepting any result. */}},1000);
  const correlation=randomUUID(),cursor=peer.cursor();check();b.transition(worker,project.id,attempt.id,attempt.fence,'LAUNCHING');save('UNKNOWN',{correlation});launched=true;
  const started=await peer.request('turn/start',{threadId,clientUserMessageId:correlation,cwd:project.root,model:'gpt-6.2-sol',effort:'medium',approvalPolicy:'never',sandboxPolicy:{type:'readOnly',networkAccess:false},input:[{type:'text',text:'Compute '+task.operation+' for '+JSON.stringify(task.input)+'. No tools or commands. Return only JSON with value (decimal string for sum, ascending integer array for sort).'}],outputSchema:{type:'object',properties:{value:task.operation==='sum'?{type:'string',pattern:'^-?[0-9]+$'}:{type:'array',items:{type:'integer'},maxItems:100}},required:['value'],additionalProperties:false}});
  turnId=str(started.turn?.id,'turnId',200);b.transition(worker,project.id,attempt.id,attempt.fence,'RUNNING');save('RUNNING',{correlation});let offset=cursor,text='',completed=false;const deadline=Date.now()+120000;
  while(!completed){check();b.checkAttempt(worker,project.id,attempt.id,attempt.fence);invariant(Date.now()<deadline,'CODEX_TIMEOUT','Ход не завершён; повтор запрещён');
   for(const event of peer.events(offset)){offset++;if(event.method==='bridge/blockedRequest')throw new Error('Codex requested a prohibited tool or permission');if(!['item/started','item/completed','turn/completed'].includes(event.method))continue;
    const p=event.params;invariant(p.threadId===threadId&&(p.turnId??p.turn?.id)===turnId,'TURN_BINDING','Получено событие другого чата или хода');
    if(event.method==='turn/completed'){invariant(p.turn.status==='completed'&&!p.turn.error,'TURN_FAILED','Codex не завершил ход');completed=true;}
    else{invariant(['userMessage','agentMessage','reasoning'].includes(p.item?.type),'PILOT_TOOL','В числовом пилоте запрещены действия инструментов');if(event.method==='item/completed'&&p.item.type==='agentMessage')text=p.item.text;}
   }
   if(!completed)await peer.wait(offset,signal);
  }
  const value=object(JSON.parse(text)).value;b.completeSessionAttempt(worker,project.id,attempt.id,attempt.fence,value,'gpt-6.2-sol');save('COMPLETED',{correlation,resultHash:digest(canonical(value)),transport:'official-app-server',costMicros:null});return {taskId:task.id,value,threadResumed:true,transport:'official-app-server',costMicros:null};
 }catch(e){save(launched?'UNKNOWN':'FAILED',{requiresReconciliation:launched});if(attempt)try{b.cancel(owner,project.id,task.id);}catch{}if(peer&&threadId&&turnId)try{await peer.request('turn/interrupt',{threadId,turnId});}catch{}throw e;
 }finally{clearInterval(timer);if(peer)await peer.close();if(worker)b.revokeActor(owner,worker.id);}
}
