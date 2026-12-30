import test from 'node:test'
import assert from 'node:assert/strict'
import {monthlyFinance} from '../src/financeProjection.mjs'
import {parsePayments,projectPeriod,monthDay,civilDay} from '../src/shopPeriods.mjs'
const ts=Date.parse('2027-01-01T00:02:00+03:00')
const payment=(id,date,price,fee,currency='RUB',kind='NEW')=>({id,date,price,fee,currency,kind})
const rows=[
 payment('last','2026-12-31T23:59:59+03:00',1000,null),
 payment('new','2027-01-01T00:00:00+03:00',300,0),
 payment('renew','2027-01-01T00:01:00+03:00',150,null,'RUB','RENEW'),
 payment('fee','2027-01-01T00:01:20+03:00',100,125),
 payment('usd','2027-01-01T00:01:25+03:00',10,20,'USD')
]
const shop={at:ts/1000,payments:rows}
const budget={monthly:{rub:20000,priced:2,unpriced:0,missingRate:false},optionalUnpriced:0,review:{exclusions:[]}}
test('same Moscow period as Shop; exact minor units, zero fee distinct from unknown, other currencies not mixed',()=>{
 const f=monthlyFinance(shop,budget,ts,ts),day=civilDay(ts),s=projectPeriod(parsePayments(rows,shop.at),{from:monthDay(day),to:day})
 assert.equal(f.revenue,s.rub.cents);assert.equal(f.revenue,55000);assert.equal(f.knownFees,125);assert.equal(f.unknownFees,1);assert.equal(f.net,34875);assert.equal(f.exactEstimate,false)
 assert.equal(f.daily.length,1);assert.equal(f.daily[0].cents,55000);assert.equal(f.foreignCurrencies[0].currency,'USD')
})
test('reject duplicate PAID ID, no double count or silently fabricated fee',()=>{
 assert.throws(()=>monthlyFinance({...shop,payments:[...rows,rows[1]]},budget,ts,ts),/повторную/)
 assert.equal(monthlyFinance({...shop,payments:rows.map(x=>({...x,fee:0}))},budget,ts,ts).unknownFees,0)
})
test('stale snapshot, unavailable FX, missing prices or wrong month suppress calculated result',()=>{
 let f=monthlyFinance(shop,budget,ts+61000,ts);assert.equal(f.staleShop,true);assert.equal(f.net,null)
 f=monthlyFinance(shop,budget,ts,ts-121000);assert.equal(f.staleExpenses,true);assert.equal(f.net,null)
 f=monthlyFinance(shop,{...budget,monthly:{...budget.monthly,missingRate:true}},ts,ts);assert.equal(f.incomplete,true);assert.equal(f.net,null)
 f=monthlyFinance(shop,budget,Date.parse('2027-02-01T00:02:00+03:00'),ts);assert.equal(f.sameMonth,false);assert.equal(f.net,null)
})
