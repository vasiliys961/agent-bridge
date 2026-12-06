import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,writeFileSync,readFileSync,existsSync,chmodSync,rmSync,realpathSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {connectPilot} from '../src/codex-protocol.ts';

test('official stdio adapter contract isolates auth/config/env and cleans only its own temporary auth copy',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'bridge-protocol-')),fake=join(dir,'fake-codex'),home=join(dir,'isolated'),auth=join(dir,'original-auth.json');
 writeFileSync(auth,'{"synthetic_auth":true}');
 writeFileSync(fake,'#!'+process.execPath+`\nimport readline from 'node:readline';
 const lines=readline.createInterface({input:process.stdin});
 lines.on('line',line=>{const m=JSON.parse(line);if(m.id!==undefined&&m.method)process.stdout.write(JSON.stringify({id:m.id,result:m.method==='account/read'?{account:{type:'chatgpt'},apiEnvPresent:Boolean(process.env.OPENAI_API_KEY),codexHome:process.env.CODEX_HOME}:{}})+'\\n');});
 `);chmodSync(fake,0o700);const previous=process.env.OPENAI_API_KEY;process.env.OPENAI_API_KEY='synthetic-do-not-inherit';
 t.after(()=>{if(previous===undefined)delete process.env.OPENAI_API_KEY;else process.env.OPENAI_API_KEY=previous;rmSync(dir,{recursive:true,force:true});});
 const peer=await connectPilot(home,dir,{executable:fake,authFile:auth,timeoutMs:5000});
 try{const account=await peer.request('account/read');assert.equal(account.apiEnvPresent,false);assert.equal(account.codexHome,realpathSync(home));assert.equal(readFileSync(join(home,'auth.json'),'utf8'),readFileSync(auth,'utf8'));assert.match(readFileSync(join(home,'config.toml'),'utf8'),/forced_login_method="chatgpt"/);assert.throws(()=>peer.request('account/login/start'));}finally{await peer.close();}
 assert.equal(existsSync(join(home,'auth.json')),false);assert.equal(readFileSync(auth,'utf8'),'{"synthetic_auth":true}');
});
