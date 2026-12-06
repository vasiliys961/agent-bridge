import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,readFileSync,rmSync,writeFileSync,symlinkSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {Bridge} from '../src/core.ts';
import {BridgeError} from '../src/domain.ts';
import {Consultations} from '../src/consultations.ts';
import {projectContext} from '../src/context.ts';

const code=(s:string)=>(e:unknown)=>e instanceof BridgeError&&e.code===s;
function fixture(t:test.TestContext){
 const dir=mkdtempSync(join(tmpdir(),'bridge-consultation-')),root=join(dir,'project');mkdirSync(root);writeFileSync(join(root,'README.md'),'Synthetic project context');
 const b=new Bridge(join(dir,'state')),owner=b.authenticate(readFileSync(join(b.dir,'owner.token'),'utf8')),p=b.registerProject(owner,{name:'Independent synthetic project',root}),key=b.issueActor(owner,{agent:'codex',projects:[p.id],scopes:['connect'],sessionScopes:['submit','receive','context']}),actor=b.openTransport(b.authenticate(key.token)).principal,c=new Consultations(b);
 t.after(()=>{b.close();rmSync(dir,{recursive:true,force:true});});return {dir,root,b,owner,p,actor,c};
}
test('preauthorized safe consultations use natural questions and a finite registered native-host plan',t=>{
 const f=fixture(t),question={message:'Обсуди с ChatGPT безопасное восстановление результата',category:'architecture'};
 assert.throws(()=>f.c.create(f.actor,f.p.id,question),code('CONSULTATION_APPROVAL'));
 f.c.configure(f.owner,f.p.id,{categories:['architecture']});f.c.bind(f.owner,f.p.id,{agent:'chatgpt',kind:'host-tools',label:'Synthetic GPT chat',threadId:'synthetic-gpt-thread'});
 const request=f.c.create(f.actor,f.p.id,question);assert.equal(request.to,'chatgpt');assert.equal(f.c.create(f.actor,f.p.id,question).id,request.id);
 const plan=f.c.begin(f.actor,f.p.id,request.id);assert.equal(plan.dispatch.tool,'mcp__codex_app__send_message_to_thread');assert.equal(plan.preflight.arguments.threadId,'synthetic-gpt-thread');assert.match(plan.dispatch.arguments.prompt,/grants NO code changes/);
 assert.throws(()=>f.c.begin(f.actor,f.p.id,request.id),code('CONSULTATION_STATE'));f.c.receipt(f.actor,f.p.id,request.id,{evidence:'Synthetic native host accepted message; no live model call'});
 assert.throws(()=>f.c.reply(f.actor,f.p.id,request.id,{threadId:'other-thread',bridge_reply_to:request.id,answer:'spoof',evidence:'wrong'}),code('CONSULTATION_REPLY'));
 const result=f.c.reply(f.actor,f.p.id,request.id,{threadId:'synthetic-gpt-thread',bridge_reply_to:request.id,answer:'Сохранить привязку и исключить повтор.',evidence:'Synthetic contract response; not a real ChatGPT run'});assert.equal(result.costMicros,null);assert.equal(result.state,'COMPLETED');assert.equal(f.b.status(f.owner).attempts.length,0);
});
test('unavailable Dot is blocked honestly and no paid, Composer or unsupported category is routed',t=>{
 const f=fixture(t);f.c.configure(f.owner,f.p.id,{categories:['research']});f.c.bind(f.owner,f.p.id,{agent:'dot',kind:'unavailable',label:'Avdey',reason:'No connected native Dot adapter'});
 const r=f.c.create(f.actor,f.p.id,{to:'dot',category:'research',message:'Подготовить исследование'});assert.equal(r.state,'BLOCKED');assert.throws(()=>f.c.begin(f.actor,f.p.id,r.id),code('CONSULTATION_STATE'));
 for(const to of ['composer','grok','claude','gemini'])assert.throws(()=>f.c.create(f.actor,f.p.id,{to,category:'research',message:'No paid route'}),code('CONSULTATION_AGENT'));
 assert.throws(()=>f.c.create(f.actor,f.p.id,{to:'codex',category:'deploy',message:'Deploy code'}),code('CONSULTATION_APPROVAL'));
 assert.throws(()=>f.c.bind(f.owner,f.p.id,{agent:'dot',kind:'host-tools',label:'fake adapter',threadId:'fake'}),code('DOT_ADAPTER'));
});
test('consultation origin, permission revocation and route snapshot prevent cross-chat dispatch',t=>{
 const f=fixture(t);f.c.configure(f.owner,f.p.id,{categories:['architecture']});f.c.bind(f.owner,f.p.id,{agent:'chatgpt',kind:'host-tools',label:'GPT',threadId:'gpt-1'});
 const r=f.c.create(f.actor,f.p.id,{message:'Question'}),other=f.b.issueActor(f.owner,{agent:'codex',projects:[f.p.id],scopes:['submit','receive']});assert.throws(()=>f.c.get(f.b.authenticate(other.token),f.p.id,r.id),code('CONSULTATION_SESSION'));
 f.c.configure(f.owner,f.p.id,{categories:[]});assert.throws(()=>f.c.begin(f.actor,f.p.id,r.id),code('CONSULTATION_APPROVAL'));
 f.c.configure(f.owner,f.p.id,{categories:['architecture']});f.c.bind(f.owner,f.p.id,{agent:'chatgpt',kind:'host-tools',label:'GPT changed',threadId:'gpt-2'});assert.throws(()=>f.c.begin(f.actor,f.p.id,r.id),code('STALE_ROUTE'));
});
test('consultations cannot loop, silently change a replay, or start while emergency stop is set',t=>{
 const f=fixture(t);f.c.configure(f.owner,f.p.id,{categories:['architecture'],maxHops:0});f.c.bind(f.owner,f.p.id,{agent:'chatgpt',kind:'host-tools',label:'GPT',threadId:'gpt'});
 const r=f.c.create(f.actor,f.p.id,{message:'Question',messageId:'same'});assert.throws(()=>f.c.create(f.actor,f.p.id,{message:'Changed',messageId:'same'}),code('REPLAY_CONFLICT'));
 assert.throws(()=>f.c.create(f.actor,f.p.id,{message:'Follow up',parentId:r.id}),code('CONSULTATION_LOOP'));
 f.c.begin(f.actor,f.p.id,r.id);f.c.reply(f.actor,f.p.id,r.id,{threadId:'gpt',bridge_reply_to:r.id,answer:'Synthetic answer',evidence:'contract'});assert.throws(()=>f.c.create(f.actor,f.p.id,{message:'Follow up',parentId:r.id}),code('HOP_LIMIT'));
 f.b.stop(f.owner);assert.throws(()=>f.c.create(f.actor,f.p.id,{message:'Blocked'}),code('STOPPED'));
});
test('project context is separately scoped, bounded, source-only and cannot follow a symlink outside',t=>{
 const f=fixture(t),context=projectContext(f.b,f.actor,f.p.id,['README.md']);assert.equal(context.readOnly,true);assert.equal(context.files[0].content,'Synthetic project context');
 const other=f.b.issueActor(f.owner,{agent:'codex',projects:[f.p.id],scopes:['memory']});assert.throws(()=>projectContext(f.b,f.b.authenticate(other.token),f.p.id),code('PROJECT_ACCESS'));
 writeFileSync(join(f.dir,'outside.md'),'outside');mkdirSync(join(f.root,'docs'));symlinkSync(join(f.dir,'outside.md'),join(f.root,'docs/outside.md'));assert.throws(()=>projectContext(f.b,f.actor,f.p.id,['docs/outside.md']),code('PATH'));
 for(const name of ['.env','.codex/config.toml','../outside.md'])assert.throws(()=>projectContext(f.b,f.actor,f.p.id,[name]),code('CONTEXT_PATH'));
 writeFileSync(join(f.root,'README.md'),'x'.repeat(32001));assert.throws(()=>projectContext(f.b,f.actor,f.p.id,['README.md']),code('CONTEXT_SIZE'));
});
function observedReply(threadId:string,id:string,answer:string,createdAt:number){
 return {thread:{id:threadId,preview:'Preview is not an answer'},page:{hasMore:false},turns:[{id:'native-turn',status:'completed',error:null,completedAt:createdAt/1000+1,items:[{type:'agentMessage',id:'native-answer',text:JSON.stringify({bridge_reply_to:id,answer}).replace('bridge_reply_to','bridge\\_reply\\_to')}]}]};
}
function waiting(f:ReturnType<typeof fixture>){f.c.configure(f.owner,f.p.id,{categories:['architecture']});f.c.bind(f.owner,f.p.id,{agent:'chatgpt',kind:'host-tools',label:'Synthetic GPT',threadId:'gpt'});const r=f.c.create(f.actor,f.p.id,{message:'Consult safely'});f.c.begin(f.actor,f.p.id,r.id);f.c.receipt(f.actor,f.p.id,r.id,{evidence:'Synthetic host receipt, no real model'});return r;}
test('collection finds an older correlated assistant reply with Markdown-escaped JSON despite later user activity',t=>{
 const f=fixture(t),r=waiting(f),history=observedReply('gpt',r.id,'Use exact correlation, not the last message.',r.createdAt);
 history.turns.unshift({id:'newer-owner-turn',status:'completed',error:null,completedAt:r.createdAt/1000+2,items:[{type:'userMessage',id:'user',text:'An unrelated newer message'}]});
 const result=f.c.reply(f.actor,f.p.id,r.id,{observation:{content:[{type:'text',text:JSON.stringify(history)}]}});assert.equal(result.state,'COMPLETED');assert.equal(result.answer,'Use exact correlation, not the last message.');
 assert.match(String(result.evidence),/native-answer/);assert.equal(f.b.status(f.owner).attempts.length,0);
 const duplicate=f.c.reply(f.actor,f.p.id,r.id,{observation:history});assert.equal(duplicate.duplicate,true);
 assert.throws(()=>f.c.reply(f.actor,f.p.id,r.id,{observation:observedReply('gpt',r.id,'Replaced answer',r.createdAt)}),code('CONSULTATION_REPLY'));
});
test('echoed user JSON, pending turns and old results never complete a consultation or trigger resend',t=>{
 const f=fixture(t),r=waiting(f),h=observedReply('gpt',r.id,'Do not accept this',r.createdAt);
 const timeout=f.c.reply(f.actor,f.p.id,r.id,{observation:{isError:true,content:[{type:'text',text:'ChatGPT conversation load timed out'}]}});assert.equal(timeout.state,'WAITING');assert.equal(timeout.resend,false);
 h.turns[0].items[0].type='userMessage';const echoed=f.c.reply(f.actor,f.p.id,r.id,{observation:h});assert.equal(echoed.state,'WAITING');assert.equal(echoed.matched,false);assert.equal(echoed.resend,false);
 h.turns[0].items[0].type='agentMessage';h.turns[0].status='inProgress';assert.equal(f.c.reply(f.actor,f.p.id,r.id,{observation:h}).state,'WAITING');
 h.turns[0].status='completed';h.turns[0].completedAt=r.createdAt/1000-1;assert.equal(f.c.reply(f.actor,f.p.id,r.id,{observation:h}).state,'WAITING');
 assert.throws(()=>f.c.reply(f.actor,f.p.id,r.id,{observation:observedReply('another-thread',r.id,'Wrong source',r.createdAt)}),code('CONSULTATION_REPLY'));
 assert.throws(()=>f.c.begin(f.actor,f.p.id,r.id),code('CONSULTATION_STATE'));assert.equal(f.c.status(f.actor,f.p.id,r.id).collect?.arguments.turnLimit,10);
});
