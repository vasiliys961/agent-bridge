export const modes = ['automatic', 'economy', 'recommend', 'manual', 'maximum', 'council'] as const;
export type Mode = typeof modes[number];
export type TaskState = 'proposed' | 'queued' | 'running' | 'uncertain' | 'review' | 'completed' | 'failed' | 'cancelled' | 'handed_off';
export type AttemptState = 'PREPARED' | 'LAUNCHING' | 'RUNNING' | 'UNKNOWN' | 'RESULT_RECEIVED' | 'SUCCEEDED' | 'FAILED' | 'CANCELLED';
export type Scope = 'submit' | 'execute' | 'memory' | 'receive' | 'connect' | 'context';
export interface Principal { id:string; owner:boolean; agent:string|null; projects:string[]; scopes:Scope[]; profile?:string; sessionScopes?:Scope[]; managedSession?:boolean; hostContext?:string; transport?:{id:string;generation:number} }
export interface Profile { id:string; agent:string; model:string; effort:string|null; role:string; externalPaid:boolean; rank:number }
export interface Policy { allowedProfiles:string[]; maxRunsPerDay:number; dailyBudgetMicros:number; maxTaskMicros:number; maxHops:number; maxParallel:number; leaseSeconds:number; maxAttempts:number }
export interface Project { id:string; name:string; root:string; gitDir:string|null; policy:Policy; createdAt:number }
export interface TaskSpec {
  version:1; id:string; projectId:string; revision:number; title:string; context:string;
  mode:Mode; kind:'code'|'research'|'coordinate'; complexity:'routine'|'complex'|'hard';
  profile:string; baseCommit:string|null; rulesHash:string; memoryVersion:number;
  operation:'sum'|'sort'|'echo'|'report'; input:number[]; delayMs:number;
  execution?:'mock'|'session';
  executorPrincipal?:string|null;
  sessionId:string; originPrincipal:string; parentId:string|null; rootId:string; hops:number;
}
export interface Task extends TaskSpec { state:TaskState; reason:string; createdAt:number; updatedAt:number; hash:string }
export interface Attempt { id:string; taskId:string; projectId:string; worker:string; state:AttemptState; fence:number; leaseUntil:number; grantId:string; reservedMicros:number; costMicros:number|null; resultHash:string|null; createdAt:number }
export interface TestResult { taskId:string; attemptId:string; fence:number; taskHash:string; baseCommit:string|null; requestedProfile:string; actualBackend:string; simulation:boolean; value:unknown; evidence:string[]; costMicros:number|null; inputTokens:number|null; outputTokens:number|null; reportedModel?:string; observedCommit?:string|null; billingSource?:'caller-session' }
export interface Capability { profile:string; backend:string; transport:'mock'; estimateMicros:number }
export class BridgeError extends Error { code:string; status:number; constructor(code:string,message:string,status=400){super(message);this.code=code;this.status=status;} }
export function invariant(value:unknown,code:string,message:string,status=400):asserts value { if(!value)throw new BridgeError(code,message,status); }
export function object(value:unknown):Record<string,unknown> { invariant(value!==null&&typeof value==='object'&&!Array.isArray(value),'INVALID','Ожидается объект');return value as Record<string,unknown>; }
export function str(value:unknown,name:string,max=12000):string { invariant(typeof value==='string'&&value.trim().length>0&&value.length<=max&&!value.includes('\0'),'INVALID',`Некорректное поле: ${name}`);return value; }
export function int(value:unknown,name:string,min=0,max=Number.MAX_SAFE_INTEGER):number { invariant(typeof value==='number'&&Number.isSafeInteger(value)&&value>=min&&value<=max,'INVALID',`Некорректное поле: ${name}`);return value; }
export function strings(value:unknown,name:string,max=100):string[] { invariant(Array.isArray(value)&&value.length<=max,'INVALID',`Некорректное поле: ${name}`);return [...new Set(value.map(x=>str(x,name,200)))]; }
export const defaultPolicy:Policy={allowedProfiles:['codex-medium','codex-high','codex-xhigh','chatgpt','dot','grok-high','cursor'],maxRunsPerDay:10,dailyBudgetMicros:0,maxTaskMicros:0,maxHops:3,maxParallel:1,leaseSeconds:30,maxAttempts:2};
