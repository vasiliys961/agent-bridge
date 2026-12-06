import {writeFileSync,readdirSync} from 'node:fs';
import {join} from 'node:path';
import {privateFile} from './security.ts';
import {randomUUID} from 'node:crypto';
import {Bridge} from './core.ts';
import {invariant,object,str} from './domain.ts';
import type {Principal} from './domain.ts';
import {canonical,digest} from './security.ts';
import {launchApprovedNumeric} from './appserver-launch.ts';
import type {CodexPeer} from './codex-protocol.ts';

export interface Source {workspace:string;channel:string;thread:string;message:string;author:string}
interface Binding {actor:string;workspace:string;channel:string;authors:string[]}
interface Job {id:string;projectId:string;principal:string;source:Source;sourceHash:string;taskId:string;taskHash:string;epoch:number;expiresAt:number;state:string;delivery:string;error?:{code:string;stage:string;modelStarted:boolean};receipt?:string}
/** Finite inbox and durable outbox. Native Slack hosts import observations, not execution authority. */
export class ExecutionInbox {
 readonly b:Bridge;
 constructor(b:Bridge){this.b=b;b.db.exec(`
 CREATE TABLE IF NOT EXISTS execution_bindings(project_id TEXT NOT NULL,actor TEXT NOT NULL,data TEXT NOT NULL,PRIMARY KEY(project_id,actor));
 CREATE TABLE IF NOT EXISTS execution_jobs(id TEXT PRIMARY KEY,project_id TEXT NOT NULL,principal TEXT NOT NULL,source_key TEXT UNIQUE NOT NULL,data TEXT NOT NULL);`);}
 prepare(p:Principal,name:string,root:string){this.b.requireOwner(p);invariant(readdirSync(root).length===0,'PILOT_ROOT','Нужен отдельный пустой синтетический каталог');const project=this.b.registerProject(p,{name:str(name,'name',100),root});writeFileSync(privateFile(join(project.root,'BRIDGE-SYNTHETIC-PILOT.json')),canonical({projectId:project.id,root:project.root}));return project;}
 private epoch(){return Number(JSON.parse(String(this.b.db.prepare("SELECT value FROM meta WHERE key='epoch'").get()?.value)));}
 private save(j:Job){this.b.db.prepare("UPDATE execution_jobs SET data=? WHERE id=? AND json_extract(data,'$.state')='STARTING'").run(canonical(j),j.id);}
 configure(p:Principal,projectId:string,raw:unknown){
  this.b.requireOwner(p);this.b.project(p,projectId);const v=object(raw),actor=str(v.actor,'actor',100);
  const a=this.b.db.prepare('SELECT data FROM actors WHERE id=? AND revoked=0').get(actor);invariant(a,'ACTOR','Участник не зарегистрирован');
  const principal=JSON.parse(String(a.data)) as Principal;this.b.requireScope(principal,projectId,'submit');
  invariant(Array.isArray(v.authors)&&v.authors.length>0&&v.authors.length<=20,'SOURCE','Нужен список разрешённых авторов');
  const binding:Binding={actor,workspace:str(v.workspace,'workspace',100),channel:str(v.channel,'channel',100),authors:v.authors.map(x=>str(x,'author',100))};
  this.b.db.prepare('INSERT OR REPLACE INTO execution_bindings VALUES(?,?,?)').run(projectId,actor,canonical(binding));return binding;
 }
 propose(p:Principal,projectId:string,raw:unknown){
  this.b.requireScope(p,projectId,'submit');const v=object(raw),s=object(v.source);
  const source:Source={workspace:str(s.workspace,'workspace',100),channel:str(s.channel,'channel',100),thread:str(s.thread,'thread',100),message:str(s.message,'message',100),author:str(s.author,'author',100)};
  invariant(/^T[A-Z0-9]+$/.test(source.workspace)&&/^[CDG][A-Z0-9]+$/.test(source.channel)&&/^[UW][A-Z0-9]+$/.test(source.author)&&Number(source.thread)<=Number(source.message)&&/^\d{10,}\.\d{6}$/.test(source.thread)&&/^\d{10,}\.\d{6}$/.test(source.message),'SOURCE','Нужны точные Slack timestamps');
  if(!p.owner){const row=this.b.db.prepare('SELECT data FROM execution_bindings WHERE project_id=? AND actor=?').get(projectId,p.id);invariant(row,'SOURCE_PERMISSION','Владелец не разрешил этот источник');const allowed=JSON.parse(String(row.data)) as Binding;invariant(allowed.workspace===source.workspace&&allowed.channel===source.channel&&allowed.authors.includes(source.author),'SOURCE_PERMISSION','Источник не разрешён');}
  invariant(v.operation==='sum'||v.operation==='sort','PILOT_ONLY','Первый запуск ограничен синтетическими числами');
  invariant(Array.isArray(v.input)&&v.input.length<=100&&v.input.every(n=>Number.isSafeInteger(n)&&Math.abs(n)<=1000000),'PILOT_ONLY','Нужен ограниченный числовой пример');
  const sourceHash=digest(canonical({source,operation:v.operation,input:v.input})),key=digest(canonical({workspace:source.workspace,channel:source.channel,message:source.message}));
  const old=this.b.db.prepare('SELECT data FROM execution_jobs WHERE source_key=?').get(key);
  if(old){const j=JSON.parse(String(old.data)) as Job;invariant(j.projectId===projectId&&j.principal===p.id&&j.sourceHash===sourceHash,'SOURCE_REPLAY','Сообщение уже связано с другим поручением или изменено');return j;}
  const timestamp=Number(source.message)*1000;invariant(timestamp<=this.b.clock()+60000&&timestamp>=this.b.clock()-15*60000,'SOURCE_EXPIRED','Старое сообщение не запускается; требуется новое поручение');
  return this.insert(p,projectId,v,source,sourceHash,key);
 }
 private insert(p:Principal,projectId:string,v:Record<string,unknown>,source:Source,sourceHash:string,key:string){
  const label='Slack '+key;
  const oldSession=this.b.db.prepare('SELECT id FROM sessions WHERE project_id=? AND principal=? AND label=?').get(projectId,p.id,label);
  const session=oldSession?{id:String(oldSession.id)}:this.b.registerSession(p,projectId,label);
  const task=this.b.createTask(p,projectId,{title:'Синтетическое поручение из Slack: '+v.operation,messageId:key,sessionId:session.id,execution:'session',operation:v.operation,input:v.input,profile:'codex-medium',context:''});
  const j:Job={id:randomUUID(),projectId,principal:p.id,source,sourceHash,taskId:task.id,taskHash:task.hash,epoch:this.epoch(),expiresAt:this.b.clock()+15*60000,state:'PENDING',delivery:'NOT_READY'};
  this.b.db.prepare('INSERT INTO execution_jobs VALUES(?,?,?,?,?)').run(j.id,projectId,p.id,key,canonical(j));return j;
 }
 get(p:Principal,projectId:string,id:string):Job{
  this.b.requireScope(p,projectId,'receive');const row=this.b.db.prepare('SELECT data FROM execution_jobs WHERE id=? AND project_id=?').get(id,projectId);invariant(row,'JOB','Поручение не найдено');
  const j=JSON.parse(String(row.data)) as Job;invariant(p.owner||j.principal===p.id,'JOB_ACCESS','Поручение принадлежит другой сессии',403);
  if(j.state==='STARTING'){const task=this.b.task(p,projectId,j.taskId);if(task.state==='completed'){j.state='COMPLETED';j.delivery='PENDING';this.save(j);}else if(task.state==='uncertain'){j.state='UNKNOWN';this.save(j);}const current=this.b.db.prepare('SELECT data FROM execution_jobs WHERE id=?').get(id);return JSON.parse(String(current!.data)) as Job;}return j;
 }
 list(p:Principal,projectId:string){this.b.requireScope(p,projectId,'receive');return this.b.db.prepare('SELECT data FROM execution_jobs WHERE project_id=? ORDER BY rowid DESC').all(projectId).map(r=>JSON.parse(String(r.data)) as Job).filter(j=>p.owner||j.principal===p.id);}
 async launch(p:Principal,projectId:string,id:string,expectedHash:string,confirmed:boolean,connect?: (home:string,root:string)=>Promise<CodexPeer>,signal?:AbortSignal){
  this.b.requireOwner(p);const j=this.get(p,projectId,id);invariant(confirmed===true,'APPROVAL_PENDING','Нужно подтверждение владельца');
  invariant(j.taskHash===expectedHash&&j.state==='PENDING'&&j.expiresAt>this.b.clock()&&j.epoch===this.epoch(),'STALE_APPROVAL','Подтверждение устарело или уже использовано');
  invariant(!this.b.status(p).stopped,'STOPPED','Аварийная остановка');
  if(j.principal!=='owner'){const actor=this.b.db.prepare('SELECT data FROM actors WHERE id=? AND revoked=0').get(j.principal),binding=this.b.db.prepare('SELECT data FROM execution_bindings WHERE project_id=? AND actor=?').get(projectId,j.principal);invariant(actor&&binding,'SOURCE_PERMISSION','Разрешение источника отозвано');const allowed=JSON.parse(String(binding.data)) as Binding;invariant(allowed.workspace===j.source.workspace&&allowed.channel===j.source.channel&&allowed.authors.includes(j.source.author),'SOURCE_PERMISSION','Маршрут источника изменён');this.b.requireScope(JSON.parse(String(actor.data)),projectId,'submit');}
  j.state='STARTING';this.b.transaction(()=>{invariant(j.epoch===this.epoch(),'STALE_APPROVAL','Разрешение отозвано остановкой');const claim=this.b.db.prepare("UPDATE execution_jobs SET data=? WHERE id=? AND json_extract(data,'$.state')='PENDING'").run(canonical(j),j.id);invariant(claim.changes===1,'LAUNCH_REPLAY','Запуск уже подтверждён другим процессом');}); // Durable cross-process CAS before the first await.
  try{await launchApprovedNumeric(this.b,p,{projectId,taskId:j.taskId,expectedHash:j.taskHash,expectedEpoch:j.epoch,confirmSubscriptionRun:true},connect,signal);j.state='COMPLETED';j.delivery='PENDING';this.save(j);return this.get(p,projectId,id);}
  catch(e){const exists=this.b.db.prepare("SELECT name FROM sqlite_master WHERE name='appserver_launches'").get();const row=exists?this.b.db.prepare('SELECT state,data FROM appserver_launches WHERE task_id=?').get(j.taskId):undefined;if(row?.state==='COMPLETED'){j.state='COMPLETED';j.delivery='PENDING';this.save(j);return this.get(p,projectId,id);}j.state=row?.state==='UNKNOWN'?'UNKNOWN':'FAILED';j.error=row?JSON.parse(String(row.data)).error:{code:e instanceof Error&&'code' in e?String(e.code):'APP_SERVER_FAILED',stage:'approval',modelStarted:false};this.save(j);throw e;}
 }
 returnPlan(p:Principal,projectId:string,id:string){
  const j=this.get(p,projectId,id);invariant(j.state==='COMPLETED'&&j.delivery==='PENDING','DELIVERY','Нет безопасной новой доставки');
  invariant(!this.b.status(p).stopped&&j.epoch===this.epoch(),'STOPPED','Доставка отозвана аварийной остановкой');
  const row=this.b.db.prepare('SELECT data FROM execution_bindings WHERE project_id=? AND actor=?').get(projectId,j.principal);
  if(!p.owner){invariant(row,'SOURCE_PERMISSION','Маршрут отозван');const binding=JSON.parse(String(row.data)) as Binding;invariant(binding.workspace===j.source.workspace&&binding.channel===j.source.channel&&binding.authors.includes(j.source.author),'SOURCE_PERMISSION','Маршрут изменён');}
  const result=this.b.result(p,projectId,j.taskId);invariant(result&&this.b.task(p,projectId,j.taskId).state==='completed','RESULT','Результат не прошёл проверку');
  j.delivery='UNKNOWN';const claimed=this.b.db.prepare("UPDATE execution_jobs SET data=? WHERE id=? AND json_extract(data,'$.delivery')='PENDING'").run(canonical(j),j.id);invariant(claimed.changes===1,'DELIVERY_REPLAY','План уже выдан другому процессу'); // Persist before returning the plan.
  return {jobId:j.id,workspace:j.source.workspace,tool:'slack_send_message',arguments:{channel_id:j.source.channel,thread_ts:j.source.thread,reply_broadcast:false,message:'Agent Bridge · '+j.id+'\nОтвет Codex: '+JSON.stringify(result.value)+'\nПроверено независимо. Расход подписки не измерен.'},instructions:'Use the existing permitted Slack connector in this workspace once. Platform approval still applies. Then record exact readback via receipt. Never resend an UNKNOWN delivery.'};
 }
 receipt(p:Principal,projectId:string,id:string,raw:unknown){
  const j=this.get(p,projectId,id),v=object(raw);invariant(j.delivery==='UNKNOWN'||j.delivery==='SENT','DELIVERY','Отправка ещё не начиналась');
  const result=this.b.result(p,projectId,j.taskId),expected='Agent Bridge · '+j.id+'\nОтвет Codex: '+JSON.stringify(result?.value)+'\nПроверено независимо. Расход подписки не измерен.';
  invariant(v.workspace===j.source.workspace&&v.channel===j.source.channel&&v.thread===j.source.thread&&v.text===expected,'DELIVERY_BINDING','Ответ относится к другому адресу или результату');
  const ts=str(v.message,'message',100);invariant(/^\d{10,}\.\d{6}$/.test(ts)&&Number(ts)>=Number(j.source.message),'DELIVERY_BINDING','Неверное время ответа');
  invariant(!j.receipt||j.receipt===ts,'DELIVERY_REPLAY','Уже сохранён другой ответ');j.delivery='SENT';j.receipt=ts;const saved=this.b.db.prepare("UPDATE execution_jobs SET data=? WHERE id=? AND (json_extract(data,'$.receipt') IS NULL OR json_extract(data,'$.receipt')=?)").run(canonical(j),j.id,ts);invariant(saved.changes===1,'DELIVERY_REPLAY','Другой процесс уже записал ответ');return {...j,evidence:'native-host-reported Slack readback; not provider attestation'};
 }
}
