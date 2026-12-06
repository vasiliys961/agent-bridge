import {existsSync,readFileSync,mkdirSync,writeFileSync,renameSync,mkdtempSync,rmSync} from 'node:fs';
import {dirname,join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {homedir,tmpdir} from 'node:os';
import {execFileSync} from 'node:child_process';
import {invariant} from './domain.ts';
import {privateDir,privateFile} from './security.ts';

export const shellQuote=(s:string)=>"'"+s.replaceAll("'","'\\''")+"'";
const appleString=(s:string)=>'"'+s.replaceAll('\\','\\\\').replaceAll('"','\\"')+'"';
export function installDesktop(stateDir:string,desktop=join(homedir(),'Desktop')){
 invariant(process.platform==='darwin','PLATFORM','Ярлык предназначен для macOS');
 const root=resolve(dirname(fileURLToPath(import.meta.url)),'..'),cli=join(root,'src/cli.ts'),command=[process.execPath,cli,'--state-dir',stateDir].map(shellQuote).join(' ');
 const app=join(desktop,'Agent Bridge.app'),marker=join(app,'Contents/Resources/agent-bridge-managed.json');
 if(existsSync(app)){invariant(existsSync(marker)&&JSON.parse(readFileSync(marker,'utf8')).managed==='agent-bridge','DESKTOP_EXISTS','На рабочем столе уже есть чужой Agent Bridge.app');renameSync(app,join(privateDir(join(stateDir,'launcher-backups')),'Agent Bridge-'+Date.now()+'.app'));}
 const temp=mkdtempSync(join(tmpdir(),'bridge-launcher-'));
 try{
  const source=readFileSync(new URL('../packaging/AgentBridge.applescript',import.meta.url),'utf8').replace('__BRIDGE_COMMAND__',appleString(command));writeFileSync(join(temp,'launcher.applescript'),source,{mode:0o600});mkdirSync(desktop,{recursive:true});execFileSync('/usr/bin/osacompile',['-o',app,join(temp,'launcher.applescript')],{timeout:20000});
  const infoPath=join(app,'Contents/Info.plist'),info=JSON.parse(execFileSync('/usr/bin/plutil',['-convert','json','-o','-',infoPath],{encoding:'utf8'}));
  info.CFBundleIdentifier='local.agent-bridge.desktop';info.CFBundleVersion='0.5.0';info.CFBundleShortVersionString='0.5.0';
  for(const key of Object.keys(info))if(key.startsWith('NS')&&key.endsWith('UsageDescription'))delete info[key];
  info.NSAppleEventsUsageDescription='Agent Bridge открывает отдельное окно Terminal для вашего чата Codex или локальной диспетчерской.';
  writeFileSync(infoPath,JSON.stringify(info));execFileSync('/usr/bin/plutil',['-convert','xml1',infoPath]);
  mkdirSync(dirname(marker),{recursive:true});writeFileSync(marker,JSON.stringify({managed:'agent-bridge',root,stateDir}));
  execFileSync('/usr/bin/codesign',['--force','--sign','-',app],{timeout:20000,stdio:'pipe'});
 }finally{rmSync(temp,{recursive:true,force:true});}
 // Prepared outside ~/Library/LaunchAgents; never loaded or enabled here.
 const prepared=privateDir(join(stateDir,'prepared')),plist=join(prepared,'local.agent-bridge.plist');
 const xml=(s:string)=>s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
 writeFileSync(privateFile(plist),'<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0"><dict><key>Label</key><string>local.agent-bridge</string><key>Disabled</key><true/><key>RunAtLoad</key><false/><key>KeepAlive</key><false/><key>ProgramArguments</key><array>'+[process.execPath,cli,'start','--state-dir',stateDir].map(x=>'<string>'+xml(x)+'</string>').join('')+'</array></dict></plist>\n');
 return {app,preparedAutostart:plist,autostartEnabled:false};
}
