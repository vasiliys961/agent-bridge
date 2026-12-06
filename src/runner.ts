import {setTimeout as delay} from 'node:timers/promises';
import type {Principal,TestResult} from './domain.ts';
import {invariant} from './domain.ts';
import {profile} from './router.ts';
import {Bridge} from './core.ts';

/** Bounded, deterministic adapter. It never invokes an LLM, shell, network or project script. */
export async function runOnce(bridge:Bridge,owner:Principal,projectId:string,taskId:string,signal?:AbortSignal){
  invariant(owner.owner,'OWNER_REQUIRED','Разовый запуск доступен владельцу',403);
  const t=bridge.task(owner,projectId,taskId);invariant(t.execution!=='session','EXECUTION','Эту задачу выполняет реальный Codex в своём чате через MCP');const grant=bridge.approve(owner,projectId,taskId);
  const issued=bridge.issueActor(owner,{agent:profile(t.profile).agent,projects:[projectId],scopes:['execute']});
  const worker=bridge.authenticate(issued.token);
  let attempt:ReturnType<Bridge['claim']>|undefined;
  try{
    attempt=bridge.claim(worker,projectId,grant.id);
    bridge.transition(worker,projectId,attempt.id,attempt.fence,'LAUNCHING');
    bridge.transition(worker,projectId,attempt.id,attempt.fence,'RUNNING');
    const deadline=Date.now()+t.delayMs;
    do{
      if(signal?.aborted)throw new Error('Остановка временного сервера');
      bridge.checkAttempt(worker,projectId,attempt.id,attempt.fence);
      if(Date.now()<deadline)await delay(Math.min(50,deadline-Date.now()),undefined,{signal});
    }while(Date.now()<deadline);
    let value:unknown;
    if(t.operation==='sum'){let sum=0n;for(const n of t.input)sum+=BigInt(n);value=sum.toString();}
    else if(t.operation==='sort'){
      const remaining=[...t.input],out:number[]=[];
      while(remaining.length){let idx=0;for(let i=1;i<remaining.length;i++)if(remaining[i]<remaining[idx])idx=i;out.push(remaining.splice(idx,1)[0]);}value=out;
    }else value=t.context;
    const result:TestResult={taskId:t.id,attemptId:attempt.id,fence:attempt.fence,taskHash:t.hash,baseCommit:t.baseCommit,requestedProfile:t.profile,actualBackend:`mock:${profile(t.profile).agent}`,simulation:true,value,evidence:['Детерминированный тестовый адаптер. Модель и shell не вызывались.'],costMicros:0,inputTokens:null,outputTokens:null};
    bridge.submitResult(worker,projectId,result);return {task:bridge.task(owner,projectId,taskId),result};
  }catch(e){
    // A cooperative mock can confirm its own termination. Real adapters must obtain provider evidence.
    if(attempt)try{bridge.acknowledgeCancellation(worker,projectId,attempt.id,attempt.fence);}catch{/* Preserve UNKNOWN if acknowledgement is no longer admissible. */}
    throw e;
  }finally{bridge.revokeActor(owner,issued.principal.id);}
}
