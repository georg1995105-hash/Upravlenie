// All calendar arithmetic uses Moscow civil days, not the handset's timezone.
// The source projects confirmed, non-test, positive paid_at transactions only.
export const DAY_MS=86400000, MSK_MS=10800000
export const civilDay=ms=>Number.isFinite(ms)?Math.floor((ms+MSK_MS)/DAY_MS):null
export const utcDate=d=>new Date(d*DAY_MS)
export const monthDay=d=>{const x=utcDate(d);return Date.UTC(x.getUTCFullYear(),x.getUTCMonth(),1)/DAY_MS}
export const addMonths=(d,n)=>{const x=utcDate(d);return Date.UTC(x.getUTCFullYear(),x.getUTCMonth()+n,1)/DAY_MS}
export const endMonth=d=>addMonths(d,1)-1
export const clamp=(n,lo,hi)=>Math.max(lo,Math.min(hi,n))
export const normalizeRange=(a,b,min,max)=>({from:clamp(Math.min(a,b),min,max),to:clamp(Math.max(a,b),min,max)})
const locale={timeZone:'UTC'}
const shortDate=new Intl.DateTimeFormat('ru-RU',{...locale,day:'numeric',month:'short',year:'numeric'})
const shortNoYear=new Intl.DateTimeFormat('ru-RU',{...locale,day:'numeric',month:'short'})
const fullDate=new Intl.DateTimeFormat('ru-RU',{...locale,day:'numeric',month:'long',year:'numeric',weekday:'long'})
const monthName=new Intl.DateTimeFormat('ru-RU',{...locale,month:'long',year:'numeric'})
export const dayCaption=d=>shortDate.format(utcDate(d))
export const dayAria=d=>fullDate.format(utcDate(d))
export const monthCaption=d=>{const v=monthName.format(utcDate(d));return v.charAt(0).toUpperCase()+v.slice(1)}
export const rangeCaption=r=>r.from===r.to?dayCaption(r.from):(utcDate(r.from).getUTCFullYear()===utcDate(r.to).getUTCFullYear()?shortNoYear.format(utcDate(r.from)):dayCaption(r.from))+' – '+dayCaption(r.to)
export function parsePayments(rows,sourceAt){
 if(!Array.isArray(rows))throw Error('Магазин вернул некорректный список оплат.')
 const seen=new Set()
 return rows.map(p=>{
  const stamp=typeof p?.date==='string'?Date.parse(p.date):NaN
  const cents=typeof p?.price==='number'?Math.round(p.price*100):NaN
  if(typeof p?.id!=='string'||!p.id||seen.has(p.id)||!Number.isFinite(stamp)||(Number.isFinite(sourceAt)&&stamp>sourceAt*1000+1000)||!/(?:Z|[+-]\d\d:?\d\d)$/i.test(p.date)||!Number.isSafeInteger(cents)||cents<=0||typeof p.currency!=='string'||!p.currency)
   throw Error('Магазин вернул некорректную или повторную оплату.')
  seen.add(p.id)
  return {row:p,stamp,day:civilDay(stamp),cents}
 })
}
export function calendarBounds(parsed,now=Date.now()){
 const max=civilDay(now)
 if(max===null)throw Error('Неверная дата устройства.')
 const earliest=parsed.reduce((v,p)=>Math.min(v,p.day),max)
 return {min:earliest,max,hasHistory:parsed.length>0}
}
export function legacyRange(period,bounds){
 const to=bounds.max
 const from=period==='month'?monthDay(to):to-(Math.max(1,Number(period)||1)-1)
 return normalizeRange(from,to,bounds.min,bounds.max)
}
export function monthGrid(month){
 const first=monthDay(month),offset=(utcDate(first).getUTCDay()+6)%7
 return Array.from({length:42},(_,i)=>first-offset+i)
}
export function moveCalendarDay(day,key,shift=false){
 if(key==='ArrowLeft')return day-1
 if(key==='ArrowRight')return day+1
 if(key==='ArrowUp')return day-7
 if(key==='ArrowDown')return day+7
 const weekday=(utcDate(day).getUTCDay()+6)%7
 if(key==='Home')return day-weekday
 if(key==='End')return day+6-weekday
 if(key==='PageUp'||key==='PageDown'){
  const m=addMonths(day,(key==='PageUp'?-1:1)*(shift?12:1))
  return Math.min(m+utcDate(day).getUTCDate()-1,endMonth(m))
 }
 return null
}
export function paymentDays(parsed){
 const days=new Map()
 for(const p of parsed)days.set(p.day,(days.get(p.day)||0)+1)
 return days
}
export function projectPeriod(parsed,range){
 // The civil-day integers make [00:00 Moscow at from, 00:00 Moscow after to) exact,
 // including UTC midnight, leap years, month changes and reversed drag endpoints.
 const filtered=parsed.filter(p=>p.day>=range.from&&p.day<=range.to)
 const byCurrency=new Map()
 let renew=0
 for(const p of filtered){
  const {currency,kind}=p.row;const v=byCurrency.get(currency)||{currency,cents:0,count:0,renew:0}
  v.cents+=p.cents;v.count++;v.renew+=Number(kind==='RENEW')
  if(!Number.isSafeInteger(v.cents))throw Error('Сумма оплат вне допустимого диапазона.')
  renew+=Number(kind==='RENEW');byCurrency.set(currency,v)
 }
 const rub=byCurrency.get('RUB')||{currency:'RUB',cents:0,count:0,renew:0}
 const currencies=Array.from(byCurrency.values()).filter(v=>v.currency!=='RUB').sort((a,b)=>a.currency.localeCompare(b.currency))
 const paid=filtered.slice().sort((a,b)=>b.stamp-a.stamp||String(a.row.id).localeCompare(String(b.row.id))).map(p=>p.row)
 return {range,paid,count:paid.length,renew,total:rub.cents/100,rub,currencies}
}
