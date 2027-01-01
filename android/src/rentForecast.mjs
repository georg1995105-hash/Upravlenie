import {civilDay,DAY_MS} from './shopPeriods.mjs'

const currencies={'₽':'RUB','$':'USD','€':'EUR'}
const pricePattern=/^([0-9]{1,7})(?:[.,]([0-9]{1,2}))? ([₽€$]) \/ месяц$/
function day(value){
 if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value))return null
 const ms=Date.parse(value+'T00:00:00Z')
 return Number.isFinite(ms)&&new Date(ms).toISOString().slice(0,10)===value?ms/DAY_MS:null
}
function price(s){
 const m=typeof s==='string'&&pricePattern.exec(s)
 return !m?null:{currency:currencies[m[3]],minor:Number(m[1])*100+Number((m[2]||'').padEnd(2,'0'))}
}
// Use the same row identifiers as the editor. Only the next recorded bill
// is known. A monthly price does not authorize extrapolating future bills.
export function rentForecast(budget,now=Date.now()){
 const from=civilDay(now)
 if(from===null||from<0||from>99999999||!budget)return null
 const end=from+29
 const entries=[],keys=new Set(),amounts={}
 let skipped=0,unpriced=0,undated=0,past=0,inRange=0
 for(const [kind,prefix] of [['nodes',''],['services','service-'],['slots','slot-']]){
  if(!Array.isArray(budget[kind]))return null
  for(const item of budget[kind]){
   if(!item||typeof item.name!=='string'||!(typeof item.id==='string'&&item.id||Number.isSafeInteger(item.id)))return null
   const key=prefix+item.id
   if(keys.has(key))return null
   keys.add(key)
   if(kind==='slots'&&!item.name.trim())continue
   if(kind==='nodes'&&item.payment!=='active'){skipped++;continue}
   const d=day(item.due)
   if(d!==null&&d>end)continue
   const p=price(item.price)
   const source=item.dueSource
   const label=d===null?(item.due?'Проверить дату':source==='manual'?'Дата очищена':'Без даты'):
     source==='manual'?'Вручную':source==='legacy_name'||item.dueEstimated?'Из названия':
     source==='system'?'Из системы':'Источник не указан'
   if(d===null)undated++
   else if(d<from)past++
   else{
    inRange++
    if(!p)unpriced++
    else{
     const total=(amounts[p.currency]??0)+p.minor
     if(!Number.isSafeInteger(total))return null
     amounts[p.currency]=total
    }
   }
   entries.push({key,name:typeof item.alias==='string'&&item.alias.trim()||item.name,day:d,label,price:p})
  }
 }
 const rank=e=>e.day===null?2:e.day<from?1:0
 entries.sort((a,b)=>rank(a)-rank(b)||(a.day??0)-(b.day??0)||a.key.localeCompare(b.key))
 return {from,end,entries,amounts,skipped,unpriced,undated,past,inRange}
}
