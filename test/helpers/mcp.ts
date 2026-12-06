import {spawn} from 'node:child_process';
import {createInterface} from 'node:readline';
import {once} from 'node:events';

export function mcpClient(state:string,tokenFile:string,project:string,hostThread?:string){
 const child=spawn(process.execPath,['src/cli.ts','mcp','--state-dir',state,'--token-file',tokenFile,'--project',project],{cwd:new URL('../..',import.meta.url),stdio:['pipe','pipe','pipe']});child.stderr.resume();
 const pending=new Map<number,{resolve:(v:any)=>void;reject:(e:Error)=>void;timer:NodeJS.Timeout}>();let id=0;
 const lines=createInterface({input:child.stdout});lines.on('line',line=>{const r=JSON.parse(line),p=pending.get(r.id);if(p){clearTimeout(p.timer);pending.delete(r.id);p.resolve(r.result);}});
 const request=(method:string,params:unknown={})=>new Promise<any>((resolve,reject)=>{const seq=++id,timer=setTimeout(()=>{pending.delete(seq);reject(new Error('MCP timeout'));},5000);pending.set(seq,{resolve,reject,timer});child.stdin.write(JSON.stringify({jsonrpc:'2.0',id:seq,method,params})+'\n');});
 const tool=async(name:string,args:unknown={},thread=hostThread)=>{const result=await request('tools/call',{name,arguments:args,...(thread?{_meta:{threadId:thread}}:{})});return {error:result.isError===true,value:JSON.parse(result.content[0].text)};};
 const close=async()=>{child.stdin.end();if(child.exitCode===null&&child.signalCode===null)await once(child,'exit');lines.close();for(const p of pending.values()){clearTimeout(p.timer);p.reject(new Error('closed'));}pending.clear();};
 return {request,tool,close};
}
