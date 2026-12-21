let serial=0
const waiting=new Map()
window.answer=(id,text)=>{
 const entry=waiting.get(id)
 if(!entry)return
 waiting.delete(id)
 clearTimeout(entry.timer)
 try{
  const reply=JSON.parse(text)
  if(reply.error)entry.reject(new Error(reply.error))
  else entry.resolve(reply)
 }catch(error){entry.reject(error)}
}
export function api(op,method='GET',body=null,timeout=50000){
 return new Promise((resolve,reject)=>{
  const id=++serial
  const timer=setTimeout(()=>{if(waiting.delete(id))reject(new Error('Время ожидания истекло. Проверьте результат перед повтором.'))},timeout)
  waiting.set(id,{resolve,reject,timer})
  try{window.Device.request(id,JSON.stringify({op,method,body}))}
  catch(error){clearTimeout(timer);waiting.delete(id);reject(error)}
 })
}
