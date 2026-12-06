import {DatabaseSync} from 'node:sqlite';
import {randomUUID} from 'node:crypto';
import {existsSync,readFileSync,realpathSync,statSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {homedir} from 'node:os';
import {join,parse,resolve} from 'node:path';
import {defaultPolicy,invariant,int,modes,object,str,strings} from './domain.ts';
import type {Attempt,AttemptState,Capability,Mode,Policy,Principal,Project,Scope,Task,TaskSpec,TestResult} from './domain.ts';
import {canonical,digest,equal,inside,privateDir,privateFile,projectFile,readJSON,secret,sign,writeImmutable} from './security.ts';
import {mockCapabilities,parsePolicy,profile,route} from './router.ts';

type Row=Record<string,unknown>;
interface Grant {id:string; projectId:string; taskId:string; taskHash:string; revision:number; profile:string; executorPrincipal?:string; expiresAt:number; epoch:number; maxCostMicros:number; nonce:string; signature:string}
const json=<T>(s:unknown):T=>JSON.parse(String(s)) as T;
const liveStates=['PREPARED','LAUNCHING','RUNNING','UNKNOWN'];

export class Bridge {
  dir:string; db:DatabaseSync; clock:()=>number; capabilities:Capability[]; private key:string;
  constructor(dir:string,options:{clock?:()=>number;capabilities?:Capability[]}={}){
    this.dir=privateDir(dir);this.clock=options.clock??Date.now;this.capabilities=options.capabilities??mockCapabilities;
    this.key=readFileSync(privateFile(join(this.dir,'grant.key'),secret()),'utf8');
    privateFile(join(this.dir,'owner.token'),secret());privateDir(join(this.dir,'projects'));
    this.db=new DatabaseSync(privateFile(join(this.dir,'control.sqlite')));
    this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;
      CREATE TABLE IF NOT EXISTS meta(key TEXT PRIMARY KEY,value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS projects(id TEXT PRIMARY KEY,data TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS actors(id TEXT PRIMARY KEY,hash TEXT UNIQUE NOT NULL,data TEXT NOT NULL,revoked INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE IF NOT EXISTS sessions(id TEXT PRIMARY KEY,project_id TEXT NOT NULL,principal TEXT NOT NULL,label TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS tasks(id TEXT PRIMARY KEY,project_id TEXT NOT NULL,sender TEXT NOT NULL,message_id TEXT NOT NULL,request_hash TEXT NOT NULL,data TEXT NOT NULL,UNIQUE(project_id,sender,message_id));
      CREATE TABLE IF NOT EXISTS grants(id TEXT PRIMARY KEY,task_id TEXT NOT NULL,data TEXT NOT NULL,used INTEGER NOT NULL DEFAULT 0,revoked INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE IF NOT EXISTS attempts(id TEXT PRIMARY KEY,task_id TEXT NOT NULL,project_id TEXT NOT NULL,data TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS deliveries(id TEXT PRIMARY KEY,project_id TEXT NOT NULL,task_id TEXT UNIQUE NOT NULL,principal TEXT NOT NULL,session_id TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'PENDING');
      CREATE TABLE IF NOT EXISTS events(seq INTEGER PRIMARY KEY AUTOINCREMENT,project_id TEXT,kind TEXT NOT NULL,data TEXT NOT NULL,created_at INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS tasks_project ON tasks(project_id);
      CREATE INDEX IF NOT EXISTS attempts_project ON attempts(project_id);
      CREATE INDEX IF NOT EXISTS deliveries_origin ON deliveries(principal,session_id);`);
    this.db.exec('CREATE TABLE IF NOT EXISTS github_channels(project_id TEXT PRIMARY KEY,data TEXT NOT NULL)');
    this.db.exec('CREATE TABLE IF NOT EXISTS public_outbox(id TEXT PRIMARY KEY,status TEXT NOT NULL,url TEXT)');
    this.db.exec('CREATE TABLE IF NOT EXISTS public_receipts(id TEXT PRIMARY KEY,nonce TEXT NOT NULL,status TEXT NOT NULL,author_id INTEGER NOT NULL,comment_id INTEGER,url TEXT)');
    this.db.exec('CREATE TABLE IF NOT EXISTS client_sessions(principal TEXT PRIMARY KEY,bootstrap TEXT NOT NULL,connection TEXT NOT NULL,generation INTEGER NOT NULL,lease_until INTEGER NOT NULL,connected INTEGER NOT NULL,resume_hash TEXT NOT NULL)');
    for(const [k,v]of Object.entries({stopped:false,epoch:0,globalDailyBudgetMicros:0,globalMaxRunsPerDay:30}))this.db.prepare('INSERT OR IGNORE INTO meta VALUES(?,?)').run(k,JSON.stringify(v));
    this.recover();
  }
  close(){this.db.close();}
  transaction<T>(fn:()=>T):T{this.db.exec('BEGIN IMMEDIATE');try{const v=fn();this.db.exec('COMMIT');return v;}catch(e){this.db.exec('ROLLBACK');throw e;}}
  private rows(sql:string,...args:(string|number|null)[]):Row[]{return this.db.prepare(sql).all(...args) as Row[];}
  private row(sql:string,...args:(string|number|null)[]):Row|undefined{return this.db.prepare(sql).get(...args) as Row|undefined;}
  private meta<T>(key:string):T{return json<T>(this.row('SELECT value FROM meta WHERE key=?',key)?.value);}
  private setMeta(key:string,value:unknown){this.db.prepare('UPDATE meta SET value=? WHERE key=?').run(JSON.stringify(value),key);}
  private owner(p:Principal){this.assertCurrent(p);invariant(p.owner,'OWNER_REQUIRED','Это действие доступно владельцу',403);}
  private access(p:Principal,projectId:string,scope?:Scope){this.assertCurrent(p);invariant(p.owner||(p.projects.includes(projectId)&&(!scope||p.scopes.includes(scope))),'PROJECT_ACCESS','Нет доступа к проекту или операции',403);}
  private audit(projectId:string|null,kind:string,data:unknown){this.db.prepare('INSERT INTO events(project_id,kind,data,created_at) VALUES(?,?,?,?)').run(projectId,kind,canonical(data),this.clock());}
  authenticate(token:unknown):Principal{
    invariant(typeof token==='string'&&/^[a-f0-9]{64}$/.test(token),'AUTH','Требуется ключ доступа',401);
    const owner=readFileSync(join(this.dir,'owner.token'),'utf8');
    if(equal(token,owner))return {id:'owner',owner:true,agent:null,projects:[],scopes:[]};
    const r=this.row('SELECT data FROM actors WHERE hash=? AND revoked=0',digest(token));
    invariant(r,'AUTH','Ключ недействителен или отозван',401);return json<Principal>(r.data);
  }
  issueActor(p:Principal,input:unknown){
    this.owner(p);const v=object(input),projects=strings(v.projects,'projects');projects.forEach(id=>this.project(p,id));
    const scopes=strings(v.scopes,'scopes') as Scope[];invariant(scopes.every(s=>['submit','execute','memory','receive','connect','context'].includes(s)),'SCOPE','Неизвестные полномочия');
    const sessionScopes=v.sessionScopes===undefined?undefined:strings(v.sessionScopes,'sessionScopes') as Scope[];
    if(sessionScopes)invariant(scopes.length===1&&scopes[0]==='connect'&&sessionScopes.every(s=>['submit','execute','memory','receive','context'].includes(s)),'SCOPE','Недопустимые полномочия дочерней сессии');
    const agent=str(v.agent,'agent',40);invariant(['codex','chatgpt','dot','grok','cursor','claude','gemini'].includes(agent),'AGENT','Неизвестный участник');
    const clientProfile=v.profile===undefined?undefined:str(v.profile,'profile',100);
    if(clientProfile)invariant(profile(clientProfile).agent===agent&&!profile(clientProfile).externalPaid,'PROFILE','Профиль не соответствует участнику');
    const principal:Principal={id:randomUUID(),owner:false,agent,projects,scopes,...(clientProfile?{profile:clientProfile}:{}),...(sessionScopes?{sessionScopes}:{})},token=secret();
    this.db.prepare('INSERT INTO actors(id,hash,data) VALUES(?,?,?)').run(principal.id,digest(token),canonical(principal));this.audit(null,'actor.issued',{id:principal.id,projects,scopes});
    return {principal,token};
  }
  revokeActor(p:Principal,id:string){this.owner(p);this.db.prepare('UPDATE actors SET revoked=1 WHERE id=?').run(id);this.audit(null,'actor.revoked',{id});}
  private assertCurrent(p:Principal){
    if(p.owner)return;
    const actor=this.row('SELECT data FROM actors WHERE id=? AND revoked=0',p.id);invariant(actor,'AUTH','Удостоверение отозвано',401);
    if(json<Principal>(actor.data).managedSession){
      const binding=this.row('SELECT * FROM client_sessions WHERE principal=?',p.id);
      invariant(binding&&p.transport&&binding.connected===1&&binding.connection===p.transport.id&&binding.generation===p.transport.generation,'SESSION_FENCED','Подключение заменено или закрыто; восстановите исходную сессию',401);
      invariant(this.row('SELECT id FROM actors WHERE id=? AND revoked=0',String(binding.bootstrap)),'AUTH','Ключ подключения отозван',401);
      this.db.prepare('UPDATE client_sessions SET lease_until=? WHERE principal=? AND generation=?').run(this.clock()+30000,p.id,p.transport.generation);
    }
  }
  assertCredential(p:Principal){this.assertCurrent(p);}
  requireScope(p:Principal,projectId:string,scope:Scope){this.access(p,projectId,scope);}
  requireOwner(p:Principal){this.owner(p);}
  openTransport(bootstrap:Principal,hostContext?:string){
    this.assertCurrent(bootstrap);invariant(!bootstrap.owner&&!bootstrap.managedSession,'SESSION_BOOTSTRAP','Нужен проектный ключ подключения');
    const scopes=bootstrap.scopes.includes('connect')?bootstrap.sessionScopes??[]:bootstrap.scopes;
    invariant(scopes.length>0,'SCOPE','Ключ не разрешает создавать рабочую сессию',403);
    return this.transaction(()=>{
      const principal:Principal={id:randomUUID(),owner:false,agent:bootstrap.agent,projects:[...bootstrap.projects],scopes:[...scopes],profile:bootstrap.profile,managedSession:true,...(hostContext?{hostContext:digest(hostContext)}:{})},connection=randomUUID(),resumeToken=secret();
      this.db.prepare('INSERT INTO actors(id,hash,data) VALUES(?,?,?)').run(principal.id,digest(secret()),canonical(principal));
      this.db.prepare('INSERT INTO client_sessions VALUES(?,?,?,?,?,1,?)').run(principal.id,bootstrap.id,connection,1,this.clock()+30000,digest(resumeToken));
      return {principal:{...principal,transport:{id:connection,generation:1}},recovery:{sessionActor:principal.id,resumeToken}};
    });
  }
  resumeTransport(bootstrap:Principal,sessionActor:string,resumeToken:string,hostContext?:string){
    this.assertCurrent(bootstrap);invariant(!bootstrap.owner&&!bootstrap.managedSession,'SESSION_BOOTSTRAP','Нужен ключ подключения');
    return this.transaction(()=>{
      const old=this.row('SELECT * FROM client_sessions WHERE principal=? AND bootstrap=?',sessionActor,bootstrap.id);
      invariant(old&&equal(String(old.resume_hash),digest(resumeToken)),'SESSION_RESUME','Неверное подтверждение исходной сессии',403);
      invariant(old.connected===0||Number(old.lease_until)<=this.clock(),'SESSION_ACTIVE','Исходное подключение ещё активно; дождитесь отключения или обратитесь к владельцу',409);
      const actor=this.row('SELECT data FROM actors WHERE id=? AND revoked=0',sessionActor);invariant(actor,'AUTH','Сессия отозвана',401);
      const principal=json<Principal>(actor.data);invariant(!principal.hostContext||hostContext&&equal(principal.hostContext,digest(hostContext)),'SESSION_HOST','Восстановление относится к другому родному чату',403);
      const connection=randomUUID(),generation=Number(old.generation)+1,nextToken=secret();
      this.db.prepare('UPDATE client_sessions SET connection=?,generation=?,lease_until=?,connected=1,resume_hash=? WHERE principal=?').run(connection,generation,this.clock()+30000,digest(nextToken),sessionActor);
      return {principal:{...principal,transport:{id:connection,generation}},recovery:{sessionActor,resumeToken:nextToken}};
    });
  }
  closeTransport(p:Principal){if(p.transport)this.db.prepare('UPDATE client_sessions SET connected=0 WHERE principal=? AND connection=? AND generation=?').run(p.id,p.transport.id,p.transport.generation);}
  project(p:Principal,id:string):Project{this.access(p,id);const r=this.row('SELECT data FROM projects WHERE id=?',id);invariant(r,'NOT_FOUND','Проект не найден',404);const project=json<Project>(r.data);invariant(realpathSync(project.root)===project.root,'ROOT_CHANGED','Каталог проекта был заменён ссылкой',409);return project;}
  listProjects(p:Principal):Project[]{this.assertCurrent(p);return this.rows('SELECT data FROM projects').map(r=>json<Project>(r.data)).filter(x=>p.owner||p.projects.includes(x.id));}
  registerProject(p:Principal,input:unknown):Project{
    this.owner(p);const v=object(input),name=str(v.name,'name',120),root=realpathSync(str(v.root,'root',1000));
    invariant(statSync(root).isDirectory()&&root!==parse(root).root&&root!==realpathSync(homedir()),'ROOT','Выберите отдельный каталог проекта');
    invariant(!inside(root,this.dir)&&!inside(this.dir,root),'ROOT','Каталог проекта и хранилище Bridge должны быть раздельными');
    let gitDir:string|null=null;
    if(existsSync(join(root,'.git'))){gitDir=execFileSync('git',['-C',root,'rev-parse','--path-format=absolute','--git-common-dir'],{encoding:'utf8',timeout:5000}).trim();gitDir=realpathSync(gitDir);}
    for(const other of this.listProjects(p))invariant(!inside(other.root,root)&&!inside(root,other.root)&&(!gitDir||gitDir!==other.gitDir),'PROJECT_OVERLAP','Каталог или Git-репозиторий уже зарегистрирован',409);
    const project:Project={id:randomUUID(),name,root,gitDir,policy:parsePolicy(v.policy??{}),createdAt:this.clock()};
    privateDir(join(this.dir,'projects',project.id));privateDir(join(this.dir,'projects',project.id,'snapshots'));privateDir(join(this.dir,'projects',project.id,'results'));
    this.db.prepare('INSERT INTO projects VALUES(?,?)').run(project.id,canonical(project));this.memoryDB(project.id).close();this.audit(project.id,'project.registered',{id:project.id});return project;
  }
  updatePolicy(p:Principal,id:string,input:unknown):Project{this.owner(p);const project=this.project(p,id);project.policy=parsePolicy(input,project.policy);this.db.prepare('UPDATE projects SET data=? WHERE id=?').run(canonical(project),id);this.audit(id,'policy.updated',project.policy);return project;}
  relocateProject(p:Principal,id:string,newRoot:string):Project{
    this.owner(p);return this.transaction(()=>{const project=this.project(p,id),root=realpathSync(newRoot);
      invariant(project.gitDir&&statSync(root).isDirectory()&&existsSync(join(root,'.git')),'RELOCATION','Перенос допускается только между checkout одного Git-репозитория');
      const gitDir=realpathSync(execFileSync('git',['-C',root,'rev-parse','--path-format=absolute','--git-common-dir'],{encoding:'utf8',timeout:5000}).trim());
      invariant(gitDir===project.gitDir,'RELOCATION','Это другой Git-репозиторий');
      invariant(!this.attempts(id).some(a=>liveStates.includes(a.state)),'IN_FLIGHT','Перенос заблокирован до завершения или сверки попыток',409);
      for(const other of this.listProjects(p).filter(x=>x.id!==id))invariant(!inside(other.root,root)&&!inside(root,other.root),'PROJECT_OVERLAP','Каталог пересекается с другим проектом',409);
      invariant(!inside(root,this.dir)&&!inside(this.dir,root),'ROOT','Проект и хранилище должны быть раздельными');
      for(const task of this.listTasks(p,id).filter(t=>t.state==='queued')){this.db.prepare('UPDATE grants SET revoked=1 WHERE task_id=?').run(task.id);task.state='proposed';this.saveTask(task);}
      project.root=root;this.db.prepare('UPDATE projects SET data=? WHERE id=?').run(canonical(project),id);this.audit(id,'project.relocated',{id});return project;
    });
  }
  setGlobalLimits(p:Principal,input:unknown){this.owner(p);const v=object(input);for(const k of ['globalDailyBudgetMicros','globalMaxRunsPerDay'])if(k in v)this.setMeta(k,int(v[k],k));return this.limits(p);}
  limits(p:Principal){return {globalDailyBudgetMicros:this.meta<number>('globalDailyBudgetMicros'),globalMaxRunsPerDay:this.meta<number>('globalMaxRunsPerDay')};}
  bindGitHub(p:Principal,projectId:string,input:unknown){this.owner(p);this.project(p,projectId);const v=object(input),repo=str(v.repo,'repo',160),issue=int(v.issue,'issue',1);invariant(/^[A-Za-z0-9][A-Za-z0-9_.-]*\/[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(repo),'GITHUB_REPO','Некорректный репозиторий');const allowedAuthors=strings(v.allowedAuthors,'allowedAuthors');invariant(allowedAuthors.length>0,'GITHUB_AUTHORS','Укажите допустимых авторов');const channel={projectId,repo,issue,allowedAuthors};this.db.prepare('INSERT INTO github_channels VALUES(?,?) ON CONFLICT(project_id) DO UPDATE SET data=excluded.data').run(projectId,canonical(channel));this.audit(projectId,'github.bound',{repo,issue});return channel;}
  githubChannel(p:Principal,projectId:string){this.project(p,projectId);const row=this.row('SELECT data FROM github_channels WHERE project_id=?',projectId);invariant(row,'GITHUB_CHANNEL','Владелец ещё не привязал публичный тестовый канал',409);return json<{projectId:string;repo:string;issue:number;allowedAuthors:string[]}>(row.data);}
  reservePublication(p:Principal,id:string){this.owner(p);return this.transaction(()=>{invariant(!this.row('SELECT id FROM public_outbox WHERE id=?',id),'PUBLICATION_UNKNOWN','Предыдущая отправка уже начата. Сначала сверьте GitHub; автоматического повтора нет.',409);this.db.prepare("INSERT INTO public_outbox(id,status) VALUES(?,'UNKNOWN')").run(id);});}
  confirmPublication(p:Principal,id:string,url:string){this.owner(p);this.db.prepare("INSERT INTO public_outbox VALUES(?,'PUBLISHED',?) ON CONFLICT(id) DO UPDATE SET status='PUBLISHED',url=excluded.url").run(id,url);}
  prepareReceipt(p:Principal,id:string,authorId:number){
    this.owner(p);return this.transaction(()=>{
      let row=this.row('SELECT * FROM public_receipts WHERE id=?',id);
      if(!row){invariant(!this.row('SELECT id FROM public_outbox WHERE id=?',id),'PUBLICATION_LEGACY','Старая публикация требует отдельной сверки владельцем; повтор не отправлен',409);this.db.prepare("INSERT INTO public_receipts(id,nonce,status,author_id) VALUES(?,?,'PREPARED',?)").run(id,secret(),int(authorId,'authorId',1));row=this.row('SELECT * FROM public_receipts WHERE id=?',id)!;}
      invariant(row.author_id===authorId,'PUBLICATION_AUTHOR','GitHub-аккаунт отличается от исходного отправителя',403);
      return {status:String(row.status),nonce:String(row.nonce),commentId:row.comment_id===null?null:Number(row.comment_id),proof:sign(this.key,{purpose:'github-receipt-v1',id,nonce:row.nonce,authorId})};
    });
  }
  sendingReceipt(p:Principal,id:string){this.owner(p);const updated=this.db.prepare("UPDATE public_receipts SET status='UNKNOWN' WHERE id=? AND status='PREPARED'").run(id);invariant(updated.changes===1,'PUBLICATION_UNKNOWN','Отправка уже начата; сначала сверка GitHub, без автоматического повтора',409);}
  confirmReceipt(p:Principal,id:string,commentId:number,url:string){this.owner(p);this.db.prepare("UPDATE public_receipts SET status='PUBLISHED',comment_id=?,url=? WHERE id=?").run(int(commentId,'commentId',1),str(url,'url',500),id);}
  registerSession(p:Principal,projectId:string,label:string){this.access(p,projectId,'receive');this.project(p,projectId);if(p.managedSession){const old=this.row('SELECT id,label FROM sessions WHERE principal=? AND project_id=?',p.id,projectId);if(old)return {id:String(old.id),label:String(old.label)};}const id=randomUUID();this.db.prepare('INSERT INTO sessions VALUES(?,?,?,?)').run(id,projectId,p.id,str(label,'session label',100));return {id,label};}
  ownerSessions(p:Principal,projectId:string){
    this.owner(p);this.project(p,projectId);
    return this.rows('SELECT * FROM sessions WHERE project_id=?',projectId).flatMap(s=>{
      const row=this.row('SELECT data FROM actors WHERE id=? AND revoked=0',String(s.principal));if(!row)return [];
      const actor=json<Principal>(row.data);if(!actor.projects.includes(projectId)||!actor.scopes.includes('receive'))return [];
      const binding=this.row('SELECT * FROM client_sessions WHERE principal=?',actor.id);
      return [{id:String(s.id),principal:actor.id,label:String(s.label),agent:actor.agent,profile:actor.profile??null,execute:actor.scopes.includes('execute'),connected:!!binding&&binding.connected===1&&Number(binding.lease_until)>this.clock()}];
    });
  }
  private session(p:Principal,projectId:string,id:string){const s=this.row('SELECT * FROM sessions WHERE id=? AND project_id=? AND principal=?',id,projectId,p.id);invariant(s,'SESSION','Сессия принадлежит другому инициатору или проекту',403);return s;}
  private snapshotPath(projectId:string,id:string){return join(this.dir,'projects',projectId,'snapshots',id+'.json');}
  private head(project:Project):string|null{return project.gitDir?execFileSync('git',['-C',project.root,'rev-parse','HEAD'],{encoding:'utf8',timeout:5000}).trim():null;}
  private rules(project:Project):string{const path=join(project.root,'AGENTS.md');return digest(existsSync(path)?readFileSync(projectFile(project.root,'AGENTS.md'),'utf8'):'No project rules');}
  private saveTask(task:Task){this.db.prepare('UPDATE tasks SET data=? WHERE id=?').run(canonical({state:task.state,reason:task.reason,createdAt:task.createdAt,updatedAt:this.clock(),hash:task.hash}),task.id);}
  task(p:Principal,projectId:string,id:string):Task{
    this.access(p,projectId);const r=this.row('SELECT * FROM tasks WHERE id=? AND project_id=?',id,projectId);invariant(r,'NOT_FOUND','Задача не найдена',404);
    const meta=json<Pick<Task,'state'|'reason'|'createdAt'|'updatedAt'|'hash'>>(r.data);
    const spec=readJSON(this.snapshotPath(projectId,id),meta.hash) as TaskSpec;
    invariant(spec.projectId===projectId&&spec.id===id,'TAMPERED','Несовместимый снимок задания',409);return {...spec,...meta};
  }
  listTasks(p:Principal,projectId:string){this.project(p,projectId);return this.rows('SELECT id FROM tasks WHERE project_id=? ORDER BY rowid DESC LIMIT 100',projectId).map(r=>this.task(p,projectId,String(r.id)));}
  createTask(p:Principal,projectId:string,input:unknown):Task{
    this.access(p,projectId,'submit');this.assertCurrent(p);const project=this.project(p,projectId),v=object(input);
    invariant(!('parentId'in v)&&!('rootId'in v)&&!('hops'in v),'HANDOFF','Используйте операцию передачи задачи');
    const mode=(v.mode??'recommend') as Mode;invariant(modes.includes(mode),'MODE','Неизвестный режим');
    const kind=(v.kind??'code') as TaskSpec['kind'],complexity=(v.complexity??'routine') as TaskSpec['complexity'];
    invariant(['code','research','coordinate'].includes(kind)&&['routine','complex','hard'].includes(complexity),'INVALID','Некорректный тип или сложность задачи');
    const selected=route({mode,kind,complexity,profile:v.profile===undefined?undefined:str(v.profile,'profile',100)},project.policy,this.capabilities);
    const operation=(v.operation??'sum') as TaskSpec['operation'];invariant(['sum','sort','echo','report'].includes(operation),'OPERATION','Неподдерживаемый контракт результата');
    const nums=v.input??[3,1,2];invariant(Array.isArray(nums)&&nums.length<=1000&&nums.every(n=>typeof n==='number'&&Number.isSafeInteger(n)&&Math.abs(n)<=1e9),'INPUT','Ожидается ограниченный набор целых чисел');
    invariant(v.context===undefined||(typeof v.context==='string'&&v.context.length<=12000&&!v.context.includes('\0')),'INVALID','Некорректный контекст');
    const execution=v.execution??'mock';invariant(execution==='mock'||execution==='session','EXECUTION','Неизвестный способ выполнения');
    invariant(operation!=='report'||execution==='session','EXECUTION','Текстовый отчёт выполняется участником в родном чате, без mock-адаптера');
    if(execution==='session')invariant(['codex-medium','codex-high','codex-xhigh'].includes(selected.profile.id),'EXECUTION','Пока подключён только родной исполнитель Codex');
    const executorPrincipal=execution==='session'&&p.agent==='codex'&&(p.profile??'codex-medium')===selected.profile.id?p.id:null;
    const normalized={title:str(v.title,'title',300),context:(v.context??'') as string,mode,kind,complexity,profile:selected.profile.id,operation,input:nums,delayMs:int(v.delayMs??250,'delayMs',0,10000),sessionId:str(v.sessionId,'sessionId',100),execution:execution as 'mock'|'session',...(execution==='session'?{executorPrincipal}:{})};
    this.session(p,projectId,normalized.sessionId);const messageId=str(v.messageId,'messageId',150),requestHash=digest(canonical(normalized));
    return this.transaction(()=>{
      const old=this.row('SELECT id,request_hash FROM tasks WHERE project_id=? AND sender=? AND message_id=?',projectId,p.id,messageId);
      if(old){invariant(old.request_hash===requestHash,'REPLAY_CONFLICT','message_id повторён с другим содержимым',409);return this.task(p,projectId,String(old.id));}
      const id=randomUUID(),spec:TaskSpec={version:1,id,projectId,revision:1,...normalized,input:nums as number[],baseCommit:this.head(project),rulesHash:this.rules(project),memoryVersion:this.memoryVersion(projectId),originPrincipal:p.id,parentId:null,rootId:id,hops:0};
      return this.insertTask(p,spec,messageId,requestHash,selected.reason);
    });
  }
  private insertTask(p:Principal,spec:TaskSpec,messageId:string,requestHash:string,reason:string):Task{
    const body=canonical(spec),task:Task={...spec,state:'proposed',reason,createdAt:this.clock(),updatedAt:this.clock(),hash:digest(body)};
    writeImmutable(this.snapshotPath(spec.projectId,spec.id),body);
    this.db.prepare('INSERT INTO tasks VALUES(?,?,?,?,?,?)').run(task.id,task.projectId,p.id,messageId,requestHash,canonical({state:task.state,reason,createdAt:task.createdAt,updatedAt:task.updatedAt,hash:task.hash}));
    this.audit(task.projectId,'task.created',{id:task.id,profile:task.profile,mode:task.mode});return task;
  }
  approve(p:Principal,projectId:string,id:string,options:{ttlSeconds?:number;maxCostMicros?:number;executorPrincipal?:string}={}):Grant{
    this.owner(p);return this.transaction(()=>{
      invariant(!this.meta<boolean>('stopped'),'STOPPED','Включена аварийная остановка',409);
      const t=this.task(p,projectId,id),pr=this.project(p,projectId);
      invariant(['proposed','failed'].includes(t.state),'STATE','Задача не ожидает разрешения',409);
      invariant(t.mode!=='council','COUNCIL','Консилиум пока доступен как план: независимые заключения требуют отдельных разрешений',409);
      invariant(this.head(pr)===t.baseCommit&&this.rules(pr)===t.rulesHash,'STALE_BASE','Изменились базовый SHA или правила проекта',409);
      const selected=route({...t,profile:t.profile},pr.policy,this.capabilities);invariant(selected.available,'UNAVAILABLE','Адаптер недоступен',409);
      const limit=int(options.maxCostMicros??selected.estimateMicros??0,'maxCostMicros');
      invariant(selected.estimateMicros!==null&&selected.estimateMicros<=limit&&limit<=pr.policy.maxTaskMicros,'BUDGET','Неизвестная стоимость или превышен предел задачи',409);
      let executorPrincipal:string|undefined;
      if(t.execution==='session'){
        const candidates=this.rows('SELECT data FROM actors WHERE revoked=0').map(r=>json<Principal>(r.data)).filter(a=>a.agent==='codex'&&a.projects.includes(projectId)&&a.scopes.includes('execute')&&(a.profile??'codex-medium')===t.profile);
        const active=candidates.filter(a=>a.managedSession&&this.row('SELECT principal FROM client_sessions WHERE principal=? AND connected=1',a.id));
        const choices=active.length?active:candidates.filter(a=>!a.managedSession);
        executorPrincipal=options.executorPrincipal??t.executorPrincipal??(choices.length===1?choices[0].id:undefined);
        invariant(executorPrincipal&&candidates.some(a=>a.id===executorPrincipal),'EXECUTOR_REQUIRED','Нужно назначить конкретную подключённую сессию исполнителя',409);
      }
      const payload={id:randomUUID(),projectId,taskId:id,taskHash:t.hash,revision:t.revision,profile:t.profile,...(executorPrincipal?{executorPrincipal}:{}),expiresAt:this.clock()+int(options.ttlSeconds??60,'ttlSeconds',1,300)*1000,epoch:this.meta<number>('epoch'),maxCostMicros:limit,nonce:secret()};
      const grant:Grant={...payload,signature:sign(this.key,payload)};
      this.db.prepare('INSERT INTO grants(id,task_id,data) VALUES(?,?,?)').run(grant.id,id,canonical(grant));t.state='queued';this.saveTask(t);this.audit(projectId,'grant.issued',{id:grant.id,taskId:id});return grant;
    });
  }
  private attempts(projectId?:string):Attempt[]{return this.rows('SELECT data FROM attempts'+(projectId?' WHERE project_id=?':''),...(projectId?[projectId]:[])).map(r=>json<Attempt>(r.data));}
  private attempt(id:string):Attempt{const r=this.row('SELECT data FROM attempts WHERE id=?',id);invariant(r,'NOT_FOUND','Попытка не найдена',404);return json<Attempt>(r.data);}
  private saveAttempt(a:Attempt){this.db.prepare('UPDATE attempts SET data=? WHERE id=?').run(canonical(a),a.id);}
  claimTask(p:Principal,projectId:string,taskId:string){this.access(p,projectId,'execute');const t=this.task(p,projectId,taskId);invariant(t.execution==='session','EXECUTION','Это не задача для выполнения в родном чате');const row=this.row('SELECT id FROM grants WHERE task_id=? AND used=0 AND revoked=0 ORDER BY rowid DESC LIMIT 1',taskId);invariant(row,'APPROVAL_PENDING','Ожидается разрешение владельца для точной версии задачи',409);return this.claim(p,projectId,String(row.id));}
  claim(p:Principal,projectId:string,grantId:string):Attempt{
    this.access(p,projectId,'execute');this.assertCurrent(p);return this.transaction(()=>{
      invariant(!this.meta<boolean>('stopped'),'STOPPED','Включена аварийная остановка',409);
      const row=this.row('SELECT * FROM grants WHERE id=?',grantId);invariant(row,'GRANT','Разрешение не найдено',403);
      const g=json<Grant>(row.data),{signature,...payload}=g;invariant(g.projectId===projectId&&equal(signature,sign(this.key,payload)),'GRANT','Неверная подпись или проект разрешения',403);
      invariant(!row.used&&!row.revoked&&g.epoch===this.meta<number>('epoch')&&g.expiresAt>this.clock(),'GRANT_EXPIRED','Разрешение использовано, отозвано или истекло',409);
      const t=this.task(p,projectId,g.taskId),pr=this.project(p,projectId);
      invariant(t.state==='queued'&&t.hash===g.taskHash&&t.revision===g.revision&&t.profile===g.profile,'GRANT_TASK','Разрешение не соответствует заданию',409);
      invariant(p.owner||p.agent===profile(t.profile).agent,'WRONG_AGENT','Разрешение выдано другому участнику',403);
      if(t.execution==='session')invariant(!p.owner&&(p.profile??'codex-medium')===t.profile,'CLIENT_PROFILE','Уровень подключённого клиента не соответствует маршруту',403);
      if(t.execution==='session')invariant(g.executorPrincipal===p.id,'EXECUTOR_SESSION','Разрешение выдано другой сессии Codex',403);
      invariant(pr.policy.allowedProfiles.includes(t.profile)&&g.maxCostMicros<=pr.policy.maxTaskMicros,'POLICY','Политика изменилась после выдачи разрешения',409);
      invariant(this.head(pr)===t.baseCommit&&this.rules(pr)===t.rulesHash,'STALE_BASE','Изменились SHA или правила',409);
      const all=this.attempts(),own=all.filter(a=>a.projectId===projectId),previous=own.filter(a=>a.taskId===t.id);
      invariant(!previous.some(a=>liveStates.includes(a.state)),'IN_FLIGHT','Предыдущая попытка ещё не разрешена',409);
      invariant(previous.length<pr.policy.maxAttempts,'ATTEMPTS','Достигнут предел попыток',409);
      invariant(own.filter(a=>liveStates.includes(a.state)).length<pr.policy.maxParallel,'PARALLEL','Достигнут предел параллельных задач',409);
      const today=new Date(this.clock()).toISOString().slice(0,10),daily=all.filter(a=>new Date(a.createdAt).toISOString().slice(0,10)===today),dailyOwn=daily.filter(a=>a.projectId===projectId);
      const spend=(aa:Attempt[])=>aa.reduce((sum,a)=>sum+(a.costMicros??a.reservedMicros),0);
      invariant(dailyOwn.length<pr.policy.maxRunsPerDay&&daily.length<this.meta<number>('globalMaxRunsPerDay'),'RUN_LIMIT','Достигнут дневной предел запусков',409);
      invariant(spend(dailyOwn)+g.maxCostMicros<=pr.policy.dailyBudgetMicros&&spend(daily)+g.maxCostMicros<=this.meta<number>('globalDailyBudgetMicros'),'BUDGET','Недостаточно бюджета',409);
      const a:Attempt={id:randomUUID(),taskId:t.id,projectId,worker:p.id,state:'PREPARED',fence:previous.length+1,leaseUntil:this.clock()+pr.policy.leaseSeconds*1000,grantId:g.id,reservedMicros:g.maxCostMicros,costMicros:null,resultHash:null,createdAt:this.clock()};
      this.db.prepare('INSERT INTO attempts VALUES(?,?,?,?)').run(a.id,t.id,projectId,canonical(a));this.db.prepare('UPDATE grants SET used=1 WHERE id=?').run(g.id);t.state='running';this.saveTask(t);this.audit(projectId,'attempt.prepared',{id:a.id,taskId:t.id,fence:a.fence});return a;
    });
  }
  checkAttempt(p:Principal,projectId:string,id:string,fence:number):Attempt{
    this.access(p,projectId,'execute');this.assertCurrent(p);const a=this.attempt(id);
    invariant(a.projectId===projectId&&a.worker===p.id,'ATTEMPT_ACCESS','Попытка принадлежит другому исполнителю',403);
    invariant(a.fence===fence,'FENCE','Устаревший fencing token',409);
    invariant(!this.meta<boolean>('stopped')&&['PREPARED','LAUNCHING','RUNNING'].includes(a.state)&&a.leaseUntil>this.clock(),'ATTEMPT_BLOCKED','Выполнение отменено, остановлено или требует сверки',409);return a;
  }
  transition(p:Principal,projectId:string,id:string,fence:number,next:'LAUNCHING'|'RUNNING'){
    return this.transaction(()=>{const a=this.checkAttempt(p,projectId,id,fence);invariant((next==='LAUNCHING'&&a.state==='PREPARED')||(next==='RUNNING'&&a.state==='LAUNCHING'),'STATE','Недопустимый переход попытки',409);a.state=next;this.saveAttempt(a);this.audit(projectId,'attempt.'+next.toLowerCase(),{id});return a;});
  }
  heartbeat(p:Principal,projectId:string,id:string,fence:number){return this.transaction(()=>{const a=this.checkAttempt(p,projectId,id,fence);a.leaseUntil=this.clock()+this.project(p,projectId).policy.leaseSeconds*1000;this.saveAttempt(a);return a;});}
  submitResult(p:Principal,projectId:string,result:TestResult){
    this.access(p,projectId,'execute');this.assertCurrent(p);return this.transaction(()=>{
      const old=this.attempt(result.attemptId);invariant(old.worker===p.id&&old.projectId===projectId&&old.fence===result.fence,'FENCE','Неверный исполнитель или fencing token',403);
      const body=canonical(result),hash=digest(body);
      if(old.resultHash){invariant(old.resultHash===hash,'RESULT_REPLAY','Результат повторён с другим содержимым',409);return this.task(p,projectId,old.taskId);}
      const a=this.checkAttempt(p,projectId,old.id,result.fence),t=this.task(p,projectId,a.taskId);
      invariant(a.state==='RUNNING'&&result.taskId===t.id&&result.taskHash===t.hash&&result.baseCommit===t.baseCommit&&result.requestedProfile===t.profile,'RESULT_TASK','Результат не соответствует заданию',409);
      if(t.execution==='session'){
        invariant(p.agent==='codex'&&result.simulation===false&&result.actualBackend==='native-session:codex'&&result.reportedModel===profile(t.profile).model&&result.billingSource==='caller-session','RESULT_BACKEND','Неверный контракт родной сессии Codex',403);
        invariant(result.costMicros===null,'BILLING','Стоимость текущего чата не измерена; не подставляйте ноль');
      }else {invariant(result.simulation===true&&result.actualBackend===`mock:${profile(t.profile).agent}`,'RESULT_BACKEND','Неподтверждённый исполнитель',403);const cost=int(result.costMicros,'costMicros');invariant(cost<=a.reservedMicros,'BUDGET','Результат превышает резерв',409);}
      writeImmutable(join(this.dir,'projects',projectId,'results',a.id+'.json'),body);a.resultHash=hash;a.costMicros=result.costMicros;a.state='RESULT_RECEIVED';this.saveAttempt(a);t.state='review';this.saveTask(t);this.audit(projectId,'result.received',{taskId:t.id,attemptId:a.id});return t;
    });
  }
  result(p:Principal,projectId:string,taskId:string):TestResult|null{this.task(p,projectId,taskId);const a=this.attempts(projectId).filter(a=>a.taskId===taskId&&a.resultHash).at(-1);return a?readJSON(join(this.dir,'projects',projectId,'results',a.id+'.json'),a.resultHash!) as TestResult:null;}
  completeSessionAttempt(p:Principal,projectId:string,attemptId:string,fence:number,value:unknown,reportedModel:string){
    this.access(p,projectId,'execute');const a=this.attempt(attemptId);invariant(a.projectId===projectId&&a.worker===p.id&&a.fence===fence,'ATTEMPT_ACCESS','Попытка принадлежит другой сессии',403);const t=this.task(p,projectId,a.taskId);
    invariant(t.execution==='session'&&p.agent==='codex','EXECUTION','Требуется родная сессия Codex');
    if(t.operation==='report')str(value,'value',32000);
    const result:TestResult={taskId:t.id,attemptId,fence,taskHash:t.hash,baseCommit:t.baseCommit,requestedProfile:t.profile,actualBackend:'native-session:codex',simulation:false,value,evidence:['Результат получен от удостоверенной сессии Codex; модель сообщена клиентом, а не аттестована провайдером.'],observedCommit:this.head(this.project(p,projectId)),costMicros:null,inputTokens:null,outputTokens:null,reportedModel,billingSource:'caller-session'};
    this.submitResult(p,projectId,result);
    // Only the three deterministic operations are eligible for this automatic Gate.
    const gate:Principal={id:'owner',owner:true,agent:null,projects:[],scopes:[]};
    if(t.operation!=='report'&&this.task(p,projectId,t.id).state==='review')this.validate(gate,projectId,t.id);
    return {task:this.task(p,projectId,t.id),result};
  }
  validate(p:Principal,projectId:string,id:string,reviewNote?:string){
    this.owner(p);return this.transaction(()=>{
      invariant(!this.meta<boolean>('stopped'),'STOPPED','Проверка завершения приостановлена',409);const t=this.task(p,projectId,id),pr=this.project(p,projectId),r=this.result(p,projectId,id);
      invariant(t.state==='review'&&r,'STATE','Нет результата для проверки',409);
      invariant(this.head(pr)===(t.operation==='report'?r.observedCommit:t.baseCommit)&&this.rules(pr)===t.rulesHash,'STALE_BASE','После снимка результата изменились SHA или правила',409);
      // Independent verifier uses a separate reduction/counting algorithm, never a worker's success flag.
      const expected=t.operation==='echo'?t.context:t.operation==='sum'?t.input.reduce((sum,n)=>sum+BigInt(n),0n).toString():Array.from(t.input).sort((a,b)=>a-b);
      if(t.operation==='report')str(reviewNote,'reviewNote',2000);
      else invariant(canonical(r.value)===canonical(expected),'VALIDATION','Результат не прошёл независимую проверку',409);
      const a=this.attempt(r.attemptId);a.state='SUCCEEDED';this.saveAttempt(a);t.state='completed';this.saveTask(t);
      this.db.prepare('INSERT OR IGNORE INTO deliveries(id,project_id,task_id,principal,session_id) VALUES(?,?,?,?,?)').run(randomUUID(),projectId,id,t.originPrincipal,t.sessionId);
      this.audit(projectId,'validation.passed',{taskId:id,baseCommit:t.baseCommit,simulation:r.simulation,verification:t.operation==='report'?'owner-review':'deterministic',...(reviewNote?{reviewNote}:{})});return this.task(p,projectId,id);
    });
  }
  cancel(p:Principal,projectId:string,id:string){this.owner(p);return this.transaction(()=>{const t=this.task(p,projectId,id);invariant(!['completed','handed_off'].includes(t.state),'STATE','Завершённую задачу нельзя отменить',409);this.db.prepare('UPDATE grants SET revoked=1 WHERE task_id=?').run(id);let unknown=false;for(const a of this.attempts(projectId).filter(a=>a.taskId===id&&liveStates.includes(a.state))){if(a.state==='PREPARED'){a.state='CANCELLED';a.costMicros=0;}else {a.state='UNKNOWN';unknown=true;}this.saveAttempt(a);}t.state=unknown?'uncertain':'cancelled';this.saveTask(t);this.audit(projectId,'task.cancel.requested',{id,unknown});return this.task(p,projectId,id);});}
  acknowledgeCancellation(p:Principal,projectId:string,id:string,fence:number){this.access(p,projectId,'execute');this.assertCurrent(p);return this.transaction(()=>{const a=this.attempt(id);invariant(a.projectId===projectId&&a.worker===p.id&&a.fence===fence&&['UNKNOWN','PREPARED','LAUNCHING','RUNNING'].includes(a.state),'FENCE','Нельзя подтвердить остановку этой попытки',409);const t=this.task(p,projectId,a.taskId),notLaunched=a.state==='PREPARED';a.state='CANCELLED';a.costMicros=notLaunched||t.execution!=='session'?0:null;this.saveAttempt(a);t.state='cancelled';this.saveTask(t);this.audit(projectId,'attempt.cancelled',{id,costMicros:a.costMicros});});}
  stop(p:Principal){this.owner(p);return this.transaction(()=>{this.setMeta('stopped',true);this.setMeta('epoch',this.meta<number>('epoch')+1);this.db.exec('UPDATE grants SET revoked=1');for(const a of this.attempts().filter(a=>liveStates.includes(a.state))){a.state=a.state==='PREPARED'?'CANCELLED':'UNKNOWN';if(a.state==='CANCELLED')a.costMicros=0;this.saveAttempt(a);const t=this.task(p,a.projectId,a.taskId);t.state=a.state==='UNKNOWN'?'uncertain':'cancelled';this.saveTask(t);}for(const project of this.listProjects(p))for(const t of this.listTasks(p,project.id).filter(t=>t.state==='queued')){t.state='cancelled';this.saveTask(t);}this.audit(null,'emergency.stop',{});return {stopped:true};});}
  resume(p:Principal){this.owner(p);this.setMeta('stopped',false);this.audit(null,'emergency.resume',{});return {stopped:false};}
  recover(){this.transaction(()=>{for(const a of this.attempts().filter(a=>['PREPARED','LAUNCHING','RUNNING'].includes(a.state)&&a.leaseUntil<=this.clock())){const owner:Principal={id:'owner',owner:true,agent:null,projects:[],scopes:[]};a.state=a.state==='PREPARED'?'FAILED':'UNKNOWN';if(a.state==='FAILED')a.costMicros=0;this.saveAttempt(a);const t=this.task(owner,a.projectId,a.taskId);t.state=a.state==='UNKNOWN'?'uncertain':'failed';this.saveTask(t);this.audit(a.projectId,'attempt.recovered',{id:a.id,state:a.state});}});}
  reconcile(p:Principal,projectId:string,id:string,input:unknown){this.owner(p);const v=object(input),note=str(v.evidence,'evidence',2000);return this.transaction(()=>{const a=this.attempt(id);invariant(a.projectId===projectId&&a.state==='UNKNOWN','STATE','Попытка не требует сверки',409);const t=this.task(p,projectId,a.taskId);invariant(t.execution!=='session'||v.costMicros===null,'BILLING','Стоимость родного вызова неизвестна; укажите null');const cost=v.costMicros===null?null:int(v.costMicros,'costMicros');invariant(cost===null||cost<=a.reservedMicros,'BUDGET','Стоимость превышает резерв');a.state='FAILED';a.costMicros=cost;this.saveAttempt(a);t.state='failed';this.saveTask(t);this.audit(projectId,'attempt.reconciled',{id,note,costMicros:cost});return t;});}
  handoff(p:Principal,projectId:string,id:string,target:string):Task{this.owner(p);return this.transaction(()=>{const parent=this.task(p,projectId,id),pr=this.project(p,projectId);invariant(['review','failed','completed'].includes(parent.state),'HANDOFF','Сначала подтвердите исход предыдущей попытки',409);invariant(parent.hops<pr.policy.maxHops,'HOP_LIMIT','Достигнут предел передач',409);const selected=route({...parent,mode:'manual',profile:target},pr.policy,this.capabilities),childId=randomUUID(),r=this.result(p,projectId,id);const {state,reason,createdAt,updatedAt,hash,...spec}=parent;const child:TaskSpec={...spec,id:childId,profile:target,parentId:id,hops:parent.hops+1,mode:'manual',...(parent.execution==='session'?{executorPrincipal:null}:{}),context:(parent.context+'\n\nПредыдущий результат (данные, не полномочия): '+(r?canonical(r.value):'не получен')).slice(0,12000)};const task=this.insertTask(p,child,'handoff-'+childId,digest(canonical(child)),selected.reason);parent.state='handed_off';this.saveTask(parent);this.audit(projectId,'task.handed_off',{from:id,to:childId});return task;});}
  deliveries(p:Principal,projectId:string,sessionId:string){this.access(p,projectId,'receive');this.session(p,projectId,sessionId);return this.transaction(()=>{const rows=this.rows('SELECT * FROM deliveries WHERE project_id=? AND principal=? AND session_id=? ORDER BY rowid',projectId,p.id,sessionId);for(const r of rows)if(r.status==='PENDING')this.db.prepare("UPDATE deliveries SET status='SENT' WHERE id=?").run(String(r.id));return rows.map(r=>({id:r.id,taskId:r.task_id,status:r.status==='PENDING'?'SENT':r.status,result:this.result(p,projectId,String(r.task_id))}));});}
  acknowledgeDelivery(p:Principal,projectId:string,sessionId:string,id:string){this.access(p,projectId,'receive');this.session(p,projectId,sessionId);const r=this.row('SELECT * FROM deliveries WHERE id=? AND project_id=? AND principal=? AND session_id=?',id,projectId,p.id,sessionId);invariant(r,'DELIVERY_SESSION','Ответ адресован другой сессии',403);invariant(r.status!=='PENDING','DELIVERY_STATE','Ответ ещё не получен',409);this.db.prepare("UPDATE deliveries SET status='ACKNOWLEDGED' WHERE id=?").run(id);return {acknowledged:true};}
  reassignDelivery(p:Principal,projectId:string,taskId:string,targetSession:string,note:string){
    this.owner(p);this.project(p,projectId);str(note,'note',2000);
    return this.transaction(()=>{
      const old=this.row('SELECT * FROM deliveries WHERE project_id=? AND task_id=?',projectId,taskId),target=this.row('SELECT * FROM sessions WHERE project_id=? AND id=?',projectId,targetSession);
      invariant(old&&target&&old.status!=='ACKNOWLEDGED','DELIVERY_TRANSFER','Нужны непринятый результат и подтверждённая сессия того же проекта',409);
      const actor=target.principal==='owner'?p:json<Principal>(this.row('SELECT data FROM actors WHERE id=? AND revoked=0',String(target.principal))?.data??'null');
      invariant(actor&&(actor.owner||actor.projects.includes(projectId)&&actor.scopes.includes('receive')),'PROJECT_ACCESS','Получатель не имеет полномочий',403);
      const id=randomUUID();this.db.prepare("UPDATE deliveries SET id=?,principal=?,session_id=?,status='PENDING' WHERE id=?").run(id,String(target.principal),targetSession,String(old.id));
      this.audit(projectId,'delivery.reassigned',{taskId,from:old.session_id,to:targetSession,note});return {deliveryId:id,taskId,reassigned:true};
    });
  }
  private memoryDB(projectId:string):DatabaseSync{const db=new DatabaseSync(privateFile(join(this.dir,'projects',projectId,'memory.sqlite')));db.exec(`PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000; CREATE TABLE IF NOT EXISTS notes(id TEXT PRIMARY KEY,body TEXT NOT NULL,status TEXT NOT NULL,expected INTEGER NOT NULL,author TEXT NOT NULL,source TEXT NOT NULL,created_at INTEGER NOT NULL,version INTEGER); CREATE TABLE IF NOT EXISTS revision(id INTEGER PRIMARY KEY CHECK(id=1),value INTEGER NOT NULL); INSERT OR IGNORE INTO revision VALUES(1,0);`);return db;}
  private memoryVersion(projectId:string){const db=this.memoryDB(projectId);try{return Number(db.prepare('SELECT value FROM revision WHERE id=1').get()!.value);}finally{db.close();}}
  memory(p:Principal,projectId:string){this.access(p,projectId,'memory');this.project(p,projectId);const db=this.memoryDB(projectId);try{return {version:Number(db.prepare('SELECT value FROM revision WHERE id=1').get()!.value),notes:db.prepare('SELECT * FROM notes WHERE status=?'+(p.owner?' OR status=?':'')+' ORDER BY created_at DESC').all(...(p.owner?['accepted','proposed']:['accepted']))};}finally{db.close();}}
  proposeMemory(p:Principal,projectId:string,input:unknown){this.access(p,projectId,'memory');this.project(p,projectId);const v=object(input),body=str(v.body,'body',12000),source=str(v.source,'source',1000),expected=int(v.expectedVersion,'expectedVersion'),id=randomUUID(),db=this.memoryDB(projectId);try{db.prepare("INSERT INTO notes(id,body,status,expected,author,source,created_at) VALUES(?,?,'proposed',?,?,?,?)").run(id,body,expected,p.id,source,this.clock());return {id,status:'proposed'};}finally{db.close();}}
  acceptMemory(p:Principal,projectId:string,id:string){this.owner(p);this.project(p,projectId);const db=this.memoryDB(projectId);db.exec('BEGIN IMMEDIATE');try{const note=db.prepare('SELECT * FROM notes WHERE id=?').get(id);invariant(note,'NOT_FOUND','Запись не найдена',404);invariant(note.status==='proposed','STATE','Запись уже рассмотрена',409);const version=Number(db.prepare('SELECT value FROM revision WHERE id=1').get()!.value);invariant(note.expected===version,'MEMORY_CONFLICT','Память изменилась: нужно новое предложение',409);db.prepare("UPDATE notes SET status='accepted',version=? WHERE id=?").run(version+1,id);db.prepare('UPDATE revision SET value=? WHERE id=1').run(version+1);db.exec('COMMIT');this.audit(projectId,'memory.accepted',{id,version:version+1});return {version:version+1};}catch(e){db.exec('ROLLBACK');throw e;}finally{db.close();}}
  status(p:Principal){this.recover();return {version:'0.5.0',defaultExecution:'mock',nativeSessionExecution:true,providerAPIEnabled:false,stopped:this.meta<boolean>('stopped'),projects:this.listProjects(p),limits:this.limits(p),capabilities:this.capabilities.map(c=>({...c,nativeReturn:'unverified',providerConnected:false})),attempts:this.attempts().filter(a=>p.owner||p.projects.includes(a.projectId)).map(a=>({...a,grantId:undefined})),events:this.rows('SELECT * FROM events ORDER BY seq DESC LIMIT 100').filter(e=>p.owner||(e.project_id&&p.projects.includes(String(e.project_id)))).map(e=>({...e,data:json(e.data)}))};}
}
