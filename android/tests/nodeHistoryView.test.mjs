import test from 'node:test'
import assert from 'node:assert/strict'
import {METRICS,TIMINGS,normalizeHistory,selectedBucket,mostRecentBucket,exactValue,displayHistoryValue,chartCeiling,qualityLabel,sourceFreshness} from '../src/nodeHistoryView.mjs'
const uuid='12345678-0000-4000-8000-0123456789ab',end=1800000000
function fixture(period='24h'){
 const [span,width]=TIMINGS[period],start=end-span
 const metrics=Object.entries(METRICS).map(([id,c])=>{
  const buckets=Array.from({length:span/width},(_,i)=>({start:start+i*width,end:start+(i+1)*width,expected:width/c.cadence,observed:0,count:0,offline:0,min:null,max:null,latest:null,quality:'missing'}))
  let p=buckets.at(-3),value=id==='cpu'?25:id==='users'?0:1234567.25
  const s={at:p.end,value}
  Object.assign(p,{observed:1,count:1,min:s,max:s,latest:s,quality:p.expected===1?'complete':'partial'})
  Object.assign(buckets.at(-2),{observed:1,offline:1,quality:'offline'})
  return {id,unit:c.unit,cadence:c.cadence,latestAt:p.end,buckets}
 })
 return {version:1,uuid,period,status:'ready',generatedAt:end,start,end,bucketSeconds:width,metrics}
}
test('exact dates, gaps and offline not zero; period bounds',()=>{
 for(const period of ['24h','7d']){
  const raw=fixture(period)
  const data=normalizeHistory(raw,uuid,period)
  assert.ok(data)
  const m=data.metrics[0],n=m.buckets.length
  assert.equal(n,period==='24h'?72:84)
  assert.equal(mostRecentBucket(m),n-3)
  assert.equal(selectedBucket(m,-1),0)
  assert.equal(selectedBucket(m,1),n-1)
  assert.equal(m.buckets[n-2].latest,null)
  assert.equal(m.buckets[n-1].latest,null)
  assert.equal(qualityLabel('offline'),'Нода была недоступна')
  assert.equal(chartCeiling(m),100)
  assert.equal(exactValue(data.metrics[2],1234567.25),'1234567,25 бит/с')
 }
})
test('wrong node, period, malformed, invalid value and future timestamps fail closed',()=>{
 assert.equal(normalizeHistory(fixture(),uuid+'bad','24h'),null)
 assert.equal(normalizeHistory(fixture(),uuid,'7d'),null)
 const wrong=fixture();wrong.metrics[0].buckets.at(-3).latest.at=end+1
 assert.equal(normalizeHistory(wrong,uuid,'24h'),null)
 const invalid=fixture();invalid.metrics[0].buckets.at(-3).max.value=101
 assert.equal(normalizeHistory(invalid,uuid,'24h'),null)
 const gap=fixture();gap.metrics[1].buckets.at(-1).latest={at:end,value:0}
 assert.equal(normalizeHistory(gap,uuid,'24h'),null)
 assert.deepEqual(normalizeHistory({version:1,uuid,period:'24h',status:'unavailable'},uuid,'24h'),{status:'unavailable'})
 const stale=fixture();stale.status='stale';assert.equal(normalizeHistory(stale,uuid,'24h').status,'stale')
})

test('projection freshness is not freshness of the original source',()=>{
 const metric=fixture().metrics[0]
 assert.equal(sourceFreshness({...metric,latestAt:null},end),'missing')
 assert.equal(sourceFreshness({...metric,latestAt:end-2400},end),'fresh')
 assert.equal(sourceFreshness({...metric,latestAt:end-2401},end),'stale')
 assert.equal(sourceFreshness({...metric,latestAt:end+1},end),'unknown')
})

test('human inspector labels, honest nonzero limits and unchanged raw values',()=>{
 const label=(id,v)=>displayHistoryValue({id},v).replace(/\u00a0|\u202f/g,' ')
 assert.equal(label('cpu',9.542614942039593),'9,54 %')
 assert.equal(label('cpu',0),'0 %')
 assert.equal(label('cpu',100),'100 %')
 assert.equal(label('cpu',.0002),'< 0,01 %')
 assert.equal(label('cpu',99.999),'> 99,99 %')
 assert.equal(label('cpu',101),'—')
 assert.equal(label('cpu',NaN),'—')
 assert.equal(label('users',123456),'123 456')
 assert.equal(label('users',0),'0')
 assert.equal(label('users',1.25),'—')
 assert.equal(label('down',1234567.25),'1,23 Мбит/с')
 assert.equal(label('up',1500),'1,5 кбит/с')
 assert.equal(label('up',987.65),'987,65 бит/с')
 assert.equal(label('down',.002),'< 0,01 бит/с')
 assert.equal(label('down',0),'0 бит/с')
 assert.equal(label('up',2.4e9),'2,4 Гбит/с')
 assert.equal(label('up',2.4e12),'2,4 Тбит/с')
 assert.equal(label('up',-1),'—')
 assert.equal(label('unknown',1),'—')
 assert.equal(exactValue({id:'cpu'},9.542614942039593),'9,542614942039593 %')
 assert.equal(exactValue({id:'down'},1234567.25),'1234567,25 бит/с')
 const raw=fixture(),before=JSON.stringify(raw),metric=raw.metrics[0]
 displayHistoryValue(metric,9.542614942039593)
 assert.equal(JSON.stringify(raw),before)
 assert.equal(chartCeiling(metric),100)
})
