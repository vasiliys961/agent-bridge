import {createHash,createHmac,randomBytes,timingSafeEqual} from 'node:crypto';
import {chmodSync,closeSync,existsSync,lstatSync,mkdirSync,openSync,readFileSync,realpathSync,statSync,writeFileSync} from 'node:fs';
import {isAbsolute,relative,resolve,sep} from 'node:path';
import {invariant,str} from './domain.ts';
export const secret=()=>randomBytes(32).toString('hex');
export const digest=(s:string)=>createHash('sha256').update(s).digest('hex');
export function canonical(v:unknown):string {if(Array.isArray(v))return '['+v.map(canonical).join(',')+']';if(v!==null&&typeof v==='object')return '{'+Object.keys(v).sort().map(k=>JSON.stringify(k)+':'+canonical((v as Record<string,unknown>)[k])).join(',')+'}';return JSON.stringify(v)??'null';}
export function equal(a:string,b:string):boolean {const x=Buffer.from(a),y=Buffer.from(b);return x.length===y.length&&timingSafeEqual(x,y);}
export const sign=(key:string,v:unknown)=>createHmac('sha256',key).update(canonical(v)).digest('hex');
export function privateDir(raw:string):string {const p=resolve(raw);if(existsSync(p))invariant(!lstatSync(p).isSymbolicLink(),'SYMLINK','Хранилище не должно быть символической ссылкой');mkdirSync(p,{recursive:true,mode:0o700});const s=statSync(p);invariant(s.isDirectory()&&(!process.getuid||s.uid===process.getuid()),'OWNER','Недопустимый владелец хранилища');chmodSync(p,0o700);return realpathSync(p);}
export function privateFile(p:string,initial?:string):string {if(existsSync(p))invariant(!lstatSync(p).isSymbolicLink()&&statSync(p).isFile(),'SYMLINK','Недопустимый файл хранилища');else {const fd=openSync(p,'wx',0o600);try{if(initial!==undefined)writeFileSync(fd,initial);}finally{closeSync(fd);}}chmodSync(p,0o600);return p;}
export function writeImmutable(p:string,body:string){const fd=openSync(p,'wx',0o600);try{writeFileSync(fd,body);}finally{closeSync(fd);}}
export function inside(parent:string,child:string):boolean {const rel=relative(parent,child);return rel===''||(!rel.startsWith('..'+sep)&&rel!=='..'&&!isAbsolute(rel));}
export function projectFile(root:string,input:unknown):string {const name=str(input,'relative path',500);invariant(!isAbsolute(name)&&!name.split(/[\\/]/).includes('..'),'PATH','Путь вне проекта запрещён',403);const p=resolve(root,name);invariant(inside(root,p),'PATH','Путь вне проекта запрещён',403);const real=realpathSync(p);invariant(inside(root,real),'PATH','Ссылка ведёт вне проекта',403);return real;}
export function readJSON(p:string,hash?:string):unknown {const body=readFileSync(p,'utf8');if(hash)invariant(equal(digest(body),hash),'TAMPERED','Снимок задания изменён',409);return JSON.parse(body);}
