import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Bridge} from '../src/core.ts';
import {installCodex} from '../src/connect.ts';
import {mcpClient} from './helpers/mcp.ts';

test('actual stdio processes isolate chats and recover a lost delivery without task replay',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'bridge-mcp-session-review-')),root=join(dir,'project');mkdirSync(root);const b=new Bridge(join(dir,'state')),owner=b.authenticate(readFileSync(join(b.dir,'owner.token'),'utf8')),c=installCodex(b,owner,root);
 const one=mcpClient(b.dir,c.tokenFile,c.projectId,'chat-a'),two=mcpClient(b.dir,c.tokenFile,c.projectId,'chat-b'),clients=[one,two];
 t.after(async()=>{for(const x of clients)await x.close();b.close();rmSync(dir,{recursive:true,force:true});});
 const call=async(client:typeof one,name:string,args:unknown={})=>{const r=await client.tool(name,args);assert.equal(r.error,false,JSON.stringify(r.value));return r.value;};
 const first=await call(one,'bridge_session'),other=await call(two,'bridge_session');assert.notEqual(first.sessionActor,other.sessionActor);
 const args={title:'Actual transport fixture',messageId:'transport-once',input:[4,9,2],execution:'session'};
 const task=await call(one,'bridge_submit_task',args);b.approve(owner,c.projectId,task.id);
 assert.equal((await two.tool('bridge_claim_task',{taskId:task.id})).value.code,'EXECUTOR_SESSION');
 const claimed=await call(one,'bridge_claim_task',{taskId:task.id});
 const result={attemptId:claimed.attempt.id,fence:claimed.attempt.fence,value:'15',reportedModel:'gpt-6.2-sol'};
 assert.equal((await two.tool('bridge_complete_task',result)).value.code,'ATTEMPT_ACCESS');await call(one,'bridge_complete_task',result);
 const delivery=b.db.prepare('SELECT id FROM deliveries WHERE task_id=?').get(task.id)!;
 assert.equal((await two.tool('bridge_ack_result',{deliveryId:delivery.id})).value.code,'DELIVERY_SESSION');
 await one.close();const restored=mcpClient(b.dir,c.tokenFile,c.projectId,'chat-a');clients.push(restored);
 await call(restored,'bridge_resume_session',first.recovery);const reply=await call(restored,'bridge_await_result');assert.equal(reply.results[0].result.value,'15');
 await call(restored,'bridge_ack_result',{deliveryId:reply.results[0].id});const replay=await call(restored,'bridge_submit_task',args);assert.equal(replay.id,task.id);assert.equal(b.status(owner).attempts.length,1);
});

test('one transport rejects host thread changes and recovery requires the original host context',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'bridge-mcp-host-review-')),root=join(dir,'project');mkdirSync(root);const b=new Bridge(join(dir,'state')),owner=b.authenticate(readFileSync(join(b.dir,'owner.token'),'utf8')),c=installCodex(b,owner,root),one=mcpClient(b.dir,c.tokenFile,c.projectId,'chat-a'),two=mcpClient(b.dir,c.tokenFile,c.projectId,'chat-b');
 t.after(async()=>{await one.close();await two.close();b.close();rmSync(dir,{recursive:true,force:true});});
 const original=await one.tool('bridge_session');assert.equal(original.error,false);
 const changed=await one.tool('bridge_status',{},'chat-b');assert.equal(changed.value.code,'SESSION_HOST');
 await one.close();const stolen=await two.tool('bridge_resume_session',original.value.recovery);assert.equal(stolen.value.code,'SESSION_HOST');
});

test('existing MCP consultation tools collect a correlated native-history reply and retain it after reconnect',async t=>{
 const {Consultations}=await import('../src/consultations.ts');const dir=mkdtempSync(join(tmpdir(),'bridge-mcp-return-')),root=join(dir,'project');mkdirSync(root);const b=new Bridge(join(dir,'state')),owner=b.authenticate(readFileSync(join(b.dir,'owner.token'),'utf8')),installed=installCodex(b,owner,root),api=new Consultations(b);
 api.configure(owner,installed.projectId,{categories:['architecture']});api.bind(owner,installed.projectId,{agent:'chatgpt',kind:'host-tools',label:'Synthetic GPT',threadId:'gpt'});
 const client=mcpClient(b.dir,installed.tokenFile,installed.projectId,'origin'),clients=[client];t.after(async()=>{for(const c of clients)await c.close();b.close();rmSync(dir,{recursive:true,force:true});});
 const session=await client.tool('bridge_session');const request=await client.tool('bridge_consult',{message:'Ask for a safe opinion'});assert.equal(request.error,false);const id=request.value.id;
 const plan=await client.tool('bridge_dispatch_consultation',{consultationId:id});assert.equal(plan.value.collect.arguments.turnLimit,10);
 await client.tool('bridge_confirm_dispatch',{consultationId:id,evidence:'Synthetic host accepted once'});
 const observation={thread:{id:'gpt'},turns:[{id:'turn',status:'completed',completedAt:Date.now()/1000+1,items:[{id:'answer',type:'agentMessage',text:JSON.stringify({bridge_reply_to:id,answer:'Keep correlation and return here.'})}]}]};
 const received=await client.tool('bridge_receive_consultation',{consultationId:id,observation});assert.equal(received.error,false);assert.equal(received.value.state,'COMPLETED');
 await client.close();const restored=mcpClient(b.dir,installed.tokenFile,installed.projectId,'origin');clients.push(restored);assert.equal((await restored.tool('bridge_resume_session',session.value.recovery)).error,false);
 const stored=await restored.tool('bridge_consultation',{consultationId:id});assert.equal(stored.value.reply,'Keep correlation and return here.');assert.equal((await restored.tool('bridge_dispatch_consultation',{consultationId:id})).value.code,'CONSULTATION_STATE');assert.equal(b.status(owner).attempts.length,0);
});
