import assert from 'node:assert/strict'
import test from 'node:test'
import {catalog,grade,sources,roles,sites} from '../src/catalog.mjs'
const now=1800001000
const fresh=()=>({schema:1,at:now,restoreAllowed:false,independent:false,
 sources:Object.keys(sources).map(key=>({key,at:now,maxAge:100,stage:'partial',freshness:'fresh',count:null,history:[],gaps:[]})),
 offsite:Object.keys(sites).map(key=>({key,state:'verified',at:now,maxAge:86400,count:1})),
 roles:Object.keys(roles).map(key=>({key,state:'blocked',gaps:['full_trial']}))})
test('receipt is never activation, freshness is checked per source',()=>{
 const r=catalog(fresh(),now)
 assert.equal(grade(r.sources[0],now,true),'Частично')
 assert.equal(grade(r.sources[0],now+100,true),'Устарело')
 assert.equal(grade(r.offsite[0],now,false),'Нет текущего подтверждения')
 assert.equal(grade({...r.offsite[0],count:null},now,true,{...r.sources[0],stage:'verified'}),'Количество не подтверждено')
 assert.throws(()=>catalog(r,now+120))
})
test('reject incomplete, duplicated, misrouted or unsafe data',()=>{
 for(const alter of [r=>r.sources.pop(),r=>r.offsite[0].count=8,r=>r.roles.push(r.roles[0]),
  r=>r.offsite[0].key='untrusted',r=>r.restoreAllowed=true,r=>r.roles[0].state='ok',
  r=>r.sources[0].gaps=['unexpected'],r=>r.sources[0].history=[{at:now+1,current:true}],
  r=>r.roles[1].key=r.roles[0].key,r=>r.roles[0].url='untrusted',r=>r.independent=true]){
  const r=fresh()
  alter(r)
  assert.throws(()=>catalog(r,now))
 }
})

test('late receipt never extends the original CONTROL backup',()=>{
 const r=fresh()
 const primary=Object.assign(r.sources[0],{at:now-86397,maxAge:86400,stage:'verified',
   count:1,history:[{at:now-86397,current:true}]})
 Object.assign(r.sources.find(x=>x.key==='db'),{stage:'verified',maxAge:4500,count:3,
   history:[0,3600,7200].map(age=>({at:now-age,current:age===0}))})
 Object.assign(r.sources.find(x=>x.key==='heartbeat'),{stage:'probe',maxAge:210,gaps:['observation']})
 const site=catalog(r,now).offsite[0]
 assert.equal(grade(site,now,true,primary),'Сверено')
 for(const state of ['verified','degraded']){
  assert.equal(grade({...site,state},now+3,true,primary),'Устарело')
  assert.equal(grade({...site,state},now,true,{...primary,freshness:'stale'}),'Устарело')
 }
 for(const changed of [null,{...primary,at:now+1},{...primary,stage:'delivered'}]){
  assert.equal(grade(site,now,true,changed),'Нет текущего подтверждения')
 }
})
