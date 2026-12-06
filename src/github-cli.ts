import {execFileSync} from 'node:child_process';
import type {Principal} from './domain.ts';
import {BridgeError,invariant,int,str} from './domain.ts';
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
 const me=request('user');const authorId=int(me.id,'GitHub author id',1),login=str(me.login,'GitHub login',100);
 invariant(channel.allowedAuthors.some(x=>x.toLowerCase()===login.toLowerCase()),'GITHUB_AUTHOR','Текущий отправитель не разрешён для этого канала',403);
 const repo=request(`repos/${channel.repo}`);invariant(repo.private===false,'GITHUB_VISIBILITY','Разрешён только публичный синтетический канал');
 const issue=request(`repos/${channel.repo}/issues/${channel.issue}`);invariant(!issue.pull_request&&issue.number===channel.issue,'GITHUB_ISSUE','Ожидается обычный Issue');
 const id=digest(channel.repo+':'+channel.issue+':'+safe.body),record=b.prepareReceipt(p,id,authorId),body=safe.body+'\n\n<!-- agent-bridge-origin:v1 '+record.proof+' -->';
 const genuine=(comment:any)=>{
  if(comment?.body!==body||comment.user?.id!==authorId||comment.user?.login?.toLowerCase()!==login.toLowerCase()||!Number.isSafeInteger(comment.id)||comment.id<1)return false;
  try{const issueUrl=new URL(comment.issue_url),html=new URL(comment.html_url);return issueUrl.href.toLowerCase()===`https://api.github.com/repos/${channel.repo}/issues/${channel.issue}`.toLowerCase()&&html.origin==='https://github.com'&&html.pathname.toLowerCase()===`/${channel.repo}/issues/${channel.issue}`.toLowerCase()&&html.hash===`#issuecomment-${comment.id}`&&(!record.commentId||record.commentId===comment.id);}catch{return false;}
 };
 const comments=request(path+'?per_page=100');invariant(Array.isArray(comments)&&comments.length<100,'GITHUB_LIMIT','Публичный канал переполнен');
 const same=comments.find(genuine);
 if(same){const verified=request(`repos/${channel.repo}/issues/comments/${same.id}`);invariant(genuine(verified),'GITHUB_VERIFY','Автор или происхождение существующей публикации не подтверждены');b.confirmReceipt(p,id,verified.id,verified.html_url);return {published:false,duplicate:true,url:verified.html_url};}
 b.sendingReceipt(p,id);
 const created=request(path,'POST',{body}),createdId=int(created.id,'commentId',1);
 const verified=request(`repos/${channel.repo}/issues/comments/${createdId}`);invariant(genuine(verified)&&verified.id===createdId,'GITHUB_VERIFY','Автор, Issue или происхождение публикации не подтверждены; автоматического повтора нет');
 b.confirmReceipt(p,id,verified.id,verified.html_url);return {published:true,duplicate:false,url:verified.html_url};
}
