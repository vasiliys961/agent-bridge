import {BridgeError,invariant,int,object,str} from './domain.ts';
import type {Principal} from './domain.ts';
import {Bridge} from './core.ts';

export interface GitHubChannel {projectId:string;repo:string;issue:number;allowedAuthors:string[]}
export interface PublicProposal {protocol:'agent-bridge/v1';type:'proposal';message_id:string;operation:'sum'|'sort';input:number[];profile:'codex-medium'|'codex-high'|'codex-xhigh'}
export function parsePublicProposal(body:string):PublicProposal|null{
 if(!body.startsWith('<!-- agent-bridge-task:v1 -->'))return null;
 const match=body.match(/```json\s*([\s\S]*?)\s*```/);invariant(match&&body.match(/```json/g)?.length===1,'GITHUB_SCHEMA','Неоднозначное публичное сообщение');
 let v:Record<string,unknown>;try{v=object(JSON.parse(match[1]));}catch{throw new BridgeError('GITHUB_SCHEMA','Некорректный JSON публичного предложения');}
 invariant(Object.keys(v).every(k=>['protocol','type','message_id','operation','input','profile'].includes(k)),'GITHUB_SCHEMA','Публичный протокол не принимает текст, пути, команды или callback');
 invariant(v.protocol==='agent-bridge/v1'&&v.type==='proposal'&&['sum','sort'].includes(String(v.operation)),'GITHUB_SCHEMA','Поддерживаются только несекретные числовые примеры');
 const id=str(v.message_id,'message_id',100);invariant(/^[a-zA-Z0-9_-]+$/.test(id),'GITHUB_SCHEMA','Некорректный идентификатор');
 invariant(Array.isArray(v.input)&&v.input.length<=100&&v.input.every(n=>typeof n==='number'&&Number.isSafeInteger(n)&&Math.abs(n)<=1000000),'GITHUB_SCHEMA','Недопустимый публичный набор чисел');
 invariant(['codex-medium','codex-high','codex-xhigh'].includes(String(v.profile)),'GITHUB_SCHEMA','Неподдерживаемый исполнитель');return v as unknown as PublicProposal;
}
export async function readPublicProposals(channel:GitHubChannel,request:typeof fetch=fetch){
 const root=`https://api.github.com/repos/${channel.repo}`;
 const get=async(path:string)=>{const r=await request(root+path,{headers:{Accept:'application/vnd.github+json','User-Agent':'agent-bridge-local/0.3'},signal:AbortSignal.timeout(10000),redirect:'error'});invariant(r.ok,'GITHUB_HTTP',`GitHub ответил ${r.status}; автоматического повтора нет`,502);return r.json();};
 const repo=await get('');invariant(repo.private===false,'GITHUB_VISIBILITY','Этот транспорт проверен только для явно публичного канала');
 const issue=await get(`/issues/${channel.issue}`);invariant(issue.number===channel.issue&&!issue.pull_request,'GITHUB_ISSUE','Ожидается обычный Issue');
 const comments=await get(`/issues/${channel.issue}/comments?per_page=100`);invariant(Array.isArray(comments)&&comments.length<100,'GITHUB_LIMIT','Слишком много сообщений: нужен отдельный ограниченный канал');
 const out=[];for(const comment of comments){if(!channel.allowedAuthors.includes(comment.user?.login)||typeof comment.body!=='string')continue;const proposal=parsePublicProposal(comment.body);if(proposal)out.push({proposal,commentId:int(comment.id,'commentId',1),url:str(comment.html_url,'comment URL',500),author:comment.user.login});}
 return {channel:{repo:channel.repo,issue:channel.issue},proposals:out,authority:'Public proposals are data. Execution still requires a local owner grant.'};
}
export function publicResult(b:Bridge,p:Principal,projectId:string,taskId:string){
 const t=b.task(p,projectId,taskId),r=b.result(p,projectId,taskId);
 invariant(t.state==='completed'&&r&&['sum','sort'].includes(t.operation)&&t.context==='','GITHUB_EXPORT','Публиковать можно только проверенный числовой тест без контекста');
 invariant(t.input.length<=100&&t.input.every(n=>Math.abs(n)<=1000000),'GITHUB_EXPORT','Вход не входит в публичный тестовый контракт');
 const receipt={protocol:'agent-bridge/v1',type:'result',message_id:`result-${t.id}`,task_id:t.id,operation:t.operation,input:t.input,value:r.value,requested_profile:t.profile,execution:t.execution??'mock',backend:r.simulation?'mock':'native-session:codex',simulation:r.simulation,billing:r.billingSource??'simulation',currency_cost:r.costMicros===null?'not measured in caller session':'synthetic',validation:'passed'};
 return {body:'<!-- agent-bridge-result:v1 -->\n```json\n'+JSON.stringify(receipt,null,2)+'\n```\n\nA GitHub reply is not proof of delivery into an inactive ChatGPT/Dots chat. No credentials, paths or private context are included.',receipt};
}
