// Bounded protocol check of an installed native backend. No login, model or daemon.
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,readFileSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {Bridge} from '../src/core.ts';
import {installCodex,installGraphicalMCP,codexBinary} from '../src/connect.ts';
import {openCodexHost} from '../src/codex-host.ts';
const args=process.argv.slice(2);assert.ok(args.length<=1,'Optional argument: installed Codex executable (e.g. the IDE extension binary)');
const dir=mkdtempSync(join(tmpdir(),'bridge-host-verification-')),root=join(dir,'synthetic'),home=join(dir,'codex');mkdirSync(root);mkdirSync(home);
const previous=process.env.CODEX_HOME;process.env.CODEX_HOME=home;
const b=new Bridge(join(dir,'state')),owner=b.authenticate(readFileSync(join(b.dir,'owner.token'),'utf8')),project=b.registerProject(owner,{name:'Synthetic backend check',root});
try{
 const connected=installCodex(b,owner,root,project.id,{localConfig:false});installGraphicalMCP(connected,{directory:home});
 const host=await openCodexHost({executable:args[0]??codexBinary(),timeoutMs:15000});try{
  const c=await host.read('config/read',{cwd:root,includeLayers:false}),inventory=await host.read('mcpServerStatus/list',{serverName:'agent_bridge',detail:'full'}),server=inventory.data.find(x=>x.name==='agent_bridge');
  assert.ok((c.config??c).mcp_servers?.agent_bridge);assert.ok(server);assert.equal(server.toolsError,null);
  for(const name of ['bridge_session','bridge_resume_session','bridge_context','bridge_consult'])assert.ok(server.tools[name]);
  console.log(JSON.stringify({passed:true,bridgeVersion:server.serverInfo.version,toolCount:Object.keys(server.tools).length,configParsed:true,graphicalClickThrough:false,modelTurnStarted:false,daemonStarted:false}));
 }finally{await host.close();}
}finally{b.close();if(previous===undefined)delete process.env.CODEX_HOME;else process.env.CODEX_HOME=previous;rmSync(dir,{recursive:true,force:true});}
