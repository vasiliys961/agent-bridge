import {createInterface} from 'node:readline';
import {setTimeout as delay} from 'node:timers/promises';
import {Bridge} from './core.ts';
import {BridgeError,int,object,str} from './domain.ts';
import type {Principal} from './domain.ts';
import {readPublicProposals,publicResult} from './github.ts';
import {recommendRoute} from './router.ts';

const fields={projectId:{type:'string',description:'Project id; may be omitted when a default project was installed.'}};
const tools=[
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
export async function serveMCP(b:Bridge,p:Principal,defaultProject?:string){
 if(p.owner)throw new BridgeError('OWNER_TOKEN','Для MCP выдайте отдельный ключ участника с ограниченными полномочиями');
 const sessions=new Map<string,string>(),pending=new Set<Promise<void>>();let closing=false;
 const session=(projectId:string)=>{let id=sessions.get(projectId);if(!id){id=b.registerSession(p,projectId,'MCP initiating session').id;sessions.set(projectId,id);}return id;};
 const send=(value:unknown)=>process.stdout.write(JSON.stringify(value)+'\n');
 const lines=createInterface({input:process.stdin,crlfDelay:Infinity});
 const handle=async(raw:string)=>{
  let id:unknown=null;
  try{
   if(Buffer.byteLength(raw)>128*1024)throw new BridgeError('SIZE','Request too large');
   const req=object(JSON.parse(raw));id=req.id??null;
   if(!('id'in req))return;
   let result:unknown;
   if(req.method==='initialize')result={protocolVersion:'2025-06-18',capabilities:{tools:{}},serverInfo:{name:'agent-bridge-local',version:'0.4.0'},instructions:'Use Bridge from this native chat; the web console is optional. Submit execution=session for a task you will execute yourself. Owner approval is required before bridge_claim_task. Compute the approved operation, complete_task, await_result, then ack_result in this same session. Never loop on pending approval. No grants or extra model/API calls can be issued through these tools.'};
   else if(req.method==='ping')result={};
   else if(req.method==='tools/list')result={tools};
   else if(req.method==='tools/call'){
    const params=object(req.params),args=object(params.arguments??{}),name=str(params.name,'name',100);
    const project=()=>str(args.projectId??defaultProject,'projectId',100);
    try{
     b.assertCredential(p);
     let value:unknown;
     if(name==='bridge_status')value=b.status(p);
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
 for await(const line of lines){if(pending.size>=8){send({jsonrpc:'2.0',id:null,error:{code:-32000,message:'Too many pending requests'}});continue;}const work=handle(line);pending.add(work);void work.finally(()=>pending.delete(work));}
 closing=true;await Promise.allSettled([...pending]);
}
