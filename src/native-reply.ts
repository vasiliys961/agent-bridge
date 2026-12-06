import {invariant,object,str} from './domain.ts';
import {canonical,digest} from './security.ts';

/** Parse observed native history, never a preview, echoed user prompt, or unfinished turn. */
export function nativeReply(raw:unknown,expected:{id:string;threadId?:string;createdAt:number}){
 invariant(Buffer.byteLength(canonical(raw))<=256*1024,'CONSULTATION_HISTORY','История превышает предел проверки');
 let history=object(raw);
 if(history.isError===true)return null; // A failed read leaves delivery pending; it never authorizes resend.
 if(Array.isArray(history.content)){
  invariant(!history.isError&&history.content.length===1&&history.content[0]?.type==='text','CONSULTATION_HISTORY','Нет подтверждённого чтения истории');
  try{history=object(JSON.parse(history.content[0].text));}catch{invariant(false,'CONSULTATION_HISTORY','Некорректная история родного чата');}
 }
 const thread=object(history.thread);
 invariant(thread.id===expected.threadId,'CONSULTATION_REPLY','Прочитана история другого чата',403);
 invariant(Array.isArray(history.turns)&&history.turns.length<=10,'CONSULTATION_HISTORY','Ожидается ограниченная страница истории');
 const matches:{answer:string;source:{threadId:string;turnId:string;itemId:string;replyHash:string}}[]=[];
 let count=0;
 for(const rawTurn of history.turns){
  const turn=object(rawTurn);invariant(Array.isArray(turn.items)&&turn.items.length<=100,'CONSULTATION_HISTORY','Превышен предел сообщений');
  count+=turn.items.length;invariant(count<=300,'CONSULTATION_HISTORY','Слишком много сообщений');
  if(turn.status!=='completed'||turn.error||typeof turn.completedAt!=='number'||turn.completedAt*1000<expected.createdAt)continue;
  for(const rawItem of turn.items){
   const item=object(rawItem);if(item.type!=='agentMessage'||typeof item.text!=='string'||item.text.length>16000)continue;
   let text=item.text.trim();const fenced=text.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/);if(fenced)text=fenced[1];
   // Native ChatGPT history may Markdown-escape underscores in JSON property names.
   text=text.replace(/"bridge\\_reply\\_to"\s*:/g,'"bridge_reply_to":');
   let value:Record<string,unknown>;try{value=object(JSON.parse(text));}catch{continue;}
   if(value.bridge_reply_to!==expected.id)continue;
   invariant(Object.keys(value).every(k=>['bridge_reply_to','answer'].includes(k)),'CONSULTATION_REPLY','Ответ содержит неожиданные поля');
   const answer=str(value.answer,'answer',12000);
   matches.push({answer,source:{threadId:str(thread.id,'threadId',200),turnId:str(turn.id,'turnId',200),itemId:str(item.id,'itemId',200),replyHash:digest(answer)}});
  }
 }
 invariant(new Set(matches.map(x=>x.answer)).size<=1,'CONSULTATION_REPLY','Найдены противоречивые ответы; нужна сверка');
 return matches[0]??null;
}

export function collectionPlan(threadId?:string){
 return {tool:'mcp__codex_app__read_thread',arguments:{threadId,turnLimit:10,maxOutputCharsPerItem:16000},maxPages:2,maxReads:4,maxWaitSeconds:90,
  instructions:'Collect automatically in the initiating chat. Match bridge_reply_to in a completed agentMessage, including older turns: later user activity is not a reply. Pass the unmodified native read result as observation to bridge_receive_consultation. If not yet present, use bounded read-only checks and at most two history pages; do not resend, start another turn, ask the user to switch chats, or loop after the deadline. Pending/timeout is not failure or permission to retry.'};
}
