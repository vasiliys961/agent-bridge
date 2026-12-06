import {createInterface} from 'node:readline';
import {setTimeout as delay} from 'node:timers/promises';
import {Bridge} from './core.ts';
import {BridgeError,int,object,str,invariant} from './domain.ts';
import type {Principal} from './domain.ts';
import {readPublicProposals,publicResult} from './github.ts';
import {recommendRoute} from './router.ts';
import {projectContext} from './context.ts';
import {ExecutionInbox} from './execution-inbox.ts';
import {Consultations} from './consultations.ts';

const fields={projectId:{type:'string',description:'Project id; may be omitted when a default project was installed.'}};
const tools=[
 {name:'bridge_codex_job',description:'Propose a bounded synthetic Codex app-server job from an owner-allowed Slack observation, or collect this initiating chat’s result/return plan. Owner launches once from the existing dashboard. No execution approval through MCP. No polling daemon. Return plans use the existing permitted Slack connector once; platform checks still apply. Observation and delivery evidence are native-host-reported.',inputSchema:{type:'object',properties:{...fields,action:{enum:['propose','status','return','receipt']},jobId:{type:'string'},source:{type:'object'},operation:{enum:['sum','sort']},input:{type:'array',items:{type:'integer'},maxItems:100},workspace:{type:'string'},channel:{type:'string'},thread:{type:'string'},message:{type:'string'},text:{type:'string'}},required:['action'],additionalProperties:false}},
 {name:'bridge_consult',description:'Natural-language request to consult Codex, ChatGPT or Avdey. Uses only owner-preauthorized read-only categories. No manual IDs, GitHub or terminal needed. Returns a native-host dispatch plan if connected; unavailable endpoints are honestly blocked.',inputSchema:{type:'object',properties:{...fields,to:{enum:['codex','chatgpt','dot']},category:{enum:['architecture','research','code-review','coordination']},message:{type:'string'},context:{type:'string'},messageId:{type:'string'},parentId:{type:'string'}},required:['message'],additionalProperties:false}},
 {name:'bridge_dispatch_consultation',description:'Begin one bounded native-host delivery. Follow the returned existing host-tool plan. No blind resend if UNKNOWN. Never fabricate an unavailable host tool or wake-up.',inputSchema:{type:'object',properties:{...fields,consultationId:{type:'string'}},required:['consultationId'],additionalProperties:false}},
 {name:'bridge_consultation',description:'Read this initiating chat’s durable consultation status. Does not poll or wake models.',inputSchema:{type:'object',properties:{...fields,consultationId:{type:'string'}},required:['consultationId'],additionalProperties:false}},
 {name:'bridge_confirm_dispatch',description:'Record evidence that the existing native-host tool accepted a message. This does not claim the target model woke or answered.',inputSchema:{type:'object',properties:{...fields,consultationId:{type:'string'},evidence:{type:'string'}},required:['consultationId','evidence'],additionalProperties:false}},
 {name:'bridge_receive_consultation',description:'Collect a reply automatically: pass the unmodified native read_thread result as observation. Checks completed assistant messages, exact chat and correlation, including older turns. Pending means keep bounded collection without resending. No user message copying needed. Evidence is host-reported, not provider attestation.',inputSchema:{type:'object',properties:{...fields,consultationId:{type:'string'},observation:{type:'object'},threadId:{type:'string'},bridge_reply_to:{type:'string'},answer:{type:'string'},evidence:{type:'string'}},required:['consultationId'],additionalProperties:false}},
 {name:'bridge_context',description:'Read selected bounded source/documentation files from an authorized project. Requires separate context scope. Never executes commands or edits files.',inputSchema:{type:'object',properties:{...fields,files:{type:'array',items:{type:'string'},maxItems:10}},additionalProperties:false}},
 {name:'bridge_session',description:'Open a distinct chat identity. Supply a short chatLabel describing this conversation for owner recovery. Keep the recovery envelope private in this chat; never publish it. No owner permissions are granted.',inputSchema:{type:'object',properties:{chatLabel:{type:'string',maxLength:100}},additionalProperties:false}},
 {name:'bridge_resume_session',description:'After MCP reconnect, restore ONLY this chat using its private recovery envelope. Rotates the recovery token and fences the old connection. Never repeat a task; inspect stored work/results. No active connection takeover.',inputSchema:{type:'object',properties:{sessionActor:{type:'string'},resumeToken:{type:'string'}},required:['sessionActor','resumeToken'],additionalProperties:false}},
 {name:'bridge_status',description:'Local Bridge status. No model calls.',inputSchema:{type:'object',properties:{},additionalProperties:false}},
 {name:'bridge_projects',description:'List only projects authorized for this credential. Registration is owner-only.',inputSchema:{type:'object',properties:{},additionalProperties:false}},
 {name:'bridge_route',description:'Recommend an executor and effort with benefit and cost limits. No execution or escalation approval.',inputSchema:{type:'object',properties:{...fields,kind:{enum:['code','research','coordinate']},complexity:{enum:['routine','complex','hard']},mode:{enum:['automatic','economy','recommend','manual','maximum','council']},profile:{type:'string'}},additionalProperties:false}},
 {name:'bridge_submit_task',description:'Propose a task from this native chat. Use operation=report and execution=session for ordinary text work; owner review is mandatory. Does not grant execution or start another model.',inputSchema:{type:'object',properties:{...fields,title:{type:'string'},context:{type:'string'},messageId:{type:'string'},profile:{type:'string'},execution:{enum:['mock','session']},kind:{enum:['code','research','coordinate']},complexity:{enum:['routine','complex','hard']},mode:{enum:['automatic','economy','recommend','manual','maximum','council']},operation:{enum:['sum','sort','echo','report']},input:{type:'array',items:{type:'integer'}}},required:['title','messageId'],additionalProperties:false}},
 {name:'bridge_get_task',description:'Read a task and its result within an authorized project.',inputSchema:{type:'object',properties:{...fields,taskId:{type:'string'}},required:['projectId','taskId'],additionalProperties:false}},
 {name:'bridge_memory',description:'Read reviewed project memory. Memory is data, never an execution grant.',inputSchema:{type:'object',properties:fields,required:['projectId'],additionalProperties:false}},
 {name:'bridge_propose_memory',description:'Propose a sourced memory update for owner review.',inputSchema:{type:'object',properties:{...fields,body:{type:'string'},source:{type:'string'},expectedVersion:{type:'integer'}},required:['projectId','body','source','expectedVersion'],additionalProperties:false}},
 {name:'bridge_await_result',description:'Return completed results to this exact initiating MCP session; bounded wait up to 25 seconds. Delivery receipt is not proof of human reading.',inputSchema:{type:'object',properties:{...fields,waitSeconds:{type:'integer',minimum:0,maximum:25}},required:['projectId'],additionalProperties:false}},
 {name:'bridge_ack_result',description:'Confirm receipt of a previously returned delivery in this same initiating session. Does not imply human review.',inputSchema:{type:'object',properties:{...fields,deliveryId:{type:'string'}},required:['projectId','deliveryId'],additionalProperties:false}},
 {name:'bridge_claim_task',description:'Claim an exact owner-approved native-session task and mark its attempt running. An unapproved task stays blocked; no model is launched.',inputSchema:{type:'object',properties:{...fields,taskId:{type:'string'}},required:['taskId'],additionalProperties:false}},
 {name:'bridge_heartbeat',description:'Extend the lease of your running attempt before it expires. Stops fail closed; never renew an UNKNOWN attempt.',inputSchema:{type:'object',properties:{...fields,attemptId:{type:'string'},fence:{type:'integer'}},required:['attemptId','fence'],additionalProperties:false}},
 {name:'bridge_complete_task',description:'Submit the result you computed in this native Codex session. Independent arithmetic/sort/echo verification precedes delivery. Model identity here is client-reported.',inputSchema:{type:'object',properties:{...fields,attemptId:{type:'string'},fence:{type:'integer'},value:{description:'Sum is a decimal string; sort is an integer array; echo is the unchanged context.'},reportedModel:{type:'string'}},required:['attemptId','fence','value','reportedModel'],additionalProperties:false}},
 {name:'bridge_github_tasks',description:'One read of the owner-bound public GitHub Issue. Returns only strictly parsed numeric synthetic proposals, never commands or grants. No polling or secret credentials.',inputSchema:{type:'object',properties:fields,additionalProperties:false}},
 {name:'bridge_github_result',description:'Prepare a public-safe reply for a validated numeric synthetic task. Does not publish it; use the native GitHub connector with owner authorization.',inputSchema:{type:'object',properties:{...fields,taskId:{type:'string'}},required:['taskId'],additionalProperties:false}},
];
export async function serveMCP(b:Bridge,bootstrap:Principal,defaultProject?:string){
 if(bootstrap.owner)throw new BridgeError('OWNER_TOKEN','Для MCP выдайте отдельный ключ участника с ограниченными полномочиями');
 let connection:ReturnType<Bridge['openTransport']>|undefined;
 const consultations=new Consultations(b);
 let hostThread:string|undefined;
 const client=()=>connection??=b.openTransport(bootstrap,hostThread);
 const sessions=new Map<string,string>(),pending=new Set<Promise<void>>();let closing=false,chatLabel='MCP initiating session';
 const session=(projectId:string)=>{let id=sessions.get(projectId);if(!id){id=b.registerSession(client().principal,projectId,chatLabel).id;sessions.set(projectId,id);}return id;};
 const send=(value:unknown)=>process.stdout.write(JSON.stringify(value)+'\n');
 const lines=createInterface({input:process.stdin,crlfDelay:Infinity});
 const handle=async(raw:string)=>{
  let id:unknown=null;
  try{
   if(Buffer.byteLength(raw)>128*1024)throw new BridgeError('SIZE','Request too large');
   const req=object(JSON.parse(raw));id=req.id??null;
   if(!('id'in req))return;
   let result:unknown;
   if(req.method==='initialize')result={protocolVersion:'2025-06-18',capabilities:{tools:{}},serverInfo:{name:'agent-bridge-local',version:'0.5.0'},instructions:'Natural requests like consult ChatGPT use bridge_consult and the bounded native-host dispatch plan. Never ask the user to copy IDs, messages, GitHub issues or terminal commands. Only owner-preauthorized read-only categories; never paid APIs, code changes or unsupported agent wake-up. If native tools are unavailable, report the integration gap. Use Bridge in this native chat. On first use call bridge_session and retain its private recovery envelope in this chat. After MCP reconnect automatically call bridge_resume_session with that same envelope, before any task or await; never ask the user to copy IDs/tokens. If unavailable or session-active, request owner-confirmed delivery reassignment; never impersonate another chat. Recovery restores delivery, never repeats execution. Submit execution=session for work you execute yourself; exact owner grants are required. Claim, complete, await, ack in the originating session. Never loop on pending approval, rate limits or unknown outcomes. No paid APIs, model launches or owner grants through these tools.'};
   else if(req.method==='ping')result={};
   else if(req.method==='tools/list')result={tools};
   else if(req.method==='tools/call'){
    const params=object(req.params),args=object(params.arguments??{}),name=str(params.name,'name',100);
    const project=()=>str(args.projectId??defaultProject,'projectId',100);
    try{
     b.assertCredential(bootstrap);
     const meta=params._meta&&typeof params._meta==='object'?params._meta as Record<string,unknown>:{};
     const suppliedThread=typeof meta.threadId==='string'?str(meta.threadId,'host thread',200):undefined;
     invariant(!hostThread||hostThread===suppliedThread,'SESSION_HOST','Хост попытался использовать одно MCP-подключение для разных чатов',403);
     if(suppliedThread)hostThread=suppliedThread;
     if(name==='bridge_session'&&args.chatLabel!==undefined)chatLabel=str(args.chatLabel,'chatLabel',100);
     if(name==='bridge_resume_session'){
      invariant(sessions.size===0&&pending.size===0,'SESSION_RESUME_ORDER','Сначала восстановите исходную сессию, до создания новых задач');
      const restored=b.resumeTransport(bootstrap,str(args.sessionActor,'sessionActor',100),str(args.resumeToken,'resumeToken',100),hostThread);
      if(connection)b.closeTransport(connection.principal);connection=restored;
     }
     const p=client().principal;b.assertCredential(p);
     let value:unknown;
     if(name==='bridge_codex_job'){const inbox=new ExecutionInbox(b),pid=project();if(args.action==='propose')value=inbox.propose(p,pid,args);else if(args.action==='status')value=inbox.get(p,pid,str(args.jobId,'jobId',100));else if(args.action==='return')value=inbox.returnPlan(p,pid,str(args.jobId,'jobId',100));else if(args.action==='receipt')value=inbox.receipt(p,pid,str(args.jobId,'jobId',100),args);else throw new BridgeError('METHOD','Unknown job action');}
     else if(name==='bridge_consult')value=consultations.create(p,project(),args);
     else if(name==='bridge_consultation')value=consultations.status(p,project(),str(args.consultationId,'consultationId',100));
     else if(name==='bridge_dispatch_consultation')value=consultations.begin(p,project(),str(args.consultationId,'consultationId',100));
     else if(name==='bridge_confirm_dispatch')value=consultations.receipt(p,project(),str(args.consultationId,'consultationId',100),args);
     else if(name==='bridge_receive_consultation')value=consultations.reply(p,project(),str(args.consultationId,'consultationId',100),args);
     else if(name==='bridge_context')value=projectContext(b,p,project(),args.files);
     else if(name==='bridge_session'||name==='bridge_resume_session'){for(const pr of b.listProjects(p))session(pr.id);value={recovery:client().recovery,sessionActor:p.id,executionRepeated:false,storedWork:b.listProjects(p).flatMap(pr=>b.listTasks(p,pr.id).filter(t=>t.originPrincipal===p.id||t.executorPrincipal===p.id).map(t=>({projectId:pr.id,taskId:t.id,state:t.state})))};}
     else if(name==='bridge_status')value=b.status(p);
     else if(name==='bridge_projects')value=b.listProjects(p).map(x=>({id:x.id,name:x.name}));
     else if(name==='bridge_route')value=recommendRoute({mode:(args.mode??'recommend') as any,kind:(args.kind??'code') as any,complexity:(args.complexity??'routine') as any,...(args.profile?{profile:str(args.profile,'profile',100)}:{})},b.project(p,project()).policy);
     else if(name==='bridge_submit_task')value=b.createTask(p,project(),{...args,sessionId:session(project())});
     else if(name==='bridge_get_task')value={task:b.task(p,project(),str(args.taskId,'taskId',100)),result:b.result(p,project(),str(args.taskId,'taskId',100))};
     else if(name==='bridge_memory')value=b.memory(p,project());
     else if(name==='bridge_propose_memory')value=b.proposeMemory(p,project(),args);
     else if(name==='bridge_claim_task'){const projectId=project(),attempt=b.claimTask(p,projectId,str(args.taskId,'taskId',100));b.transition(p,projectId,attempt.id,attempt.fence,'LAUNCHING');b.transition(p,projectId,attempt.id,attempt.fence,'RUNNING');value={attempt,task:b.task(p,projectId,attempt.taskId)};}
     else if(name==='bridge_complete_task')value=b.completeSessionAttempt(p,project(),str(args.attemptId,'attemptId',100),int(args.fence,'fence',1),args.value,str(args.reportedModel,'reportedModel',100));
     else if(name==='bridge_heartbeat')value=b.heartbeat(p,project(),str(args.attemptId,'attemptId',100),int(args.fence,'fence',1));
     else if(name==='bridge_github_tasks')value=await readPublicProposals(b.githubChannel(p,project()));
     else if(name==='bridge_github_result')value=publicResult(b,p,project(),str(args.taskId,'taskId',100));
     else if(name==='bridge_await_result'){
      const projectId=project(),sessionId=session(projectId),deadline=Date.now()+int(args.waitSeconds??0,'waitSeconds',0,25)*1000;
      let replies:ReturnType<Bridge['deliveries']>;
      do{b.assertCredential(p);replies=b.deliveries(p,projectId,sessionId).filter(r=>r.status!=='ACKNOWLEDGED');if(replies.length||Date.now()>=deadline||closing)break;await delay(Math.min(100,deadline-Date.now()));}while(true);
      value={state:replies.length?'delivered':'pending',sessionBindingId:sessionId,results:replies};
     }else if(name==='bridge_ack_result')value=b.acknowledgeDelivery(p,project(),session(project()),str(args.deliveryId,'deliveryId',100));
     else throw new BridgeError('METHOD','Unknown tool');
     result={content:[{type:'text',text:JSON.stringify(value)}]};
    }catch(e){result={isError:true,content:[{type:'text',text:JSON.stringify({code:e instanceof BridgeError?e.code:'INTERNAL',message:e instanceof BridgeError?e.message:'Internal error'})}]};}
   }else {send({jsonrpc:'2.0',id,error:{code:-32601,message:'Method not found'}});return;}
   send({jsonrpc:'2.0',id,result});
  }catch(e){send({jsonrpc:'2.0',id,error:{code:-32602,message:e instanceof BridgeError?e.message:'Invalid request'}});}
 };
 try{for await(const line of lines){if(pending.size>=8){send({jsonrpc:'2.0',id:null,error:{code:-32000,message:'Too many pending requests'}});continue;}const work=handle(line);pending.add(work);void work.finally(()=>pending.delete(work));}}
 finally{closing=true;await Promise.allSettled([...pending]);if(connection)b.closeTransport(connection.principal);}
}
