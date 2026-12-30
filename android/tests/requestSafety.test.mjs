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
 assert.equal(h.sent.length,2);h.reply(1,{id:7,tag:'OLD'});await stale;await Promise.resolve()
 assert.equal(h.sent.length,3);h.reply(2,{id:7,tag:'ONE'});const checked=await recover
 assert.equal(checked.code,WRITE_UNKNOWN);assert.equal(checked.readback.tag,'ONE')
 assert.equal(h.sent.filter(x=>x.msg.method!=='GET').length,1)
 assert.equal(readbackTarget('vpsStartWorkflow',{id:7}),null)
})
test('read controller preserves last success, coalesces, drops disposed reply; forced refresh after pending',async()=>{
 let resolve,reads=0,latest=null,err=''
 const c=makeReadController({read:()=>{reads++;return new Promise(r=>resolve=r)},now:()=>123,ok:(v,at)=>{latest={v,at}},fail:e=>err=e})
 const a=c.refresh();assert.equal(c.refresh(),a);await Promise.resolve()
 let fresh=c.refresh(true);assert.equal(reads,1);resolve('old');await a;await Promise.resolve();await Promise.resolve();assert.equal(reads,2)
 resolve('fresh');await fresh;assert.deepEqual(latest,{v:'fresh',at:123})
 const q=c.refresh();await Promise.resolve();c.stop();resolve('stale');assert.equal(await q,false);assert.equal(latest.v,'fresh')
})
