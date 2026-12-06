import {openSync,closeSync,readFileSync,writeFileSync,unlinkSync,existsSync,lstatSync} from 'node:fs';
import {join} from 'node:path';
import {BridgeError,invariant} from './domain.ts';

export function lockServer(directory:string){
 const path=join(directory,'server.lock');
 if(existsSync(path)){
  invariant(lstatSync(path).isFile()&&!lstatSync(path).isSymbolicLink(),'SERVER_LOCK','Недопустимый файл блокировки');
  let old:{pid:number};try{old=JSON.parse(readFileSync(path,'utf8'));}catch{throw new BridgeError('SERVER_LOCK','Повреждена блокировка сервера; нужна ручная проверка');}
  invariant(Number.isSafeInteger(old.pid)&&old.pid>0,'SERVER_LOCK','Некорректная блокировка');
  try{process.kill(old.pid,0);throw new BridgeError('SERVER_RUNNING','Для этого хранилища диспетчерская уже запущена. Используйте stop или Ctrl+C.');}
  catch(e){if(e instanceof BridgeError)throw e;invariant((e as NodeJS.ErrnoException).code==='ESRCH','SERVER_LOCK','Нельзя подтвердить завершение предыдущего процесса');unlinkSync(path);}
 }
 let fd:number;try{fd=openSync(path,'wx',0o600);}catch{throw new BridgeError('SERVER_RUNNING','Другой процесс уже запускает эту диспетчерскую');}
 try{writeFileSync(fd,JSON.stringify({pid:process.pid,createdAt:Date.now()}));}finally{closeSync(fd);}
 return ()=>{if(existsSync(path)){const info=JSON.parse(readFileSync(path,'utf8'));if(info.pid===process.pid)unlinkSync(path);}};
}
