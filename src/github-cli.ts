import {execFileSync} from 'node:child_process';
import type {Principal} from './domain.ts';
import {BridgeError,invariant} from './domain.ts';
import {Bridge} from './core.ts';
import {publicResult} from './github.ts';
import {digest} from './security.ts';

type Request=(path:string,method?:string,body?:unknown)=>any;
function ghRequest(path:string,method='GET',body?:unknown){
 try{return JSON.parse(execFileSync('gh',['api','--hostname','github.com','--method',method,path,...(body?['--input','-']:[])],{encoding:'utf8',timeout:15000,maxBuffer:1024*1024,input:body?JSON.stringify(body):undefined,env:{...process.env,GH_DEBUG:'',GH_PROMPT_DISABLED:'1'},stdio:['pipe','pipe','pipe']}));}
 catch{throw new BridgeError('GITHUB_AUTH','GitHub CLI не подтвердил запрос. Проверьте gh auth status вне ограниченной среды; ключи не выводите.',502);}
}
// Explicit owner invocation only. No scheduler, retry, task creation or execution.
export function publishNumericReceipt(b:Bridge,p:Principal,projectId:string,taskId:string,request:Request=ghRequest){
 invariant(p.owner,'OWNER_REQUIRED','Публичную отправку подтверждает владелец');
 const channel=b.githubChannel(p,projectId),safe=publicResult(b,p,projectId,taskId),path=`repos/${channel.repo}/issues/${channel.issue}/comments`;
 const repo=request(`repos/${channel.repo}`);invariant(repo.private===false,'GITHUB_VISIBILITY','Разрешён только публичный синтетический канал');
 const issue=request(`repos/${channel.repo}/issues/${channel.issue}`);invariant(!issue.pull_request&&issue.number===channel.issue,'GITHUB_ISSUE','Ожидается обычный Issue');
 const comments=request(path+'?per_page=100');invariant(Array.isArray(comments)&&comments.length<100,'GITHUB_LIMIT','Публичный канал переполнен');
 const id=digest(channel.repo+':'+channel.issue+':'+safe.body),same=comments.filter((x:any)=>typeof x.body==='string'&&x.body===safe.body);
 if(same.length){b.confirmPublication(p,id,same[0].html_url);return {published:false,duplicate:true,url:same[0].html_url};}
 b.reservePublication(p,id);
 const created=request(path,'POST',{body:safe.body});
 const verified=request(`repos/${channel.repo}/issues/comments/${created.id}`);invariant(verified.body===safe.body,'GITHUB_VERIFY','Публикация не подтверждена; автоматического повтора нет');
 b.confirmPublication(p,id,verified.html_url);return {published:true,duplicate:false,url:verified.html_url};
}
