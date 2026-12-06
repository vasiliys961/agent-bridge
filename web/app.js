const inboxOnly=new URLSearchParams(location.search).get('view')==='execution';
const $=id=>document.getElementById(id);
const profileNames={'codex-medium':'Codex Medium','codex-high':'Codex High','codex-xhigh':'Codex Extra High',chatgpt:'ChatGPT',dot:'Авдей / Dots','grok-high':'Grok 4.7 High',cursor:'Cursor Agent'};
const stateNames={proposed:'Маршрут предложен',queued:'Разрешено',running:'Выполняется',uncertain:'Исход неизвестен',review:'На проверке',completed:'Завершено',failed:'Ошибка',cancelled:'Отменено',handed_off:'Передано'};
const state={token:'',status:null,projectId:null,sessions:new Map(),tasks:[],jobs:[],memory:null,results:new Map(),view:'tasks',actor:null,draftId:crypto.randomUUID(),busy:new Set(),chatSessions:[]};
if(inboxOnly){document.querySelector('.composer').hidden=true;document.querySelector('.new-project').hidden=true;document.querySelector('.session-badge').textContent='Ответ → инициатору в Slack';}
let noticeTimer;
function notice(text,error=false){const n=$('notification');n.textContent=text;n.classList.toggle('error',error);n.hidden=false;clearTimeout(noticeTimer);noticeTimer=setTimeout(()=>n.hidden=true,6500);}
async function call(method,params={}){const res=await fetch('/api/rpc',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+state.token},body:JSON.stringify({method,params})});const data=await res.json();if(!data.ok)throw new Error(data.error.message);return data.result;}
function el(tag,text,cls){const node=document.createElement(tag);if(text!==undefined)node.textContent=text;if(cls)node.className=cls;return node;}
function action(text,fn,cls=''){const b=el('button',text,cls);b.type='button';b.addEventListener('click',()=>safe(fn));return b;}
async function safe(fn){try{return await fn();}catch(e){notice(e.message,true);}}
function money(micros){return '$'+(micros/1e6).toFixed(2);}
async function login(token){state.token=token;state.status=await call('status');$('login').hidden=true;$('app').hidden=false;await refresh();}
$('login-form').addEventListener('submit',e=>{e.preventDefault();void safe(()=>login($('access-key').value.trim()));});
const fragment=new URLSearchParams(location.hash.slice(1));const launchKey=fragment.get('key');if(launchKey){history.replaceState(null,'',location.pathname+location.search);void safe(()=>login(launchKey));}
for(const [id,name]of Object.entries(profileNames)){const option=el('option',name);option.value=id;$('task-profile').append(option);}
$('task-mode').addEventListener('change',()=>{if($('task-mode').value==='manual'&&!$('task-profile').value)$('task-profile').value='codex-medium';});
for(const tab of document.querySelectorAll('[data-view]'))tab.addEventListener('click',()=>{state.view=tab.dataset.view;for(const item of document.querySelectorAll('[data-view]'))item.setAttribute('aria-pressed',String(item===tab));for(const view of document.querySelectorAll('.view'))view.hidden=view.id!=='view-'+state.view;});
async function refresh(){
 state.status=await call('status');$('stop-banner').hidden=!state.status.stopped;$('emergency').textContent=state.status.stopped?'▶ Снять остановку':'■ Аварийная остановка';
 const list=$('projects');list.replaceChildren();
 for(const p of state.status.projects){const button=action('',async()=>{state.projectId=p.id;state.actor=null;$('actor-output').hidden=true;await refresh();});button.setAttribute('aria-current',String(p.id===state.projectId));button.append(el('strong',p.name),el('small','Собственная память и задачи'));list.append(button);}
 if(!state.projectId&&state.status.projects.length){state.projectId=state.status.projects[0].id;return refresh();}
 const project=state.status.projects.find(p=>p.id===state.projectId);$('workspace').hidden=!project;if(!project)return;
 $('project-title').textContent=project.name;$('project-subtitle').textContent=inboxOnly?'Поручение уже получено. Проверьте его и подтвердите один запуск.':'Локальный проект · самостоятельное разрешение для каждого запуска';
 if(!state.sessions.has(project.id)){const s=await call('session.register',{projectId:project.id,label:'Веб-интерфейс владельца'});state.sessions.set(project.id,s.id);}
 const [tasks,memory,chats,jobs]=await Promise.all([call('task.list',{projectId:project.id}),call('memory.get',{projectId:project.id}),call('session.list',{projectId:project.id}),call('execution.list',{projectId:project.id})]);state.jobs=jobs;state.tasks=tasks;state.memory=memory;state.chatSessions=chats;
 const attempts=state.status.attempts.filter(a=>a.projectId===project.id),today=new Date().toISOString().slice(0,10),daily=attempts.filter(a=>new Date(a.createdAt).toISOString().slice(0,10)===today);
 $('metric-completed').textContent=tasks.filter(t=>t.state==='completed').length;$('metric-runs').textContent=daily.length+' / '+project.policy.maxRunsPerDay;$('metric-cost').textContent=daily.some(a=>a.costMicros===null)?'не измерен':money(daily.reduce((s,a)=>s+(a.costMicros??0),0));
 $('create-task').disabled=state.status.stopped;
 if(document.activeElement.closest('#limits-form')===null){$('limit-runs').value=project.policy.maxRunsPerDay;$('limit-parallel').value=project.policy.maxParallel;$('limit-budget').value=project.policy.dailyBudgetMicros/1e6;}
 const completed=tasks.filter(t=>['review','completed','handed_off'].includes(t.state));await Promise.all(completed.map(async t=>{if(!state.results.has(t.id)){const detail=await call('task.get',{projectId:project.id,taskId:t.id});if(detail.result)state.results.set(t.id,detail.result);}}));
 renderTasks();renderMemory();renderEvents();
 const replies=await call('delivery.receive',{projectId:project.id,sessionId:state.sessions.get(project.id)});
 for(const reply of replies)if(reply.status!=='ACKNOWLEDGED')await call('delivery.ack',{projectId:project.id,sessionId:state.sessions.get(project.id),deliveryId:reply.id});
}
function renderTasks(){
 const list=$('tasks');list.replaceChildren();const visible=inboxOnly?state.tasks.filter(t=>state.jobs.some(j=>j.taskId===t.id)):state.tasks;$('task-count').textContent=visible.length+' задач';
 if(!visible.length){list.append(el('div',inboxOnly?'Ожидаем поручение из чата. Создавать задачу вручную не нужно.':'Создайте первую задачу. Сначала увидите выбранный маршрут, затем сможете выполнить её один раз.','empty'));return;}
 for(const task of visible){
  const job=state.jobs.find(j=>j.taskId===task.id);const jobNames={PENDING:'Ожидает подтверждения',STARTING:'Запуск Codex',COMPLETED:'Результат проверен',FAILED:'Запуск остановлен',UNKNOWN:'Нужна сверка — повтор запрещён'};
  const card=el('article',undefined,'task-card');card.dataset.taskId=task.id;
  const header=el('div',undefined,'task-header'),title=el('div');title.append(el('h3',job?'Поручение: '+(task.operation==='sum'?'сложить ':'отсортировать ')+task.input.join(', '):task.title));const badge=el('span',job?jobNames[job.state]:stateNames[task.state]??task.state,'state');if(task.state==='completed')badge.classList.add('success');if(task.state==='uncertain')badge.classList.add('warning');header.append(title,badge);card.append(header);
  card.append(el('p',(profileNames[task.profile]??task.profile)+(task.execution==='session'?' · родная сессия Codex · ':' · тестовый адаптер · ')+task.reason,'route'));if(task.context)card.append(el('p',task.context,'context'));
  if(job){card.append(el('p','Источник: разрешённая ветка Slack. Ответ вернётся в эту же ветку.','context'));const details=el('details');details.append(el('summary','Технические сведения'),el('p','Slack: '+job.source.workspace+' / '+job.source.channel+'; автор: '+job.source.author+'; ветка: '+job.source.thread+'; доставка: '+job.delivery,'context'));card.append(details);if(job.error){card.append(el('p',(job.error.modelStarted?'Исход модельного вызова требует сверки.':'Не удалось подготовить чат Codex. Модель не запускалась.')+' Повтор отключён. Дополнительно назначать исполнителя не нужно.','context'));details.append(el('p','Этап: '+job.error.stage+'; код: '+job.error.code,'context'));}}
  if(!job&&task.execution==='session'&&task.originPrincipal==='owner'&&['proposed','queued'].includes(task.state))card.append(el('p','Поручение сохранено в диспетчерской. Автоматическая отправка в родной чат пока не подключена.','context'));
  const result=state.results.get(task.id);if(result){const r=el('div',undefined,'result');r.append(el('div','РЕЗУЛЬТАТ · '+result.actualBackend+(result.simulation?' · тестовый адаптер':' · расход родного чата не измерен Bridge'),'result-label'),el('pre',typeof result.value==='string'?result.value:JSON.stringify(result.value,null,2)));card.append(r);}
  const actions=el('div',undefined,'task-actions'),params={projectId:state.projectId,taskId:task.id};
  const invoke=async(method,extra={})=>{await call(method,{...params,...extra});await refresh();};
  if(['proposed','failed'].includes(task.state)){
   if(job){const run=action(state.busy.has(task.id)?'Codex выполняет…':'Подтвердить и запустить Codex',async()=>{if(state.busy.has(task.id))return;state.busy.add(task.id);renderTasks();try{await call('execution.launch',{projectId:state.projectId,jobId:job.id,expectedHash:job.taskHash,confirmed:true});notice('Результат проверен и готов для возврата инициатору.');}finally{state.busy.delete(task.id);await refresh();}},'primary');run.disabled=state.status.stopped||state.busy.has(task.id)||job.state!=='PENDING'||job.expiresAt<=Date.now();if(['PENDING','STARTING'].includes(job.state))actions.append(run);card.append(el('p','Один ограниченный вызов Medium по подписке ChatGPT. Расход не измерен. Без команд и файловых изменений.','context'));}
   else if(task.execution==='session'){const approve=action('Разрешить выполнение в чате Codex',async()=>{await invoke('task.approve');notice('Разрешение выдано. Codex может взять задачу в своём чате через MCP.');},'primary');approve.disabled=state.status.stopped;actions.append(approve);}
   else {
   const run=action(state.busy.has(task.id)?'Выполняется…':'Выполнить один раз',async()=>{
    if(state.busy.has(task.id))return;state.busy.add(task.id);renderTasks();const currentProject=state.projectId;const progress=setTimeout(()=>void safe(refresh),120);
    try{await call('task.run',params);notice('Тестовый результат получен. Теперь выполните независимую проверку.');}finally{clearTimeout(progress);state.busy.delete(task.id);if(state.projectId===currentProject)await refresh();}
   },'primary');run.disabled=state.status.stopped||state.busy.has(task.id)||task.mode==='council';actions.append(run);
   }
  }
  if(task.state==='review'){const b=action('Проверить и принять',async()=>{let reviewNote;if(task.operation==='report'){reviewNote=window.prompt('После проверки результата и изменений укажите основание принятия. Автоматическая проверка качества кода не выполнялась.');if(!reviewNote?.trim())return;}await invoke('task.validate',reviewNote?{reviewNote}:{});notice('Независимая проверка пройдена. Ответ доступен в исходной сессии.');},'primary');b.disabled=state.status.stopped;actions.append(b);}
  if(!inboxOnly&&['proposed','queued','running','review','uncertain','failed'].includes(task.state))actions.append(action('Отменить',()=>invoke('task.cancel')));
  if(['review','completed','failed'].includes(task.state)){
   const select=el('select');select.setAttribute('aria-label','Передать задачу другому исполнителю');select.append(el('option','Передать задачу…'));for(const [id,name]of Object.entries(profileNames)){const o=el('option',name);o.value=id;select.append(o);}select.addEventListener('change',()=>{if(select.selectedIndex>0)void safe(()=>invoke('task.handoff',{profile:select.value}));});actions.append(select);
  }
  if(task.state==='uncertain'){
   const attempt=state.status.attempts.filter(a=>a.taskId===task.id&&a.state==='UNKNOWN').at(-1);
   if(attempt)actions.append(action('Зафиксировать сверку',async()=>{const evidence=window.prompt('Укажите подтверждение завершения старой попытки. Это ручная запись владельца; автоматического повтора не будет.');if(evidence?.trim())await invoke('attempt.reconcile',{attemptId:attempt.id,evidence,costMicros:task.execution==='session'?null:0});}));
  }
  if(task.execution==='session'&&task.state==='completed'&&result){
   const recipient=el('select');recipient.setAttribute('aria-label','Новый родной чат для сохранённого результата');recipient.append(el('option','Восстановить доставку в чат…'));
   for(const chat of state.chatSessions){const option=el('option',chat.label+' · '+(profileNames[chat.profile]??chat.agent)+(chat.connected?' · подключён':''));option.value=chat.id;recipient.append(option);}
   const transfer=action('Подтвердить перенос доставки',async()=>{if(recipient.selectedIndex===0)return;const target=state.chatSessions.find(x=>x.id===recipient.value);if(!window.confirm('Передать сохранённый результат в «'+target.label+'»? Задача повторно выполняться не будет. Используйте только при утрате исходной привязки.'))return;await invoke('delivery.reassign',{targetSession:target.id,note:'Владелец выбрал получателя в диспетчерской и подтвердил перенос сохранённой доставки'});notice('Доставка переназначена. Получите результат в выбранном чате.');});
   actions.append(recipient,transfer);
  }
  if(task.mode==='council')card.append(el('p','Консилиум сохранён как план. Независимые заключения требуют отдельных ограниченных запусков.','context'));
  if(actions.children.length)card.append(actions);list.append(card);
 }
}
function renderMemory(){const list=$('memory-notes');list.replaceChildren();for(const note of state.memory.notes){const card=el('article',undefined,'note');card.append(el('p',note.body),el('div',(note.status==='accepted'?'Принято · версия '+note.version:'Предложение, ожидает проверки')+' · '+note.source,'meta'));if(note.status==='proposed')card.append(action('Принять запись',async()=>{await call('memory.accept',{projectId:state.projectId,noteId:note.id});await refresh();}));list.append(card);}if(!list.children.length)list.append(el('div','Память этого проекта пока пуста.','empty'));}
function renderEvents(){const list=$('events');list.replaceChildren();for(const event of state.status.events.filter(e=>e.project_id===state.projectId||e.project_id===null)){const item=el('li'),body=el('div');body.append(el('strong',event.kind),el('pre',JSON.stringify(event.data)));item.append(el('time',new Date(event.created_at).toLocaleTimeString('ru-RU'),'muted small'),body);list.append(item);}}
$('refresh').addEventListener('click',()=>void safe(refresh));
$('emergency').addEventListener('click',()=>void safe(async()=>{await call(state.status.stopped?'resume':'stop');await refresh();notice(state.status.stopped?'Остановка включена. Текущие тестовые попытки отменяются.':'Остановка снята. Старые задачи автоматически не перезапускаются.');}));
$('task-form').addEventListener('submit',e=>{e.preventDefault();void safe(async()=>{
 const values=$('task-input').value.trim();const nums=values?values.split(/[,;\s]+/).map(Number):[];
 const params={projectId:state.projectId,title:$('task-title').value,context:$('task-context').value,mode:$('task-mode').value,complexity:$('task-complexity').value,operation:$('task-operation').value,execution:$('task-operation').value==='report'?'session':'mock',input:nums,delayMs:Number($('task-delay').value),messageId:state.draftId,sessionId:state.sessions.get(state.projectId)};if($('task-profile').value)params.profile=$('task-profile').value;
 $('create-task').disabled=true;try{await call('task.create',params);state.draftId=crypto.randomUUID();$('task-title').value='';$('task-context').value='';await refresh();notice('Задача создана. Проверьте маршрут и разрешите один запуск.');}finally{$('create-task').disabled=state.status.stopped;}
 });});
$('memory-form').addEventListener('submit',e=>{e.preventDefault();void safe(async()=>{await call('memory.propose',{projectId:state.projectId,body:$('memory-body').value,source:$('memory-source').value,expectedVersion:state.memory.version});$('memory-body').value='';$('memory-source').value='';await refresh();});});
$('limits-form').addEventListener('submit',e=>{e.preventDefault();void safe(async()=>{await call('project.policy',{projectId:state.projectId,policy:{maxRunsPerDay:Number($('limit-runs').value),maxParallel:Number($('limit-parallel').value),dailyBudgetMicros:Math.round(Number($('limit-budget').value)*1e6)}});await refresh();notice('Лимиты сохранены.');});});
$('project-form').addEventListener('submit',e=>{e.preventDefault();void safe(async()=>{const p=await call('project.register',{name:$('project-name').value,root:$('project-root').value});state.projectId=p.id;await refresh();});});
$('actor-form').addEventListener('submit',e=>{e.preventDefault();void safe(async()=>{state.actor=await call('actor.issue',{agent:$('actor-agent').value,projects:[state.projectId],scopes:['submit','memory','receive']});$('actor-token').value=state.actor.token;$('actor-output').hidden=false;});});
$('copy-token').addEventListener('click',()=>void safe(async()=>{await navigator.clipboard.writeText($('actor-token').value);notice('Ключ скопирован. Храните его вне репозитория.');}));
$('revoke-token').addEventListener('click',()=>void safe(async()=>{if(state.actor)await call('actor.revoke',{actorId:state.actor.principal.id});$('actor-token').value='';state.actor=null;$('actor-output').hidden=true;notice('Ключ отозван.');}));
