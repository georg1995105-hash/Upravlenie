import test from 'node:test'
import assert from 'node:assert/strict'
import {shopFeed,needsRefresh,POLL_MS,shopTime,shopPaidTime} from '../src/shopFreshness.mjs'
const snapshot=(at,rows=[])=>({at,clients:[],payments:rows})
const paid=(id,kind)=>({id,kind,price:150,currency:'RUB',date:new Date(100000).toISOString()})
function harness(){
 let now=0,id=0,visible=true,reads=0,latest=null,err='',busy=false,timer=null,fulfill,reject
 const io={visible:()=>visible,timer(fn,ms){timer={fn,ms,id:++id};return id},clear(i){if(timer?.id===i)timer=null},
  async read(){reads++;return new Promise((ok,no)=>{fulfill=ok;reject=no})},busy:v=>busy=v,ok(x){latest=x;err=''},error:e=>err=e}
 const f=shopFeed(io)
 return {f,start:async()=>{const p=f.refresh();await Promise.resolve();return {p}},
  ok:async x=>{fulfill(x);await new Promise(r=>setImmediate(r))},no:async()=>{reject(Error('offline'));await new Promise(r=>setImmediate(r))},
  visible:v=>visible=v,fire:async()=>{assert.ok(timer);timer.fn();await Promise.resolve()},
  get s(){return {timer,busy,reads,latest,err}}}
}
test('foreground polling and manual refresh include confirmed purchase + renewal; snapshot replacement not append',async()=>{
 const h=harness();await h.start();await h.ok(snapshot(100,[]));assert.equal(h.s.timer.ms,POLL_MS)
 await h.fire();await h.ok(snapshot(115,[paid('one','NEW')]));assert.equal(h.s.latest.payments.length,1)
 const {p}=await h.start();assert.equal(h.f.refresh(),p);h.f.wake();assert.equal(h.s.reads,3)
 const both=[paid('two','RENEW'),paid('one','NEW')];await h.ok(snapshot(130,both));assert.deepEqual(h.s.latest.payments,both)
 await h.start();await h.ok(snapshot(130,both));assert.equal(h.s.latest.payments.length,2)
})
test('disconnect, hidden tab, re-open, stale/backward snapshot and disposal',async()=>{
 const h=harness();await h.start();await h.ok(snapshot(160));await h.start();await h.no()
 assert.equal(h.s.latest.at,160);assert.match(h.s.err,/offline/);assert.equal(h.s.timer.ms,30000)
 h.visible(false);h.f.wake();assert.equal(h.s.timer,null);assert.equal(await h.f.refresh(),false)
 h.visible(true);h.f.wake();await Promise.resolve();await h.ok(snapshot(140));assert.equal(h.s.latest.at,160);assert.match(h.s.err,/старые/)
 await h.start();await h.ok(snapshot(200));assert.equal(h.s.err,'')
 await h.start();h.f.stop();await h.ok(snapshot(300));assert.equal(h.s.latest.at,200);assert.equal(h.s.timer,null)
 assert.equal(needsRefresh(200,259000),false);assert.equal(needsRefresh(200,261000),true)
})

test('Moscow source time is independent of handset timezone',()=>{assert.match(shopTime(1767223800),/02:30/);assert.equal(shopTime(0),'Нет данных')})

test('paid event shows its Moscow minute, even across a UTC day boundary or input offset',()=>{
 assert.equal(shopPaidTime('2026-12-29T22:04:59Z'),shopTime(Date.parse('2026-12-29T22:04:59Z')/1000)+' · МСК')
 assert.match(shopPaidTime('2026-12-29T22:04:59Z'),/30.12.2026.*01:04.*МСК/)
 assert.equal(shopPaidTime('2026-12-30T01:04:59+03:00'),shopPaidTime('2026-12-29T22:04:59Z'))
 assert.equal(shopPaidTime('invalid'),'Нет данных')
})

test('malformed or duplicate payment snapshot never replaces the last confirmed state',async()=>{
 const h=harness();await h.start();await h.ok(snapshot(100,[paid('one','NEW')]));await h.start();await h.ok(snapshot(115,[paid('one','NEW'),paid('one','NEW')]));assert.equal(h.s.latest.at,100);assert.match(h.s.err,/повторную/);await h.start();await h.ok(snapshot(130,[paid('two','RENEW')]));assert.equal(h.s.latest.at,130);assert.equal(h.s.latest.payments.length,1)
})
