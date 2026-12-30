// Independent public client-contract simulation only. This is not the private shop/provider.
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {shopFeed,POLL_MS} from '../src/shopFreshness.mjs'
test('confirmed source -> published timestamp -> visible rows; missed notification, reordered confirmations, repeats, refund; failed read keeps last good',async()=>{
 const source=new Map(),eventIds=new Set()
 function event(id,order,state,amount,kind,confirmedAt,seq){
  if(eventIds.has(id))return;eventIds.add(id)
  if((source.get(order)?.seq??-1)>=seq)return
  source.set(order,{id:order,state,amount,kind,confirmedAt,seq})
 }
 const collect=at=>({at,clients:[],payments:[...source.values()].filter(x=>x.state==='confirmed').sort((a,b)=>b.confirmedAt-a.confirmedAt).map(x=>({...x,price:x.amount,currency:'RUB',date:new Date(x.confirmedAt*1000).toISOString()}))})
 let sourceAt=collect(0),last,fail,lastFailure=true
 const f=shopFeed({visible:()=>true,timer:()=>1,clear:()=>{},busy:()=>{},error:e=>fail=e,ok:s=>{last=s;fail=null},read:async()=>{
  if(lastFailure)throw Error('fixture offline')
  return structuredClone(sourceAt)
 }})
 event('p0','A','pending',300,'purchase',0,1);event('r0','B','pending',150,'renew',0,1)
 sourceAt=collect(990);lastFailure=false;await f.refresh();assert.deepEqual(last.payments,[])
 event('p1','A','confirmed',300,'purchase',1000,3)
 event('p1','A','confirmed',300,'purchase',1000,3)
 event('late-pending','A','pending',300,'purchase',0,2)
 // No arrival notification is needed at the client. A fresh source read sees the confirmed row.
 sourceAt=collect(1020);lastFailure=true;await f.refresh();assert.equal(last.at,990);assert.ok(fail)
 lastFailure=false;await f.refresh();assert.equal(last.at,1020);assert.equal(last.payments.length,1);assert.equal(last.payments[0].kind,'purchase')
 // Older confirmed-at comes in later: a timestamp-only cursor would lose this row.
 event('r1','B','confirmed',150,'renew',995,2);sourceAt=collect(1040);await f.refresh();await f.refresh()
 assert.deepEqual(last.payments.map(x=>x.id),['A','B']);assert.equal(last.payments.reduce((v,p)=>v+p.amount,0),450)
 event('p2','A','refunded',300,'purchase',1000,4);sourceAt=collect(1060);await f.refresh();assert.deepEqual(last.payments.map(x=>x.id),['B'])
 f.stop()
 const oldWorst=(180+180)*1000, proposedSimulatedWorst=(20+1)*1000+POLL_MS
 assert.ok(proposedSimulatedWorst<oldWorst)
})
