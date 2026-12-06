import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Bridge} from '../src/core.ts';
import {ExecutionInbox} from '../src/execution-inbox.ts';
import {pilotConfig} from '../src/codex-protocol.ts';
import type {CodexPeer,CodexEvent} from '../src/codex-protocol.ts';

function fixture(t: any){
 const dir=mkdtempSync(join(tmpdir(),'bridge-inbox-'));let now=Date.now();
 const root=join(dir,'project');mkdirSync(root);const b=new Bridge(join(dir,'state'),{clock:()=>now}),owner=b.authenticate(readFileSync(join(b.dir,'owner.token'),'utf8')),inbox=new ExecutionInbox(b),project=inbox.prepare(owner,'Synthetic only',root);
 const actor=(agent:string)=>b.authenticate(b.issueActor(owner,{agent,projects:[project.id],scopes:['submit','receive']}).token);
 const chatgpt=actor('chatgpt'),dot=actor('dot');
 for(const p of [chatgpt,dot])inbox.configure(owner,project.id,{actor:p.id,workspace:'T1',channel:'C1',authors:['U1']});
 const proposal=(n=0)=>({source:{workspace:'T1',channel:'C1',thread:(now/1000-1).toFixed(6),message:(now/1000+n/1000).toFixed(6),author:'U1'},operation:'sum',input:[17,29,43]});
 const calls:{method:string;params:any}[]=[];let events:CodexEvent[]=[],result='89',active=false,ackLost=false,foreign=false,account='chatgpt',used=20,hold=false,unsafeConfig=false;
 const connect=async(_home:string,root:string):Promise<CodexPeer>=>({
  cursor:()=>events.length,events:after=>events.slice(after),close:async()=>{},wait:async()=>{await new Promise(r=>setTimeout(r,5));},
  request:async(method,params:any)=>{calls.push({method,params});
   switch(method){
    case 'config/read':return {config:unsafeConfig?{...pilotConfig,features:{...pilotConfig.features,shell_tool:true}}:pilotConfig};
    case 'account/read':return {account:{type:account}};
    case 'account/rateLimits/read':return {rateLimits:{primary:{usedPercent:used}}};
    case 'thread/start':return {thread:{id:'exact-chat',status:{type:active?'active':'idle'}},cwd:root,model:'gpt-6.2-sol',modelProvider:'openai',sandbox:{type:'readOnly'}};
    case 'thread/read':return {thread:{id:'exact-chat',cwd:root,modelProvider:'openai',status:{type:active?'active':'idle'}}};
    case 'thread/resume':return {thread:{id:'exact-chat',status:{type:'idle'}},cwd:root,model:'gpt-6.2-sol',modelProvider:'openai',sandbox:{type:'readOnly'}};
    case 'turn/start':
     if(ackLost)throw Error('ack lost after write');
     if(!hold)events.push({method:'item/completed',params:{threadId:foreign?'other-chat':'exact-chat',turnId:'exact-turn',item:{type:'agentMessage',text:JSON.stringify({value:result})}}},{method:'turn/completed',params:{threadId:'exact-chat',turn:{id:'exact-turn',status:'completed'}}});
     return {turn:{id:'exact-turn'}};
    case 'turn/interrupt':return {};
    default:throw Error('Unexpected RPC '+method);
   }
  }
 });
 t.after(()=>{b.close();rmSync(dir,{recursive:true,force:true});});
 return {b,owner,inbox,project,chatgpt,dot,proposal,calls,connect,advance:(ms:number)=>{now+=ms;},set:(v:any)=>{if(v.result!==undefined)result=v.result;if(v.active!==undefined)active=v.active;if(v.ackLost!==undefined)ackLost=v.ackLost;if(v.foreign!==undefined)foreign=v.foreign;if(v.account!==undefined)account=v.account;if(v.used!==undefined)used=v.used;if(v.hold!==undefined)hold=v.hold;if(v.unsafeConfig!==undefined)unsafeConfig=v.unsafeConfig;}};
}

test('local full cycle: direct ChatGPT proposal → one owner approval → exact Codex chat → same Slack thread; no duplicated launch/send',async t=>{
 const f=fixture(t),{b,inbox,project,owner,chatgpt,connect,calls}=f;
 const j=inbox.propose(chatgpt,project.id,f.proposal());assert.equal(inbox.propose(chatgpt,project.id,f.proposal()).id,j.id);
 await assert.rejects(()=>inbox.launch(chatgpt,project.id,j.id,j.taskHash,true,connect),/владельцу/);
 await assert.rejects(()=>inbox.launch(owner,project.id,j.id,j.taskHash,false,connect));assert.equal(calls.length,0);
 const done=await inbox.launch(owner,project.id,j.id,j.taskHash,true,connect);assert.equal(done.state,'COMPLETED');
 assert.equal(calls.filter(x=>x.method==='turn/start').length,1);
 for(const c of calls.filter(x=>['thread/resume','turn/start'].includes(x.method)))assert.equal(c.params.threadId,'exact-chat');
 assert.equal(b.result(owner,project.id,j.taskId)?.value,'89');assert.equal(b.result(owner,project.id,j.taskId)?.costMicros,null);
 await assert.rejects(()=>inbox.launch(owner,project.id,j.id,j.taskHash,true,connect));
 const plan=inbox.returnPlan(chatgpt,project.id,j.id);assert.equal(plan.arguments.channel_id,'C1');assert.equal(plan.arguments.thread_ts,j.source.thread);assert.equal(plan.arguments.reply_broadcast,false);
 // Fake native Slack transport/readback. This does not call Slack or a model.
 const sent={workspace:plan.workspace,channel:plan.arguments.channel_id,thread:plan.arguments.thread_ts,message:(Date.now()/1000+2).toFixed(6),text:plan.arguments.message};
 assert.throws(()=>inbox.returnPlan(chatgpt,project.id,j.id));assert.throws(()=>inbox.receipt(chatgpt,project.id,j.id,{...sent,channel:'C2'}));
 assert.equal(inbox.receipt(chatgpt,project.id,j.id,sent).delivery,'SENT');assert.equal(inbox.receipt(chatgpt,project.id,j.id,sent).delivery,'SENT');
 assert.equal(calls.filter(x=>x.method==='turn/start').length,1);
});

test('Avdey is an independent permitted initiator; cannot receive another chat’s job',async t=>{
 const f=fixture(t),j=f.inbox.propose(f.dot,f.project.id,f.proposal());
 assert.throws(()=>f.inbox.get(f.chatgpt,f.project.id,j.id));
 assert.equal((await f.inbox.launch(f.owner,f.project.id,j.id,j.taskHash,true,f.connect)).principal,f.dot.id);
 assert.ok(f.inbox.returnPlan(f.dot,f.project.id,j.id));
});

test('unknown source, altered/replayed message, expired message and expired approval never start Codex',async t=>{
 const f=fixture(t),p=f.proposal(),j=f.inbox.propose(f.chatgpt,f.project.id,p);
 assert.throws(()=>f.inbox.propose(f.chatgpt,f.project.id,{...p,input:[1]}));
 assert.throws(()=>f.inbox.propose(f.dot,f.project.id,p));
 assert.throws(()=>f.inbox.propose(f.chatgpt,f.project.id,{...f.proposal(1),source:{...p.source,channel:'C2'}}));
 f.advance(16*60000);assert.throws(()=>f.inbox.propose(f.chatgpt,f.project.id,{...p,source:{...p.source,message:(Number(p.source.message)-1).toFixed(6)}}));
 await assert.rejects(()=>f.inbox.launch(f.owner,f.project.id,j.id,j.taskHash,true,f.connect));assert.equal(f.calls.length,0);
});

test('stop then resume invalidates pending one-click approval',async t=>{
 const f=fixture(t),j=f.inbox.propose(f.chatgpt,f.project.id,f.proposal());f.b.stop(f.owner);f.b.resume(f.owner);
 await assert.rejects(()=>f.inbox.launch(f.owner,f.project.id,j.id,j.taskHash,true,f.connect));assert.equal(f.calls.length,0);
});

for(const failure of ['ackLost','foreign','wrongResult'])test(failure+' preserves unknown expense and never replays model or returns an unvalidated result',async t=>{
 const f=fixture(t),j=f.inbox.propose(f.chatgpt,f.project.id,f.proposal());f.set(failure==='wrongResult'?{result:'0'}:{[failure]:true});
 await assert.rejects(()=>f.inbox.launch(f.owner,f.project.id,j.id,j.taskHash,true,f.connect));
 assert.equal(f.inbox.get(f.chatgpt,f.project.id,j.id).state,'UNKNOWN');assert.throws(()=>f.inbox.returnPlan(f.chatgpt,f.project.id,j.id));
 const j2=f.inbox.propose(f.dot,f.project.id,f.proposal(1));await assert.rejects(()=>f.inbox.launch(f.owner,f.project.id,j2.id,j2.taskHash,true,f.connect));
 assert.equal(f.calls.filter(x=>x.method==='turn/start').length,1);assert.equal(f.b.status(f.owner).attempts[0].costMicros,null);
});

for(const mode of ['active','apiKey','quota','unsafeConfig'])test(mode+' blocks before any model turn',async t=>{
 const f=fixture(t),j=f.inbox.propose(f.chatgpt,f.project.id,f.proposal());f.set(mode==='active'?{active:true}:mode==='apiKey'?{account:'apiKey'}:mode==='unsafeConfig'?{unsafeConfig:true}:{used:100});
 await assert.rejects(()=>f.inbox.launch(f.owner,f.project.id,j.id,j.taskHash,true,f.connect));assert.equal(f.calls.filter(x=>x.method==='turn/start').length,0);
});

test('concurrent jobs cannot share a Codex chat; emergency stop interrupts only the exact running turn',async t=>{
 const f=fixture(t),a=f.inbox.propose(f.chatgpt,f.project.id,f.proposal()),b=f.inbox.propose(f.dot,f.project.id,f.proposal(1));f.set({hold:true});
 const running=f.inbox.launch(f.owner,f.project.id,a.id,a.taskHash,true,f.connect);const rejected=assert.rejects(running);
 const deadline=Date.now()+3000;while(!f.calls.some(x=>x.method==='turn/start')&&Date.now()<deadline)await new Promise(r=>setTimeout(r,2));assert.ok(f.calls.some(x=>x.method==='turn/start'));
 await assert.rejects(()=>f.inbox.launch(f.owner,f.project.id,b.id,b.taskHash,true,f.connect));
 f.b.stop(f.owner);await rejected;
 const interrupt=f.calls.find(x=>x.method==='turn/interrupt');assert.deepEqual(interrupt?.params,{threadId:'exact-chat',turnId:'exact-turn'});
 assert.equal(f.calls.filter(x=>x.method==='turn/start').length,1);assert.equal(f.inbox.get(f.chatgpt,f.project.id,a.id).state,'UNKNOWN');
});

test('next separately confirmed task resumes the saved exact chat without starting another chat',async t=>{
 const f=fixture(t),a=f.inbox.propose(f.chatgpt,f.project.id,f.proposal());await f.inbox.launch(f.owner,f.project.id,a.id,a.taskHash,true,f.connect);
 const b=f.inbox.propose(f.dot,f.project.id,f.proposal(1));await f.inbox.launch(f.owner,f.project.id,b.id,b.taskHash,true,f.connect);
 assert.equal(f.calls.filter(x=>x.method==='thread/start').length,1);assert.equal(f.calls.filter(x=>x.method==='thread/resume').length,1);
});

test('HTTP owner button uses the same guarded launch route; no owner authority for an agent',async t=>{
 const {startServer}=await import('../src/server.ts');const f=fixture(t),j=f.inbox.propose(f.chatgpt,f.project.id,f.proposal());
 const server=await startServer(f.b,{connectCodex:f.connect});
 // Close server before fixture cleanup closes SQLite.
 const request=async(token:string)=>{const res=await fetch(server.url+'/api/rpc',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},body:JSON.stringify({method:'execution.launch',params:{projectId:f.project.id,jobId:j.id,expectedHash:j.taskHash,confirmed:true}})});return {status:res.status,data:await res.json()};};
 try{const unauthorized=f.b.issueActor(f.owner,{agent:'dot',projects:[f.project.id],scopes:['submit','receive']});assert.equal((await request(unauthorized.token)).status,403);
 const first=await request(readFileSync(join(f.b.dir,'owner.token'),'utf8'));assert.equal(first.status,200);assert.equal(first.data.result.state,'COMPLETED');
 assert.notEqual((await request(readFileSync(join(f.b.dir,'owner.token'),'utf8'))).status,200);assert.equal(f.calls.filter(x=>x.method==='turn/start').length,1);
 }finally{await server.close();}
});

test('result and uncertain delivery survive reopening the database without another execution',async t=>{
 const f=fixture(t),j=f.inbox.propose(f.chatgpt,f.project.id,f.proposal());await f.inbox.launch(f.owner,f.project.id,j.id,j.taskHash,true,f.connect);f.inbox.returnPlan(f.chatgpt,f.project.id,j.id);
 const reopened=new Bridge(f.b.dir);try{const inbox=new ExecutionInbox(reopened);assert.equal(inbox.get(f.chatgpt,f.project.id,j.id).delivery,'UNKNOWN');assert.throws(()=>inbox.returnPlan(f.chatgpt,f.project.id,j.id));await assert.rejects(()=>inbox.launch(f.owner,f.project.id,j.id,j.taskHash,true,f.connect));assert.equal(f.calls.filter(x=>x.method==='turn/start').length,1);}finally{reopened.close();}
});

test('revoking source permission blocks a previously proposed launch',async t=>{
 const f=fixture(t),j=f.inbox.propose(f.chatgpt,f.project.id,f.proposal());f.b.revokeActor(f.owner,f.chatgpt.id);
 await assert.rejects(()=>f.inbox.launch(f.owner,f.project.id,j.id,j.taskHash,true,f.connect));assert.equal(f.calls.length,0);
});

test('missing pilot marker fails closed with a durable FAILED job even before launcher schema exists',async t=>{
 const f=fixture(t),j=f.inbox.propose(f.chatgpt,f.project.id,f.proposal());rmSync(join(f.project.root,'BRIDGE-SYNTHETIC-PILOT.json'));
 await assert.rejects(()=>f.inbox.launch(f.owner,f.project.id,j.id,j.taskHash,true,f.connect),/синтетический/);
 assert.equal(f.inbox.get(f.chatgpt,f.project.id,j.id).state,'FAILED');assert.equal(f.calls.length,0);
});

test('collecting a result during final process cleanup cannot reset an already-issued return plan',async t=>{
 const f=fixture(t),j=f.inbox.propose(f.chatgpt,f.project.id,f.proposal());let collected=false;
 const connect=async(home:string,root:string)=>{const peer=await f.connect(home,root);return {...peer,close:async()=>{if(!collected&&f.b.task(f.owner,f.project.id,j.taskId).state==='completed'){collected=true;f.inbox.returnPlan(f.chatgpt,f.project.id,j.id);}await peer.close();}};};
 const completed=await f.inbox.launch(f.owner,f.project.id,j.id,j.taskHash,true,connect);assert.equal(collected,true);assert.equal(completed.state,'COMPLETED');assert.equal(completed.delivery,'UNKNOWN');assert.throws(()=>f.inbox.returnPlan(f.chatgpt,f.project.id,j.id));assert.equal(f.calls.filter(c=>c.method==='turn/start').length,1);
});

test('first turn never disconnects or resumes an unmaterialized empty chat; later jobs still resume exactly',async t=>{
 const f=fixture(t),j=f.inbox.propose(f.chatgpt,f.project.id,f.proposal());let connections=0,closes=0;
 const connect=async(home:string,root:string)=>{connections++;const peer=await f.connect(home,root);return {...peer,close:async()=>{closes++;await peer.close();},request:async(method:string,params?:unknown)=>{if(method==='turn/start'){assert.equal(connections,1,'No reconnect before the first turn');assert.equal(closes,0,'Empty chat must remain loaded');}if(method==='thread/read'||method==='thread/resume')throw Error('Empty chat is not persisted before its first turn');return peer.request(method,params);}};};
 await f.inbox.launch(f.owner,f.project.id,j.id,j.taskHash,true,connect);assert.equal(closes,1);assert.equal(f.calls.filter(x=>x.method==='turn/start').length,1);
});

test('pre-turn failure retains a safe diagnostic and removes only the newly created empty binding',async t=>{
 const f=fixture(t),j=f.inbox.propose(f.chatgpt,f.project.id,f.proposal());
 // Simulate a local grant failure after thread creation, without permitting a model request.
 const original=f.b.approve.bind(f.b);f.b.approve=()=>{throw Object.assign(new Error('private details must not enter UI'),{code:'TEST'});};
 await assert.rejects(()=>f.inbox.launch(f.owner,f.project.id,j.id,j.taskHash,true,f.connect));f.b.approve=original;
 const failed=f.inbox.get(f.chatgpt,f.project.id,j.id);assert.equal(failed.error?.stage,'grant');assert.equal(failed.error?.modelStarted,false);assert.doesNotMatch(JSON.stringify(failed),/private details/);
 const {existsSync}=await import('node:fs');assert.equal(existsSync(join(f.b.dir,'app-server',f.project.id,'thread.json')),false);assert.equal(f.calls.filter(x=>x.method==='turn/start').length,0);
});
