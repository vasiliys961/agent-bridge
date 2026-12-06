import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,readFileSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {Bridge} from '../src/core.ts';
import {BridgeError} from '../src/domain.ts';

const code=(s:string)=>(e:unknown)=>e instanceof BridgeError&&e.code===s;
function fixture(t:test.TestContext){
 const dir=mkdtempSync(join(tmpdir(),'bridge-session-review-')),root=join(dir,'project');mkdirSync(root);let now=Date.now();
 const b=new Bridge(join(dir,'state'),{clock:()=>now}),owner=b.authenticate(readFileSync(join(b.dir,'owner.token'),'utf8')),project=b.registerProject(owner,{name:'Synthetic session review',root});
 const issued=b.issueActor(owner,{agent:'codex',profile:'codex-medium',projects:[project.id],scopes:['connect'],sessionScopes:['submit','execute','memory','receive']}),bootstrap=b.authenticate(issued.token);
 t.after(()=>{b.close();rmSync(dir,{recursive:true,force:true});});return {b,owner,project,bootstrap,advance:(ms:number)=>{now+=ms;}};
}
function running(f:ReturnType<typeof fixture>,p:ReturnType<Bridge['openTransport']>['principal']){
 const s=f.b.registerSession(p,f.project.id,'Original chat'),task=f.b.createTask(p,f.project.id,{title:'Synthetic sum',messageId:'sum-once',sessionId:s.id,input:[4,9,2],execution:'session'});
 f.b.approve(f.owner,f.project.id,task.id);const a=f.b.claimTask(p,f.project.id,task.id);f.b.transition(p,f.project.id,a.id,a.fence,'LAUNCHING');f.b.transition(p,f.project.id,a.id,a.fence,'RUNNING');return {s,task,a};
}
test('two chats using one project bootstrap cannot steal claims, results or delivery ACKs',t=>{
 const f=fixture(t),one=f.b.openTransport(f.bootstrap),two=f.b.openTransport(f.bootstrap),r=running(f,one.principal);assert.notEqual(one.principal.id,two.principal.id);
 assert.throws(()=>f.b.claimTask(f.bootstrap,f.project.id,r.task.id),code('PROJECT_ACCESS'));
 // Test another valid grant before it is consumed by its exact executor.
 const sid=f.b.registerSession(one.principal,f.project.id,'original'),other=f.b.createTask(one.principal,f.project.id,{title:'second',messageId:'second',sessionId:sid.id,execution:'session'});f.b.approve(f.owner,f.project.id,other.id);
 assert.throws(()=>f.b.claimTask(two.principal,f.project.id,other.id),code('EXECUTOR_SESSION'));
 assert.throws(()=>f.b.completeSessionAttempt(two.principal,f.project.id,r.a.id,r.a.fence,'15','gpt-6.2-sol'),code('ATTEMPT_ACCESS'));
 f.b.completeSessionAttempt(one.principal,f.project.id,r.a.id,r.a.fence,'15','gpt-6.2-sol');const delivery=f.b.deliveries(one.principal,f.project.id,r.s.id)[0],secondSid=f.b.registerSession(two.principal,f.project.id,'other chat');
 assert.deepEqual(f.b.deliveries(two.principal,f.project.id,secondSid.id),[]);assert.throws(()=>f.b.acknowledgeDelivery(two.principal,f.project.id,secondSid.id,String(delivery.id)),code('DELIVERY_SESSION'));
 assert.throws(()=>f.b.resumeTransport(f.bootstrap,one.recovery.sessionActor,two.recovery.resumeToken),code('SESSION_RESUME'));
});
test('recovery keeps the original delivery and message idempotency, rotates its capability and fences old connections',t=>{
 const f=fixture(t),one=f.b.openTransport(f.bootstrap),r=running(f,one.principal);
 f.b.completeSessionAttempt(one.principal,f.project.id,r.a.id,r.a.fence,'15','gpt-6.2-sol');assert.throws(()=>f.b.resumeTransport(f.bootstrap,one.recovery.sessionActor,one.recovery.resumeToken),code('SESSION_ACTIVE'));
 f.b.closeTransport(one.principal);const restored=f.b.resumeTransport(f.bootstrap,one.recovery.sessionActor,one.recovery.resumeToken);
 assert.equal(restored.principal.id,one.principal.id);assert.notEqual(restored.recovery.resumeToken,one.recovery.resumeToken);assert.throws(()=>f.b.assertCredential(one.principal),code('SESSION_FENCED'));
 assert.throws(()=>f.b.resumeTransport(f.bootstrap,one.recovery.sessionActor,one.recovery.resumeToken),code('SESSION_RESUME'));
 const sid=f.b.registerSession(restored.principal,f.project.id,'reconnected');assert.equal(sid.id,r.s.id);
 const d=f.b.deliveries(restored.principal,f.project.id,sid.id)[0];assert.equal(d.result?.value,'15');f.b.acknowledgeDelivery(restored.principal,f.project.id,sid.id,String(d.id));
 const replay=f.b.createTask(restored.principal,f.project.id,{title:'Synthetic sum',messageId:'sum-once',sessionId:sid.id,input:[4,9,2],execution:'session'});assert.equal(replay.id,r.task.id);assert.equal(f.b.status(f.owner).attempts.length,1);
});
test('crashed transport recovery uses an expiring connection lease and never resets execution fencing',t=>{
 const f=fixture(t),one=f.b.openTransport(f.bootstrap),r=running(f,one.principal);f.advance(31000);f.b.recover();
 const restored=f.b.resumeTransport(f.bootstrap,one.recovery.sessionActor,one.recovery.resumeToken);assert.throws(()=>f.b.heartbeat(one.principal,f.project.id,r.a.id,r.a.fence),code('SESSION_FENCED'));
 assert.throws(()=>f.b.heartbeat(restored.principal,f.project.id,r.a.id,r.a.fence),code('ATTEMPT_BLOCKED'));assert.equal(f.b.task(f.owner,f.project.id,r.task.id).state,'uncertain');assert.equal(f.b.status(f.owner).attempts.length,1);
});
test('owner can reassign a retained result inside the same project without re-executing it',t=>{
 const f=fixture(t),one=f.b.openTransport(f.bootstrap),two=f.b.openTransport(f.bootstrap),r=running(f,one.principal);f.b.completeSessionAttempt(one.principal,f.project.id,r.a.id,r.a.fence,'15','gpt-6.2-sol');
 const old=f.b.deliveries(one.principal,f.project.id,r.s.id)[0],target=f.b.registerSession(two.principal,f.project.id,'owner-selected recipient');
 assert.throws(()=>f.b.ownerSessions(two.principal,f.project.id),code('OWNER_REQUIRED'));assert.ok(f.b.ownerSessions(f.owner,f.project.id).some(s=>s.id===target.id&&s.label==='owner-selected recipient'));
 assert.throws(()=>f.b.reassignDelivery(two.principal,f.project.id,r.task.id,target.id,'not owner'),code('OWNER_REQUIRED'));
 f.b.reassignDelivery(f.owner,f.project.id,r.task.id,target.id,'Owner verified replacement recipient');assert.throws(()=>f.b.acknowledgeDelivery(one.principal,f.project.id,r.s.id,String(old.id)),code('DELIVERY_SESSION'));
 const next=f.b.deliveries(two.principal,f.project.id,target.id)[0];assert.equal(next.result?.value,'15');assert.notEqual(next.id,old.id);assert.equal(f.b.status(f.owner).attempts.length,1);
});
test('cancelled native execution preserves unknown cost; PREPARED is known not launched',t=>{
 const f=fixture(t),one=f.b.openTransport(f.bootstrap),r=running(f,one.principal);f.b.cancel(f.owner,f.project.id,r.task.id);f.b.acknowledgeCancellation(one.principal,f.project.id,r.a.id,r.a.fence);assert.equal(f.b.status(f.owner).attempts[0].costMicros,null);
 const task=f.b.createTask(one.principal,f.project.id,{title:'Never started',messageId:'prepared-only',sessionId:r.s.id,execution:'session'});f.b.approve(f.owner,f.project.id,task.id);f.b.claimTask(one.principal,f.project.id,task.id);f.b.cancel(f.owner,f.project.id,task.id);assert.equal(f.b.status(f.owner).attempts[1].costMicros,0);
});
test('owner reconciliation cannot turn an unknown native charge into zero',t=>{
 const f=fixture(t),one=f.b.openTransport(f.bootstrap),r=running(f,one.principal);f.advance(31000);f.b.recover();
 assert.throws(()=>f.b.reconcile(f.owner,f.project.id,r.a.id,{evidence:'Owner checked interrupted native session',costMicros:0}),code('BILLING'));
 f.b.reconcile(f.owner,f.project.id,r.a.id,{evidence:'Owner checked interruption; provider charge is unavailable',costMicros:null});
 assert.equal(f.b.status(f.owner).attempts[0].costMicros,null);assert.equal(f.b.status(f.owner).attempts.length,1);
});
test('project membership and receipt access do not grant memory reading',t=>{
 const f=fixture(t),key=f.b.issueActor(f.owner,{agent:'chatgpt',projects:[f.project.id],scopes:['receive']}),reader=f.b.authenticate(key.token);assert.throws(()=>f.b.memory(reader,f.project.id),code('PROJECT_ACCESS'));
 const permitted=f.b.issueActor(f.owner,{agent:'chatgpt',projects:[f.project.id],scopes:['memory']});assert.deepEqual(f.b.memory(f.b.authenticate(permitted.token),f.project.id).notes,[]);
});
