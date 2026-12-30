import {civilDay,monthDay,parsePayments,projectPeriod,monthCaption,dayCaption} from './shopPeriods.mjs'
import {needsRefresh} from './shopFreshness.mjs'
// All three amounts are integer minor units. Monthly expenses are a present scheduled estimate,
// NOT paid expense history. Only confirmed source rows are counted; duplicate IDs reject snapshot.
export function monthlyFinance(shop,budget,now=Date.now(),readAt=null){
 if(!shop||!budget||!Number.isFinite(shop.at)||shop.at<=0)return null
 const end=civilDay(shop.at*1000),start=monthDay(end)
 const current=civilDay(now)
 const parsed=parsePayments(shop.payments,shop.at)
 const projection=projectPeriod(parsed,{from:start,to:end})
 const rubRows=parsed.filter(p=>p.day>=start&&p.day<=end&&p.row.currency==='RUB')
 const daily=Array.from({length:end-start+1},(_,i)=>({day:start+i,cents:0}))
 let knownFees=0,unknownFees=0
 for(const p of rubRows){
  const fee=p.row.fee
  daily[p.day-start].cents+=p.cents
  if(!Number.isSafeInteger(fee)||fee<0)unknownFees++
  else knownFees+=fee
  if(!Number.isSafeInteger(knownFees)||!Number.isSafeInteger(daily[p.day-start].cents))throw Error('Сумма вне допустимого диапазона.')
 }
 const monthly=budget.monthly
 const expenses=Number.isSafeInteger(monthly?.rub)&&monthly.rub>=0?monthly.rub:null
 const incomplete=expenses===null||Number(monthly?.unpriced||0)>0||!!monthly?.missingRate||Number(budget.optionalUnpriced||0)>0||!!budget.review?.exclusions?.length
 const sameMonth=current!==null&&monthDay(current)===start
 // A last known expense response is not a source timestamp. Show fetch staleness honestly.
 const staleExpenses=!Number.isFinite(readAt)||Math.abs(now-readAt)>120000
 const staleShop=needsRefresh(shop.at,now)
 const reliable=sameMonth&&!staleShop&&!staleExpenses&&!incomplete
 const net=reliable?projection.rub.cents-expenses-knownFees:null
 if(net!==null&&!Number.isSafeInteger(net))throw Error('Сумма вне допустимого диапазона.')
 return {start,end,label:monthCaption(start),rangeLabel:dayCaption(start)+' – '+dayCaption(end),revenue:projection.rub.cents,expenses,knownFees,unknownFees,foreignCurrencies:projection.currencies,net,exactEstimate:net!==null&&unknownFees===0,staleShop,staleExpenses,incomplete,sameMonth,daily}
}
