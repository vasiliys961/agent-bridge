import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,readFileSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {Bridge} from '../src/core.ts';
import {BridgeError} from '../src/domain.ts';
import {runOnce} from '../src/runner.ts';
import {publicResult} from '../src/github.ts';
import {publishNumericReceipt} from '../src/github-cli.ts';

const code=(s:string)=>(e:unknown)=>e instanceof BridgeError&&e.code===s;
async function fixture(t:test.TestContext){
 const dir=mkdtempSync(join(tmpdir(),'bridge-receipt-review-')),root=join(dir,'project');mkdirSync(root);const b=new Bridge(join(dir,'state')),owner=b.authenticate(readFileSync(join(b.dir,'owner.token'),'utf8')),p=b.registerProject(owner,{name:'Synthetic publication',root}),s=b.registerSession(owner,p.id,'owner');
 const task=b.createTask(owner,p.id,{title:'Public numeric fixture',messageId:'publication-fixture',sessionId:s.id,input:[4,9,2],delayMs:0});await runOnce(b,owner,p.id,task.id);b.validate(owner,p.id,task.id);b.bindGitHub(owner,p.id,{repo:'example/repo',issue:4,allowedAuthors:['owner']});
 t.after(()=>{b.close();rmSync(dir,{recursive:true,force:true});});
 const state={comments:[] as any[],posts:0,failPost:false,failReadback:false};
 const request=(path:string,method='GET',body?:any):any=>{
  if(path==='user')return {id:100,login:'owner'};
  if(path==='repos/example/repo')return {private:false};
  if(path==='repos/example/repo/issues/4')return {number:4};
  if(path.endsWith('?per_page=100'))return state.comments;
  if(method==='POST'){
   state.posts++;const comment={id:10,body:body.body,user:{id:100,login:'owner'},issue_url:'https://api.github.com/repos/example/repo/issues/4',html_url:'https://github.com/example/repo/issues/4#issuecomment-10'};
   state.comments.push(comment);if(state.failPost)throw new Error('uncertain POST outcome');return {id:10};
  }
  if(path.startsWith('repos/example/repo/issues/comments/')){if(state.failReadback)throw new Error('read-back unavailable');return state.comments.find(x=>x.id===Number(path.split('/').at(-1)));}
  throw new Error('Unexpected endpoint '+path);
 };
 return {b,owner,p,task,state,request,publish:()=>publishNumericReceipt(b,owner,p.id,task.id,request)};
}
test('matching public text from an outsider is never accepted as our publication',async t=>{
 const f=await fixture(t);f.state.comments.push({id:2,body:publicResult(f.b,f.owner,f.p.id,f.task.id).body,user:{id:666,login:'outsider'},issue_url:'https://api.github.com/repos/example/repo/issues/4',html_url:'https://github.com/example/repo/issues/4#issuecomment-2'});
 assert.equal(f.publish().duplicate,false);assert.equal(f.state.posts,1);assert.match(f.state.comments.at(-1).body,/agent-bridge-origin:v1/);assert.equal(f.publish().duplicate,true);assert.equal(f.state.posts,1);
});
test('uncertain POST is reconciled only through the signed receipt, pinned author and bound Issue',async t=>{
 const f=await fixture(t);f.state.failPost=true;assert.throws(f.publish,/uncertain POST/);f.state.failPost=false;
 const original=f.state.comments[0];f.state.comments=[{...original,user:{id:666,login:'outsider'}}];assert.throws(f.publish,code('PUBLICATION_UNKNOWN'));assert.equal(f.state.posts,1);
 f.state.comments=[{...original,issue_url:'https://api.github.com/repos/example/repo/issues/99'}];assert.throws(f.publish,code('PUBLICATION_UNKNOWN'));assert.equal(f.state.posts,1);
 f.state.comments=[original];assert.equal(f.publish().duplicate,true);assert.equal(f.state.posts,1);
});
test('a second comment cannot impersonate the already recorded publication even from the same GitHub account',async t=>{
 const f=await fixture(t);f.publish();const original=f.state.comments[0];f.state.comments=[{...original,id:11,html_url:'https://github.com/example/repo/issues/4#issuecomment-11'}];assert.throws(f.publish,code('PUBLICATION_UNKNOWN'));assert.equal(f.state.posts,1);
});
test('read-back failure preserves UNKNOWN and no blind retry; genuine read-back safely recovers',async t=>{
 const f=await fixture(t);f.state.failReadback=true;assert.throws(f.publish,/read-back unavailable/);assert.equal(f.state.posts,1);f.state.failReadback=false;assert.equal(f.publish().duplicate,true);assert.equal(f.state.posts,1);
});
