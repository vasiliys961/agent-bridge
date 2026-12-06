import {mkdirSync,existsSync} from 'node:fs';
import {resolve,basename} from 'node:path';
import {Bridge} from './core.ts';
import type {Principal} from './domain.ts';
import {invariant} from './domain.ts';

export function addProject(b:Bridge,p:Principal,rootInput:string,name?:string,create=false){
 invariant(p.owner,'OWNER_REQUIRED','Проекты регистрирует владелец');const root=resolve(rootInput);
 if(create){invariant(!existsSync(root),'PROJECT_EXISTS','Новый каталог уже существует; используйте регистрацию существующего проекта');mkdirSync(root,{recursive:true});}
 return b.registerProject(p,{root,name:name??basename(root)});
}
