let serial=0
const waiting=new Map()
window.answer=(id,text)=>{
 const entry=waiting.get(id)
 if(!entry)return
 waiting.delete(id)
 const reply=JSON.parse(text)
 if(reply.error)entry.reject(new Error(reply.error))
 else entry.resolve(reply)
}
export function api(op,method='GET',body=null){
 return new Promise((resolve,reject)=>{
  const id=++serial
  waiting.set(id,{resolve,reject})
  window.Device.request(id,JSON.stringify({op,method,body}))
  setTimeout(()=>{if(waiting.delete(id))reject(new Error('Время ожидания истекло. Проверьте результат перед повтором.'))},50000)
 })
}
