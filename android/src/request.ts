import {createBroker,recoverWriteError,isUnknownWrite} from './requestSafety.mjs'
const broker=createBroker({timer:(f,ms)=>window.setTimeout(f,ms),clear:id=>window.clearTimeout(id),
 send:(id,value)=>window.Device.request(id,value)})
window.answer=(id,text)=>broker.answer(id,text)
export async function api(op,method='GET',body=null,timeout=50000){
 try{return await broker.request(op,method,body,timeout)}
 catch(error){
  if(method!=='GET'&&isUnknownWrite(error))
   throw await recoverWriteError(error,op,body,path=>broker.freshRead(path,null,25000))
  throw error
 }
}

// An owner readback must not coalesce with pre-mutation in-flight GET.
export function readFresh(op,body=null,timeout=50000,current=null){return broker.freshRead(op,body,timeout,current)}
