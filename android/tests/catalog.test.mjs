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
 assert.equal(grade({...r.offsite[0],count:null},now,true),'Количество не подтверждено')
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
