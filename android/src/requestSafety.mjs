// One local broker for the existing native bridge. Reads may join an identical pending GET;
// a second identical write is explicitly refused, not replayed or silently joined.
export const NOT_SENT='NOT_SENT', WRITE_UNKNOWN='WRITE_UNKNOWN'
export const isUnknownWrite=e=>e?.code===WRITE_UNKNOWN
const makeError=(code,message)=>Object.assign(new Error(message),{code})
const unknown=message=>makeError(WRITE_UNKNOWN,(message?message+' ':'')+'Результат записи не подтверждён. Не повторяйте её без сверки текущих данных.')
export const timeoutValue=n=>Math.max(1000,Math.min(300000,Number.isFinite(n)?Math.round(n):50000))
export function createBroker(io){
 let serial=0
 const waiting=new Map(),reads=new Map(),writes=new Map()
 function remove(entry){
  if(waiting.get(entry.id)!==entry)return false
  waiting.delete(entry.id);io.clear(entry.timer)
  const map=entry.read?reads:writes
  if(map.get(entry.key)===entry)map.delete(entry.key)
  return true
 }
 function request(op,method='GET',body=null,timeout=50000){
  const read=method==='GET', key=JSON.stringify([op,method,body]), ttl=timeoutValue(timeout)
  if(read&&reads.has(key))return reads.get(key).promise
  if(!read&&writes.has(key))return Promise.reject(makeError(NOT_SENT,'Эта операция уже выполняется. Дождитесь результата.'))
  if(waiting.size>=10)return Promise.reject(makeError(NOT_SENT,'Очередь занята. Запрос не отправлен.'))
  const entry={id:++serial,key,read,passport:(op==='serverPassports'||op==='serviceRepairAvailability')}
  entry.promise=new Promise((ok,no)=>{entry.ok=ok;entry.no=no})
  waiting.set(entry.id,entry);(read?reads:writes).set(key,entry)
  entry.timer=io.timer(()=>{
   if(remove(entry))entry.no(read?makeError('READ_TIMEOUT','Сервер не ответил вовремя. Показаны последние данные.'):unknown('Время ожидания истекло.'))
  },ttl)
  try{io.send(entry.id,JSON.stringify({op,method,body,_queueTimeoutMs:ttl}))}
  catch(e){if(remove(entry))entry.no(read?makeError('READ_FAILED','Не удалось отправить запрос.'):unknown('Ответ приложения недоступен.'))}
  return entry.promise
 }
 function answer(id,text){
  const entry=waiting.get(id)
  if(!entry||!remove(entry))return false
  try{
   if(entry.passport&&(typeof text!=='string'||text.length>131072))throw Error('Invalid passport')
   const reply=JSON.parse(text)
   // v1 words and IDs are plain ASCII without spaces. A round trip catches
   // duplicate keys, rounded numbers and nested JSON strings at the boundary.
   if(entry.passport&&(!reply||typeof reply!=='object'||Array.isArray(reply)||
      JSON.stringify(reply)!==text.replace(/[ \n\t\r]/g,'')))throw Error('Invalid passport')
   if(reply===null)throw Error('Empty response')
   if(reply?.error){
    if(reply.code===NOT_SENT)entry.no(makeError(NOT_SENT,String(reply.error)))
    else if(!entry.read)entry.no(unknown(reply.code===WRITE_UNKNOWN?'':String(reply.error)))
    else entry.no(makeError('READ_FAILED',String(reply.error)))
   }else entry.ok(reply)
  }catch(e){entry.no(entry.read?makeError('READ_FAILED','Не удалось прочитать ответ сервера.'):unknown('Ответ о записи повреждён.'))}
  return true
 }
 async function freshRead(op,body=null,timeout=50000,current=null){
  const limit=timeoutValue(timeout),clock=io.now||(()=>Date.now()),start=clock()
  const key=JSON.stringify([op,'GET',body]),record=reads.get(key)
  // A passport is explicitly requested from one open card. Never enqueue a
  // second lookup behind an earlier owner's read, even if it eventually fails.
  if(record&&(op==='serverPassports'||op==='serviceRepairAvailability'))throw makeError('READ_BUSY','Другая сверка характеристик ещё выполняется.')
  if(record){
   let timer
   try{await Promise.race([record.promise.catch(()=>{}),new Promise((_,reject)=>{timer=io.timer(()=>reject(Error('Сверка не завершена вовремя.')),limit)})])}
   finally{if(timer!==undefined)io.clear(timer)}
  }
  if(current&&!current())throw makeError(NOT_SENT,'Экран закрыт.')
  const remaining=limit-(clock()-start)
  if(remaining<1000)throw Error('Сверка не завершена вовремя.')
  return request(op,'GET',body,remaining)
 }
 return {request,answer,freshRead}
}
// A conservative single readback. The server may finish a write after the connection failed,
// so even a successful readback is current evidence, never automatic confirmation or resend.
export function readbackTarget(op,body){
 if(op==='expenseRow'||op==='expenseSlot')return 'expenses'
 if(op==='hosting')return 'nodes'
 if(op==='create')return 'subscriptions'
 if(Number.isSafeInteger(body?.id)&&body.id>0){
  if(op==='user')return 'user&id='+body.id
  if(op==='rename'||op==='detach')return 'deviceStatus&id='+body.id
 }
 return null
}
export async function recoverWriteError(e,op,body,read){
 if(!isUnknownWrite(e))return e
 const path=readbackTarget(op,body)
 if(!path)return e // VPS workflow has its existing scoped authoritative status refresh.
 try{
  e.readback=await read(path)
  e.message+=' Сверка получена; проверьте текущее состояние перед повтором.'
 }catch{e.message+=' Сверка пока недоступна.'}
 return e
}
// Reader lifetime keeps the previous good state, drops obsolete completion on unmount/scope change.
export function makeReadController(io){
 let disposed=false,pending=null
 function refresh(force=false){
  if(disposed)return Promise.resolve(false)
  if(pending)return force===true?pending.then(()=>refresh()):pending
  pending=Promise.resolve().then(()=>io.read()).then(value=>{
   if(disposed)return false
   io.ok(value,io.now());return true
  }).catch(e=>{if(!disposed)io.fail(e.message);return false}).finally(()=>{pending=null})
  return pending
 }
 return {refresh,stop(){disposed=true}}
}
