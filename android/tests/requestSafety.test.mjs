import test from 'node:test'
import assert from 'node:assert/strict'
import {createBroker,makeReadController,recoverWriteError,readbackTarget,NOT_SENT,WRITE_UNKNOWN} from '../src/requestSafety.mjs'
function harness(){
 const sent=[],timers=new Map();let seq=0
 const b=createBroker({timer:(f,ms)=>{timers.set(++seq,{f,ms});return seq},clear:id=>timers.delete(id),send:(id,json)=>sent.push({id,msg:JSON.parse(json)})})
 const reply=(i,data)=>b.answer(sent[i].id,JSON.stringify(data))
 return {b,sent,timers,reply,expire:()=>[...timers.values()][0].f()}
}
test('coalesces same read; stale response cannot overwrite a subsequent read; one pending write only',async()=>{
 const h=harness(),p=h.b.request('nodes')
 assert.equal(h.b.request('nodes'),p);assert.equal(h.sent.length,1);h.expire();await assert.rejects(p,/не ответил/)
 const q=h.b.request('nodes');assert.equal(h.reply(0,{old:true}),false);h.reply(1,{new:true});assert.deepEqual(await q,{new:true})
 const w=h.b.request('expenseSlot','PUT',{id:'1'});await assert.rejects(h.b.request('expenseSlot','PUT',{id:'1'}),{code:NOT_SENT})
 h.reply(2,{error:'Локальный срок истёк',code:NOT_SENT});await assert.rejects(w,{code:NOT_SENT})
 assert.equal(h.sent.filter(x=>x.msg.method==='PUT').length,1);assert.equal(h.sent[2].msg._queueTimeoutMs,50000)
})
test('write timeout is unknown; no automatic resend; fresh readback waits old read and requests again',async()=>{
 const h=harness(),write=h.b.request('user','PATCH',{id:7,fields:{tag:'ONE'}})
 h.expire();let failure;await assert.rejects(write,e=>{failure=e;return e.code===WRITE_UNKNOWN})
 const stale=h.b.request('user&id=7')
 const recover=recoverWriteError(failure,'user',{id:7},path=>h.b.freshRead(path))
 assert.equal(h.sent.length,2);h.reply(1,{id:7,tag:'OLD'})
 assert.deepEqual(await stale,{id:7,tag:'OLD'})
 // freshRead awaits a chained Promise.race. Let every queued continuation run.
 await new Promise(resolve=>setImmediate(resolve))
 assert.deepEqual(h.sent.map(x=>[x.msg.op,x.msg.method]),[
  ['user','PATCH'],['user&id=7','GET'],['user&id=7','GET']
 ])
 assert.equal(h.sent[2].msg.body,null)
 assert.notEqual(h.sent[2].id,h.sent[1].id)
 assert.equal(h.sent.length,3);h.reply(2,{id:7,tag:'ONE'});const checked=await recover
 assert.equal(checked.code,WRITE_UNKNOWN);assert.equal(checked.readback.tag,'ONE')
 assert.equal(h.sent.filter(x=>x.msg.method!=='GET').length,1)
 assert.equal(readbackTarget('vpsStartWorkflow',{id:7}),null)
})
test('a second passport click cannot dispatch later, even after an old epoch fails',async()=>{
 for(const error of [false,true]){
  const h=harness(),a=h.b.freshRead('serverPassports',null,16000)
  const b=h.b.freshRead('serverPassports',null,16000)
  await assert.rejects(b,{code:'READ_BUSY'})
  h.reply(0,error?{error:'expired'}:{schema:1})
  if(error)await assert.rejects(a)
  else assert.deepEqual(await a,{schema:1})
  await new Promise(resolve=>setImmediate(resolve))
  assert.equal(h.sent.length,1)
  const c=h.b.freshRead('serverPassports',null,16000)
  h.reply(1,{schema:1})
  assert.deepEqual(await c,{schema:1})
 }
})
test('manual registration read is dropped if the card closes during a roster read',async()=>{
 const h=harness(),a=h.b.request('controlServerRoster')
 let active=true
 const b=h.b.freshRead('controlServerRoster',null,35000,()=>active)
 active=false
 h.reply(0,{schema:1})
 await a
 await assert.rejects(b,{code:NOT_SENT})
 assert.equal(h.sent.length,1)
 assert.equal(h.timers.size,0)
})
test('read controller preserves last success, coalesces, drops disposed reply; forced refresh after pending',async()=>{
 let resolve,reads=0,latest=null,err=''
 const c=makeReadController({read:()=>{reads++;return new Promise(r=>resolve=r)},now:()=>123,ok:(v,at)=>{latest={v,at}},fail:e=>err=e})
 const a=c.refresh();assert.equal(c.refresh(),a);await Promise.resolve()
 let fresh=c.refresh(true);assert.equal(reads,1);resolve('old');await a;await Promise.resolve();await Promise.resolve();assert.equal(reads,2)
 resolve('fresh');await fresh;assert.deepEqual(latest,{v:'fresh',at:123})
 const q=c.refresh();await Promise.resolve();c.stop();resolve('stale');assert.equal(await q,false);assert.equal(latest.v,'fresh')
})
test('bounded broker, malformed write response, and failed readback are explicit and never resend',async()=>{
 const h=harness(),reads=Array.from({length:10},(_,i)=>h.b.request('search&q='+i))
 await assert.rejects(h.b.request('nodes'),{code:NOT_SENT})
 for(let i=0;i<10;i++)h.reply(i,{i})
 assert.equal((await Promise.all(reads)).length,10)
 const w=h.b.request('expenseRow','PUT',{kind:'node',id:'node'})
 h.reply(10,null)
 let failure;await assert.rejects(w,e=>{failure=e;return e.code===WRITE_UNKNOWN})
 const recovered=await recoverWriteError(failure,'expenseRow',{kind:'node',id:'node'},async()=>{throw Error('offline')})
 assert.match(recovered.message,/Сверка пока недоступна/);assert.equal(h.sent.filter(x=>x.msg.method!=='GET').length,1)
})
test('failed reader preserves last valid data and timeout is not success',async()=>{
 let reject,resolve,value,error=''
 const c=makeReadController({read:()=>new Promise((ok,no)=>{resolve=ok;reject=no}),now:()=>1,ok:v=>value=v,fail:e=>error=e})
 let p=c.refresh();await Promise.resolve();resolve('good');await p
 p=c.refresh();await Promise.resolve();reject(Error('offline'));assert.equal(await p,false);assert.equal(value,'good');assert.equal(error,'offline')
})
