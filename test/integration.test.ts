import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,readFileSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawn} from 'node:child_process';
import {createInterface} from 'node:readline';
import {once} from 'node:events';
import {request as httpRequest} from 'node:http';
import {Bridge} from '../src/core.ts';
import {startServer} from '../src/server.ts';
import {runOnce} from '../src/runner.ts';

test('HTTP auth, origin, execution, validation and session receipt form a complete local flow',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'bridge-http-')),root=join(dir,'project');mkdirSync(root);
 const b=new Bridge(join(dir,'state')),token=readFileSync(join(dir,'state/owner.token'),'utf8'),owner=b.authenticate(token),project=b.registerProject(owner,{name:'Synthetic',root});
 const server=await startServer(b,{durationSeconds:20});t.after(async()=>{await server.close();b.close();rmSync(dir,{recursive:true,force:true});});
 const request=async(method:string,params:unknown={},overrides:Record<string,string>={})=>fetch(server.url+'/api/rpc',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token,...overrides},body:JSON.stringify({method,params})});
 assert.equal((await request('status',{}, {Authorization:'Bearer wrong'})).status,401);
 assert.equal((await request('status',{}, {Origin:'https://evil.example'})).status,403);
 const hostileHostStatus=await new Promise<number>((resolve,reject)=>{const req=httpRequest(server.url+'/api/rpc',{method:'POST',headers:{Host:'evil.example','Content-Type':'application/json',Authorization:'Bearer '+token}},res=>{res.resume();res.on('end',()=>resolve(res.statusCode!));});req.on('error',reject);req.setTimeout(5000,()=>req.destroy(new Error('Host check timeout')));req.end(JSON.stringify({method:'status'}));});
 assert.equal(hostileHostStatus,403);
 assert.equal((await fetch(server.url+'/../owner.token')).status,404);
 const inboxPage=await fetch(server.url+'/?view=execution');assert.equal(inboxPage.status,200);assert.match(await inboxPage.text(),/task-form/);
 const html=await fetch(server.url);assert.match(html.headers.get('content-security-policy')!,/frame-ancestors 'none'/);assert.match(await html.text(),/Agent Bridge/);
 const call=async(method:string,params:unknown={})=>{const response=await request(method,params),data=await response.json();assert.equal(response.status,200,JSON.stringify(data));return data.result;};
 const session=await call('session.register',{projectId:project.id,label:'HTTP initiating session'});
 const task=await call('task.create',{projectId:project.id,title:'Sort fixture',operation:'sort',input:[9,-2,9,0],mode:'manual',profile:'codex-high',messageId:'http-1',sessionId:session.id});
 const result=await call('task.run',{projectId:project.id,taskId:task.id});assert.deepEqual(result.result.value,[-2,0,9,9]);assert.equal(result.task.state,'review');
 await call('task.validate',{projectId:project.id,taskId:task.id});
 const deliveries=await call('delivery.receive',{projectId:project.id,sessionId:session.id});assert.equal(deliveries.length,1);assert.equal(deliveries[0].status,'SENT');
 await call('delivery.ack',{projectId:project.id,sessionId:session.id,deliveryId:deliveries[0].id});
 assert.equal((await call('status')).attempts[0].state,'SUCCEEDED');
 assert.equal((await request('exec',{command:'touch /tmp/not-authorized'})).status,404);
});

test('MCP returns a result to the original tool session and requires explicit receipt',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'bridge-mcp-')),root=join(dir,'project');mkdirSync(root);
 const stateDir=join(dir,'state'),b=new Bridge(stateDir),owner=b.authenticate(readFileSync(join(stateDir,'owner.token'),'utf8')),project=b.registerProject(owner,{name:'MCP fixture',root});
 const issued=b.issueActor(owner,{agent:'chatgpt',projects:[project.id],scopes:['submit','memory','receive']});const tokenFile=join(dir,'actor.token');writeFileSync(tokenFile,issued.token,{mode:0o600});
 const child=spawn(process.execPath,['src/cli.ts','mcp','--state-dir',stateDir,'--token-file',tokenFile],{cwd:new URL('..',import.meta.url),stdio:['pipe','pipe','pipe']});
 const lines=createInterface({input:child.stdout}),requests=new Map<number,{resolve:(v:any)=>void;reject:(e:Error)=>void;timer:NodeJS.Timeout}>();let seq=0;
 const errors:string[]=[];child.stderr.on('data',v=>errors.push(v.toString()));
 lines.on('line',line=>{const r=JSON.parse(line),p=requests.get(r.id);if(p){clearTimeout(p.timer);requests.delete(r.id);p.resolve(r);}});
 const send=(method:string,params:unknown={})=>new Promise<any>((resolve,reject)=>{const id=++seq,timer=setTimeout(()=>{requests.delete(id);reject(new Error('MCP timeout: '+errors.join('')));},5000);requests.set(id,{resolve,reject,timer});child.stdin.write(JSON.stringify({jsonrpc:'2.0',id,method,params})+'\n');});
 t.after(async()=>{child.stdin.end();if(child.exitCode===null)await once(child,'exit');lines.close();b.close();rmSync(dir,{recursive:true,force:true});});
 const init=await send('initialize',{protocolVersion:'2025-06-18',capabilities:{},clientInfo:{name:'synthetic-test',version:'1'}});assert.equal(init.result.serverInfo.name,'agent-bridge-local');
 const call=async(name:string,args:unknown)=>{const r=await send('tools/call',{name,arguments:args});assert.equal(r.result.isError,undefined,JSON.stringify(r));return JSON.parse(r.result.content[0].text);};
 const task=await call('bridge_submit_task',{projectId:project.id,title:'MCP sum',messageId:'mcp-once',input:[4,5]});
 await runOnce(b,owner,project.id,task.id);b.validate(owner,project.id,task.id);
 const received=await call('bridge_await_result',{projectId:project.id,waitSeconds:0});assert.equal(received.state,'delivered');assert.equal(received.results[0].result.value,'9');assert.equal(received.results[0].status,'SENT');
 await call('bridge_ack_result',{projectId:project.id,deliveryId:received.results[0].id});
 assert.equal((await call('bridge_await_result',{projectId:project.id,waitSeconds:0})).state,'pending');
 const denied=await send('tools/call',{name:'task.approve',arguments:{projectId:project.id,taskId:task.id}});assert.equal(denied.result.isError,true);
});

test('a temporary server closes and cooperatively terminates its own in-flight task',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'bridge-shutdown-')),root=join(dir,'project');mkdirSync(root);const b=new Bridge(join(dir,'state')),token=readFileSync(join(dir,'state/owner.token'),'utf8'),owner=b.authenticate(token),project=b.registerProject(owner,{name:'shutdown',root});
 const session=b.registerSession(owner,project.id,'shutdown UI'),task=b.createTask(owner,project.id,{title:'bounded',messageId:'shutdown',sessionId:session.id,delayMs:1000});const server=await startServer(b,{durationSeconds:2});
 t.after(async()=>{await server.close();b.close();rmSync(dir,{recursive:true,force:true});});
 const request=fetch(server.url+'/api/rpc',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},body:JSON.stringify({method:'task.run',params:{projectId:project.id,taskId:task.id}})});
 while(!b.status(owner).attempts.length)await new Promise(r=>setTimeout(r,5));
 await server.close();await request.catch(()=>null);assert.equal(b.task(owner,project.id,task.id).state,'cancelled');assert.equal(server.server.listening,false);
});

test('foreground CLI start has no default deadline and authenticated stop ends it',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'bridge-manual-server-'));const child=spawn(process.execPath,['src/cli.ts','start','--state-dir',dir],{cwd:new URL('..',import.meta.url),stdio:['ignore','pipe','pipe']});let output='';child.stdout.on('data',x=>output+=x.toString());child.stderr.resume();
 t.after(async()=>{if(child.exitCode===null){child.kill('SIGTERM');await once(child,'exit');}rmSync(dir,{recursive:true,force:true});});
 const deadline=Date.now()+5000;while(!output.includes('until explicit stop')&&Date.now()<deadline)await new Promise(r=>setTimeout(r,20));
 assert.ok(output.includes('until explicit stop'),'CLI did not reach foreground-ready state');
 const stop=spawn(process.execPath,['src/cli.ts','stop','--state-dir',dir],{cwd:new URL('..',import.meta.url),stdio:['ignore','pipe','pipe']});stop.stdout.resume();stop.stderr.resume();const [stopped]=await once(stop,'exit');assert.equal(stopped,0);
 if(child.exitCode===null)await once(child,'exit');assert.equal(child.exitCode,0);
});

test('server.stop requires owner authentication; an ordinary actor cannot stop the control room',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'bridge-server-auth-')),root=join(dir,'project');mkdirSync(root);const b=new Bridge(join(dir,'state')),token=readFileSync(join(dir,'state/owner.token'),'utf8'),owner=b.authenticate(token),p=b.registerProject(owner,{name:'server auth',root}),actor=b.issueActor(owner,{agent:'codex',projects:[p.id],scopes:['receive']});const server=await startServer(b);
 t.after(async()=>{await server.close();b.close();rmSync(dir,{recursive:true,force:true});});const response=await fetch(server.url+'/api/rpc',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+actor.token},body:JSON.stringify({method:'server.stop'})});assert.equal(response.status,403);assert.equal(server.server.listening,true);
});

test('CLI restart replaces only its own server and duplicate start is rejected',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'bridge-restart-')),children:ReturnType<typeof spawn>[]=[];
 const launch=(command:string)=>{const c=spawn(process.execPath,['src/cli.ts',command,'--state-dir',dir],{cwd:new URL('..',import.meta.url),stdio:['ignore','pipe','pipe']});c.stdout!.resume();c.stderr!.resume();children.push(c);return c;};
 t.after(async()=>{for(const c of children)if(c.exitCode===null&&c.signalCode===null){c.kill('SIGTERM');await once(c,'exit');}rmSync(dir,{recursive:true,force:true});});
 const ready=async(c:ReturnType<typeof spawn>)=>{const end=Date.now()+5000;while(Date.now()<end){try{const info=JSON.parse(readFileSync(join(dir,'server.json'),'utf8'));if(info.pid===c.pid)return info;}catch{}await new Promise(r=>setTimeout(r,20));}throw new Error('Server not ready');};
 const first=launch('start'),old=await ready(first),duplicate=launch('start');const [denied]=await once(duplicate,'exit');assert.equal(denied,1);assert.equal(JSON.parse(readFileSync(join(dir,'server.json'),'utf8')).pid,old.pid);
 const replacement=launch('restart'),current=await ready(replacement);assert.notEqual(current.instance,old.instance);assert.notEqual(current.pid,old.pid);
 const stop=launch('stop');const [stopped]=await once(stop,'exit');assert.equal(stopped,0);if(replacement.exitCode===null)await once(replacement,'exit');assert.equal(replacement.exitCode,0);
});
