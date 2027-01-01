import test from 'node:test'
import assert from 'node:assert/strict'
import {hosted,reviewSoon,dollars,inconsistent} from '../src/hostingInventory.mjs'
const v={"schema":1,"view":"sync","status":"partial","reason":"history_gap","checkedAt":1800000000,"expiresAt":1800000120,"historyGap":true,"retryAfterSeconds":null,"data":{"currency":"USD","balanceMinor":-5,"monthlySpendMinor":7701,"active":1,"totalEver":3,"listed":2,"owned":1,"shared":1,"locked":1,"truncated":false,"items":[{"ordinal":1,"role":"owner","lifecycle":"active","power":"running","locked":false,"expiresAt":1802000000,"monthlyMinor":1999},{"ordinal":2,"role":"view","lifecycle":"expired_stopped","power":"stopped","locked":true,"expiresAt":1799999990,"monthlyMinor":173}]}}
const at=v.checkedAt
test('partial evidence is visible, separated from the manual ledger, and expires',()=>{
 assert.equal(hosted(v,at),v)
 assert.equal(hosted(v,at+120),null)
 assert.equal(hosted(v,at-1),null)
 assert.equal(hosted({...v,expiresAt:at+121},at),null)
 assert.equal(hosted({...v,status:'ok',reason:'ok'},at),null)
 const complete={...v,historyGap:false,status:'ok',reason:'ok'}
 assert.equal(hosted(complete,at),complete)
 const a=structuredClone(complete)
 a.data.items[0].expiresAt=null
 assert.equal(hosted(a,at),null)
 a.status='partial';a.reason='incomplete'
 assert.equal(hosted(a,at),a)
 assert.deepEqual(reviewSoon(v.data.items,at),[v.data.items[1]])
 assert.equal(v.data.items[0].ordinal,1)
 assert.equal(dollars(v.data.balanceMinor),'−0,05 USD')
 assert.equal(dollars(Number.MAX_SAFE_INTEGER),'90071992547409,91 USD')
})
test('untrusted inventory fields, invalid ownership, truncation and invented prices are rejected',()=>{
 for(const delta of [{token:'synthetic'},{listed:1},{shared:2},{owned:{toString:null}},{owned:0,shared:2},{balanceMinor:1.75},{currency:'RUB'},{truncated:true},{locked:2},{monthlySpendMinor:-1},{totalEver:0}]){
  assert.equal(hosted({...v,data:{...v.data,...delta}},at),null)
 }
 for(const delta of [{ordinal:2},{id:1},{role:'__proto__'},{power:'active'},{locked:0},{monthlyMinor:null},{expiresAt:253402300800}]){
  const b=structuredClone(v)
  Object.assign(b.data.items[0],delta)
  assert.equal(hosted(b,at),null)
 }
 const hidden=structuredClone(v)
 const items=Array.from({length:100},(_,i)=>({...v.data.items[0],ordinal:i+1}))
 Object.assign(hidden.data,{items,truncated:true,listed:101,owned:100,shared:1})
 assert.equal(hosted(hidden,at),hidden)
 hidden.data.locked=2
 assert.equal(hosted(hidden,at),null)
})
test('unavailable has no residual balance and a bounded retry suggestion',()=>{
 const empty={schema:1,view:'sync',status:'unavailable',reason:'rate_limit',checkedAt:null,expiresAt:null,historyGap:null,retryAfterSeconds:90,data:null}
 assert.equal(hosted(empty,at),empty)
 for(const x of [{retryAfterSeconds:-1},{reason:'no_access'},{data:v.data},{extra:1}]){
  assert.equal(hosted({...empty,...x},at),null)
 }
})

test('lifecycle and already passed deadlines never imply current coverage',()=>{
 const r=v.data.items[0]
 assert.equal(inconsistent(r,r.expiresAt),true)
 assert.equal(inconsistent(r,r.expiresAt-1),false)
 assert.equal(inconsistent({...r,lifecycle:'expired_stopped'},at),true)
 assert.equal(inconsistent({...r,expiresAt:null},at),false)
})
