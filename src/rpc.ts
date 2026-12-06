import {Bridge} from './core.ts';
import {BridgeError,int,object,str} from './domain.ts';
import type {Principal,TestResult} from './domain.ts';
import {runOnce} from './runner.ts';
import {recommendRoute} from './router.ts';
export async function rpc(b:Bridge,p:Principal,method:string,raw:unknown={},signal?:AbortSignal):Promise<unknown>{
 const v=object(raw),project=()=>str(v.projectId,'projectId',100),task=()=>str(v.taskId,'taskId',100);
 switch(method){
  case 'status':return b.status(p);
  case 'project.register':return b.registerProject(p,v);
  case 'project.policy':return b.updatePolicy(p,project(),v.policy);
  case 'project.relocate':return b.relocateProject(p,project(),str(v.root,'root',1000));
  case 'route.recommend':return recommendRoute({mode:(v.mode??'recommend') as any,kind:(v.kind??'code') as any,complexity:(v.complexity??'routine') as any,...(v.profile?{profile:str(v.profile,'profile',100)}:{})},b.project(p,project()).policy);
  case 'limits.update':return b.setGlobalLimits(p,v);
  case 'github.bind':return b.bindGitHub(p,project(),v);
  case 'actor.issue':return b.issueActor(p,v);
  case 'actor.revoke':return b.revokeActor(p,str(v.actorId,'actorId',100));
  case 'session.register':return b.registerSession(p,project(),str(v.label??'Локальная сессия','label',100));
  case 'task.create':return b.createTask(p,project(),v);
  case 'task.list':return b.listTasks(p,project());
  case 'task.get':return {task:b.task(p,project(),task()),result:b.result(p,project(),task())};
  case 'task.approve':return b.approve(p,project(),task(),{ttlSeconds:v.ttlSeconds===undefined?undefined:int(v.ttlSeconds,'ttlSeconds',1,300),maxCostMicros:v.maxCostMicros===undefined?undefined:int(v.maxCostMicros,'maxCostMicros')});
  case 'task.claim':return b.claim(p,project(),str(v.grantId,'grantId',100));
  case 'attempt.transition':return b.transition(p,project(),str(v.attemptId,'attemptId',100),int(v.fence,'fence',1),v.state==='LAUNCHING'?'LAUNCHING':v.state==='RUNNING'?'RUNNING':(()=>{throw new BridgeError('STATE','Недопустимое состояние');})());
  case 'attempt.heartbeat':return b.heartbeat(p,project(),str(v.attemptId,'attemptId',100),int(v.fence,'fence',1));
  case 'attempt.reconcile':return b.reconcile(p,project(),str(v.attemptId,'attemptId',100),v);
  case 'task.result':return b.submitResult(p,project(),object(v.result) as unknown as TestResult);
  case 'task.run':return runOnce(b,p,project(),task(),signal);
  case 'task.validate':return b.validate(p,project(),task(),v.reviewNote===undefined?undefined:str(v.reviewNote,'reviewNote',2000));
  case 'task.cancel':return b.cancel(p,project(),task());
  case 'task.handoff':return b.handoff(p,project(),task(),str(v.profile,'profile',100));
  case 'memory.get':return b.memory(p,project());
  case 'memory.propose':return b.proposeMemory(p,project(),v);
  case 'memory.accept':return b.acceptMemory(p,project(),str(v.noteId,'noteId',100));
  case 'delivery.receive':return b.deliveries(p,project(),str(v.sessionId,'sessionId',100));
  case 'delivery.ack':return b.acknowledgeDelivery(p,project(),str(v.sessionId,'sessionId',100),str(v.deliveryId,'deliveryId',100));
  case 'stop':return b.stop(p);
  case 'resume':return b.resume(p);
  default:throw new BridgeError('METHOD','Операция не поддерживается',404);
 }
}
