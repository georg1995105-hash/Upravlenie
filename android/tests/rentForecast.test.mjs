import test from 'node:test'
import assert from 'node:assert/strict'
import {rentForecast} from '../src/rentForecast.mjs'
const now=Date.parse('2026-12-31T21:00:00Z')
const node={id:'a',payment:'active',name:'A',price:'12,01 $ / месяц',due:'2027-01-01',dueSource:'manual'}
function calc(nodes=[node],services=[],slots=[]){return rentForecast({nodes,services,slots},now)}
test('30 Moscow civil days, exact minor units, one next bill per resource',()=>{
 const f=calc([node,{...node,id:'tomorrow',price:'0.9 $ / месяц',due:'2027-01-02'},{...node,id:'later',due:'2027-01-31'}],
  [{id:'svc',name:'Svc',price:'13 € / месяц',due:'2027-01-30',dueSource:'legacy_name'}],
  [{id:1,name:'Custom',price:'5 ₽ / месяц',due:'2027-01-18'},{id:2,name:''}])
 assert.equal(f.end-f.from,29)
 assert.deepEqual(f.amounts,{USD:1291,EUR:1300,RUB:500})
 assert.equal(f.inRange,4)
 assert.deepEqual(f.entries.map(e=>e.key),['a','tomorrow','slot-1','service-svc'])
 assert.equal(f.entries[3].label,'Из названия')
 assert.equal(f.entries[0].label,'Вручную')
})
test('unknowns and past dates are actionable but excluded. A clear never falls back to the alias',()=>{
 const f=calc([{...node,alias:'01.01.2027',due:null},{...node,id:'old',due:'2026-12-31'},
 {...node,id:'missing',price:''},{...node,id:'bad',due:'2027-02-29'},
 {...node,id:'paused',payment:'paused'},{...node,id:'stopped',payment:'stopped'},
 {...node,id:'review',payment:'review'},{...node,id:'unsupported',price:'1 GBP / месяц'}])
 assert.equal(f.undated,2)
 assert.equal(f.past,1)
 assert.equal(f.unpriced,2)
 assert.equal(f.skipped,3)
 assert.deepEqual(f.amounts,{})
 assert.equal(f.entries.find(r=>r.key==='a').label,'Дата очищена')
 assert.equal(f.entries.find(r=>r.key==='bad').label,'Проверить дату')
})
test('reject duplicate editor targets, partial lists and invalid clocks, distinguish zero price',()=>{
 assert.equal(calc([node,node]),null)
 assert.equal(calc([{...node,id:'slot-1'}],[],[{id:1,name:'B'}]),null)
 assert.equal(rentForecast({nodes:[node]},now),null)
 assert.equal(rentForecast({nodes:[],services:[],slots:[]},NaN),null)
 assert.deepEqual(calc([{...node,price:'0 ₽ / месяц'}]).amounts,{RUB:0})
})
