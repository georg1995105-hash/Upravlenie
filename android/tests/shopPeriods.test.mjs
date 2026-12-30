import test from 'node:test'
import assert from 'node:assert/strict'
import {civilDay,utcDate,monthDay,addMonths,endMonth,normalizeRange,calendarBounds,legacyRange,monthGrid,moveCalendarDay,parsePayments,paymentDays,projectPeriod,rangeCaption} from '../src/shopPeriods.mjs'
const time=v=>Date.parse(v)
const date=v=>civilDay(time(v))
const row=(id,price,date,kind='NEW',currency='RUB')=>({id,price,date,kind,currency})
const now=time('2026-12-30T20:24:18+03:00')
const data=[
 row('today',150,'2026-12-30T17:25:00+03:00','RENEW'),
 row('yesterday',320,'2026-12-29T13:48:00+03:00'),
 row('third1',400,'2026-12-28T23:58:00+03:00'),
 row('third2',150,'2026-12-28T12:00:00+03:00','RENEW'),
 row('week1',150,'2026-12-24T11:00:00+03:00','RENEW'),
 row('week2',150,'2026-12-24T12:00:00+03:00','RENEW'),
 ...Array.from({length:24},(_,i)=>row('month'+i,i===23?946:200,'2026-12-03T11:00:00+03:00',i<14?'RENEW':'NEW')),
 row('before',999,'2026-11-30T23:59:59+03:00'),
]
test('published aggregate examples, same paid list/count/sum/renew; Today, Yesterday, 2/3/7, month',()=>{
 const rows=parsePayments(data,now/1000),b=calendarBounds(rows,now),today=b.max
 const range=(a,z)=>normalizeRange(a,z,b.min,b.max),calc=r=>projectPeriod(rows,r)
 for(const [r,sum,count,renew] of [
  [range(today,today),150,1,1],[range(today-1,today-1),320,1,0],
  [legacyRange('2',b),470,2,1],[legacyRange('3',b),1020,4,2],
  [legacyRange('7',b),1320,6,4],[legacyRange('month',b),6866,30,18]
 ]){
  const v=calc(r);assert.equal(v.total,sum);assert.equal(v.count,count);assert.equal(v.renew,renew)
  assert.equal(v.paid.length,count);assert.equal(v.paid.reduce((a,p)=>a+p.price,0),sum)
 }
 assert.deepEqual(calc(range(today,today-1)).paid.map(v=>v.id),['today','yesterday'])
 assert.equal(calc(range(b.min,b.max)).count,31)
 assert.equal(paymentDays(rows).get(today),1)
})
test('Moscow half-open date boundary, UTC day shifts, mixed currencies, empty day and full range',()=>{
 const src=[
  row('previous',9,'2026-12-29T20:59:59.999Z'),
  row('at00',1.25,'2026-12-29T21:00:00Z','RENEW'),
  row('stars',7,'2026-12-30T10:00:00+03:00','NEW','XTR'),
  row('last',2.50,'2026-12-30T20:59:59.999Z'),
  row('next',44,'2026-12-30T21:00:00Z'),
 ]
 const rows=parsePayments(src),d=date('2026-12-30T12:00:00+03:00')
 const result=projectPeriod(rows,{from:d,to:d})
 assert.deepEqual(result.paid.map(p=>p.id),['last','stars','at00'])
 assert.equal(result.total,3.75);assert.equal(result.count,3);assert.equal(result.renew,1)
 assert.deepEqual(result.currencies,[{currency:'XTR',cents:700,count:1,renew:0}])
 assert.equal(projectPeriod(rows,{from:d-1,to:d-1}).total,9)
 assert.equal(projectPeriod(rows,{from:d+1,to:d+1}).total,44)
 const empty=projectPeriod(rows,{from:d-2,to:d-2});assert.equal(empty.total,0);assert.equal(empty.count,0);assert.deepEqual(empty.paid,[])
})
test('inclusive reversed selections across month/year, Monday grid and leap day keyboard navigation',()=>{
 const first=date('2025-12-31T12:00:00+03:00'),last=date('2026-01-03T12:00:00+03:00')
 assert.deepEqual(normalizeRange(last,first,first-100,last+100),{from:first,to:last})
 assert.equal(normalizeRange(first-20,last+20,first,last).from,first)
 const rows=parsePayments([row('a',1,'2025-12-31T23:59:59+03:00'),row('b',2,'2026-01-01T00:00:00+03:00'),row('c',3,'2026-01-03T20:00:00+03:00')])
 assert.equal(projectPeriod(rows,{from:first,to:last}).total,6)
 assert.equal(utcDate(monthGrid(monthDay(first))[0]).getUTCDay(),1)
 assert.equal(monthGrid(monthDay(first)).length,42)
 assert.equal(utcDate(moveCalendarDay(date('2024-01-31T12:00:00+03:00'),'PageDown')).getUTCDate(),29)
 assert.equal(utcDate(endMonth(addMonths(first,1))).getUTCMonth(),0)
 assert.match(rangeCaption({from:first,to:last}),/2025.*2026/)
})
test('no history bounds, invalid or duplicate rows fail closed and future paid timestamp is rejected',()=>{
 const b=calendarBounds([],now);assert.equal(b.min,b.max);assert.equal(b.hasHistory,false)
 assert.throws(()=>parsePayments([data[0],data[0]],now/1000),/повторную/)
 assert.throws(()=>parsePayments([{...data[0],date:'bad'}]),/некорректную/)
 assert.throws(()=>parsePayments([{...data[0],date:'2026-12-31T00:00:00+03:00'}],now/1000),/некорректную/)
 assert.throws(()=>parsePayments([{...data[0],price:0}]),/некорректную/)
})
