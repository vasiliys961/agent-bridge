import {defaultPolicy,invariant,int,object,strings,modes} from './domain.ts';
import type {Capability,Policy,Profile,TaskSpec} from './domain.ts';
export const profiles:Profile[]=[
 {id:'codex-medium',agent:'codex',model:'gpt-6.2-sol',effort:'medium',role:'developer',externalPaid:false,rank:1},
 {id:'codex-high',agent:'codex',model:'gpt-6.2-sol',effort:'high',role:'developer',externalPaid:false,rank:2},
 {id:'codex-xhigh',agent:'codex',model:'gpt-6.2-sol',effort:'xhigh',role:'developer',externalPaid:false,rank:3},
 {id:'chatgpt',agent:'chatgpt',model:'native-chatgpt',effort:null,role:'expert',externalPaid:false,rank:1},
 {id:'dot',agent:'dot',model:'native-dots',effort:null,role:'coordinator',externalPaid:false,rank:1},
 {id:'grok-high',agent:'grok',model:'grok-4.7',effort:'high',role:'reserve',externalPaid:false,rank:4},
 {id:'cursor',agent:'cursor',model:'explicit-backend-required',effort:null,role:'developer',externalPaid:false,rank:5},
 {id:'claude',agent:'claude',model:'permission-required',effort:null,role:'expert',externalPaid:true,rank:6},
 {id:'gemini',agent:'gemini',model:'permission-required',effort:null,role:'expert',externalPaid:true,rank:7},
];
export const mockCapabilities:Capability[]=profiles.filter(p=>!p.externalPaid).map(p=>({profile:p.id,backend:`mock:${p.agent}`,transport:'mock',estimateMicros:0}));
export function profile(id:string):Profile { const p=profiles.find(p=>p.id===id);invariant(p,'PROFILE','Неизвестный или исключённый профиль');return p; }
export function safeBackend(s:string):boolean{return !/composer|(^|[/:_. -])(auto|default|unknown)([/:_. -]|$)/i.test(s);}
export function parsePolicy(value:unknown,previous:Policy=defaultPolicy):Policy {
 const v=object(value),p={...previous};invariant(Object.keys(v).every(k=>Object.hasOwn(defaultPolicy,k)),'POLICY','Неизвестное поле политики');
 if('allowedProfiles'in v){p.allowedProfiles=strings(v.allowedProfiles,'allowedProfiles');p.allowedProfiles.forEach(id=>invariant(!profile(id).externalPaid,'PAID_DISABLED','Платные адаптеры не включены в локальный MVP',403));}
 for(const k of ['maxRunsPerDay','dailyBudgetMicros','maxTaskMicros','maxHops','maxParallel','leaseSeconds','maxAttempts'] as const)if(k in v)p[k]=int(v[k],k,['maxParallel','leaseSeconds','maxAttempts'].includes(k)?1:0);
 invariant(p.maxParallel<=8&&p.maxHops<=10&&p.leaseSeconds<=300&&p.maxAttempts<=5,'POLICY','Превышен защитный предел');return p;
}
export function route(input:Pick<TaskSpec,'mode'|'kind'|'complexity'>&{profile?:string},policy:Policy,caps:Capability[]=mockCapabilities){
 invariant(input.mode!=='manual'||input.profile,'MANUAL_ROUTE','Для ручного режима выберите исполнителя');
 let id=input.profile,reason='Прямой выбор пользователя';
 if(!id){id=input.kind==='research'?'chatgpt':input.kind==='coordinate'?'dot':input.mode==='maximum'||(input.mode!=='economy'&&input.complexity==='hard')?'codex-xhigh':input.mode!=='economy'&&input.complexity==='complex'?'codex-high':'codex-medium';reason=`Автовыбор по типу задачи, сложности и режиму: ${id}`;}
 const p=profile(id);invariant(!p.externalPaid,'PAID_DISABLED','Платные адаптеры отключены',403);invariant(policy.allowedProfiles.includes(id),'FORBIDDEN_PROFILE','Профиль запрещён политикой проекта',403);
 const cap=caps.find(c=>c.profile===id&&safeBackend(c.backend));
 return {profile:p,reason,available:!!cap,backend:cap?.backend??null,estimateMicros:cap?.estimateMicros??null};
}

export function recommendRoute(input:Pick<TaskSpec,'mode'|'kind'|'complexity'>&{profile?:string},policy:Policy){
 invariant(modes.includes(input.mode)&&['code','research','coordinate'].includes(input.kind)&&['routine','complex','hard'].includes(input.complexity),'ROUTE_INPUT','Некорректный режим, тип или сложность');
 const selected=route(input,policy);
 return {...selected,available:undefined,backend:undefined,estimateMicros:null,
  connection:selected.profile.agent==='codex'?'local MCP; caller-session execution':'native participant must be connected explicitly',
  benefit:selected.profile.id==='codex-medium'?'Основной исполнитель; умеренный расход лимита подписки.':selected.profile.id==='codex-high'?'Больше рассуждений для сложной задачи; расход лимита может вырасти.':selected.profile.id==='codex-xhigh'?'Разбор наиболее сложных зависимостей; повышенный расход лимита.':selected.profile.agent==='chatgpt'?'Исследования, архитектура и независимая экспертиза.':selected.profile.agent==='dot'?'Координация участников и состояния задач.':'Резервный исполнитель; не запускать параллельно при неизвестном исходе предыдущей попытки.',
  money:'Стоимость родных подписок Bridge не измеряет. Дополнительные API отключены.',
  action:input.mode==='council'?'plan-only; separate approval for each opinion':'proposal-only; exact local owner grant required',
  liveVerified:selected.profile.id==='codex-medium'};
}
