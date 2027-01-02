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

// Expense editor state is bound to the exact row observed when the user
// opened it. A refresh must never turn untouched inputs into edits.
export const EXPENSE_CONFLICT='EXPENSE_CONFLICT'
const failExpense=message=>Object.assign(new Error(message),{code:EXPENSE_CONFLICT})
const revisionValue=x=>typeof x==='string'&&/^(?:0|[1-9][0-9]{0,18})$/.test(x)?x:null
const textValue=x=>typeof x==='string'?x:''
export function expenseBaseline(kind,row){
 if(!row||!['node','service','slot'].includes(kind))return null
 if(kind==='slot'?!(Number.isInteger(row.id)&&row.id>=1&&row.id<=3):!(typeof row.id==='string'&&row.id))return null
 return {kind,id:row.id,
  revision:revisionValue(row.expenseRevision),name:textValue(row.name),alias:textValue(row.alias),
  price:textValue(row.price),due:textValue(row.due),dueSource:textValue(row.dueSource),
  dueEditable:row.dueEditable===true,payment:textValue(row.payment),url:textValue(row.url)}
}
export function expenseRowFor(budget,key){
 if(!budget||typeof key!=='string')return null
 for(const [kind,rows,prefix] of [['node',budget.nodes,''],['service',budget.services,'service-'],['slot',budget.slots,'slot-']]){
  if(!Array.isArray(rows))continue
  const matches=rows.filter(row=>row&&prefix+String(row.id)===key)
  if(matches.length>1)return null
  if(matches.length===1)return {kind,row:matches[0]}
 }
 return null
}
export function expenseDraft(kind,row){
 const base=expenseBaseline(kind,row)
 if(!base)return null
 const m=/^([0-9]{1,7}(?:[.,][0-9]{1,2})?) ([₽€$]) \/ месяц$/.exec(base.price)
 return {base,price:m?.[1].replace(',','.')||'',symbol:m?.[2]||'₽',name:base.name,
  alias:base.alias,due:base.due,dueTouched:false,url:base.url}
}
export function sameExpenseDraft(draft,kind,row){
 const current=expenseBaseline(kind,row)
 return !!draft?.base&&!!current&&Object.keys(current).every(k=>current[k]===draft.base[k])
}
export function expenseEditBody(draft,kind,row,reset=false){
 if(!sameExpenseDraft(draft,kind,row))
  throw failExpense('Строка расходов изменилась. Черновик не сохранён. Откройте актуальные данные.')
 const base=draft.base
 if(base.revision===null)
  throw failExpense('Сервер пока не подтвердил версию строки. Обновите расходы перед сохранением.')
 const initial=expenseDraft(kind,row)
 const body={id:base.id,expectedRevision:base.revision}
 if(kind!=='slot')body.kind=kind
 if(reset){
  if(kind!=='slot')throw failExpense('Очистка этой строки недоступна.')
  return {...body,reset:true}
 }
 const firstCount=Object.keys(body).length
 if(kind==='slot'){
  if(draft.name.trim()!==base.name)body.name=draft.name.trim()
  if(draft.url.trim()!==base.url)body.url=draft.url.trim()
 }else if(draft.alias.trim()!==base.alias)body.alias=draft.alias.trim()
 if(draft.price!==initial.price||draft.symbol!==initial.symbol)
  body.price=draft.price===''?'':draft.price+' '+draft.symbol+' / месяц'
 // A deliberate clear is distinct from an absent/legacy date. An
 // untouched slot date stays as recorded, including an inferred label.
 const allowed=base.dueEditable&&(kind!=='node'||base.payment==='active')
 if(allowed&&(draft.dueTouched||draft.due!==base.due||
   (kind!=='slot'&&base.dueSource==='legacy_name'&&!!draft.due)))
  body.due=draft.due
 return Object.keys(body).length===firstCount?null:body
}
