import {mkdtempSync,mkdirSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Bridge} from './core.ts';
import type {Principal} from './domain.ts';
export function seedDemo(b:Bridge,p:Principal){
 if(b.listProjects(p).length)return;
 const dir=mkdtempSync(join(tmpdir(),'agent-bridge-synthetic-'));
 for(const [folder,name] of [['alpha','Учебный проект Альфа'],['beta','Учебный проект Бета']]){
  const root=join(dir,folder);mkdirSync(root,{mode:0o700});writeFileSync(join(root,'AGENTS.md'),'Synthetic fixture only. No external commands, models or network.\n',{mode:0o600});
  const project=b.registerProject(p,{name,root});const proposal=b.proposeMemory(p,project.id,{body:`${name}: независимая память. Тестовые задания не запускают модели.`,source:'Синтетический учебный пример',expectedVersion:0});b.acceptMemory(p,project.id,proposal.id);
 }
}
