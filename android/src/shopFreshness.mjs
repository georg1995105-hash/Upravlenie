import {parsePayments} from './shopPeriods.mjs'
// A confirmed shop snapshot replaces its predecessor. Never synthesize a payment.
export const POLL_MS=15_000, OLD_MS=60_000
export function needsRefresh(at,now=Date.now()){return !Number.isFinite(at)||at<=0||Math.abs(now-at*1000)>OLD_MS}
export function shopFeed(io){
 let timer=null, disposed=false, request=null, at=0, failures=0
 function clear(){if(timer!==null){io.clear(timer);timer=null}}
 function later(){
  clear()
  if(!disposed&&io.visible())timer=io.timer(()=>{timer=null;refresh()},Math.min(60_000,POLL_MS*2**Math.min(2,failures)))
 }
 function refresh(){
  if(disposed||!io.visible())return Promise.resolve(false)
  if(request)return request
  clear();io.busy(true)
  request=Promise.resolve().then(()=>io.read()).then(x=>{
   if(disposed)return false
   if(!Number.isFinite(x?.at)||x.at<=0||!Array.isArray(x.payments)||!Array.isArray(x.clients))
    throw new Error('Магазин вернул некорректный снимок.')
   if(x.at<at)throw new Error('Получены более старые данные. Показаны предыдущие.')
   parsePayments(x.payments,x.at)
   at=x.at;failures=0;io.ok(x);return true
  }).catch(e=>{if(!disposed){failures++;io.error(e?.message||'Не удалось обновить платежи.')}return false})
  .finally(()=>{request=null;if(!disposed){io.busy(false);later()}})
  return request
 }
 function wake(){if(io.visible())refresh();else clear()}
 return {refresh,wake,stop(){disposed=true;clear()}}
}
const msk=new Intl.DateTimeFormat('ru-RU',{timeZone:'Europe/Moscow',day:'2-digit',month:'2-digit',year:'numeric',hour:'2-digit',minute:'2-digit',hour12:false})
export const shopTime=seconds=>Number.isFinite(seconds)&&seconds>0?msk.format(seconds*1000):'Нет данных'

// Payment timestamps are instants; render them in the same zone as the Shop range and snapshot.
export const shopPaidTime=value=>{const ms=Date.parse(value);return Number.isFinite(ms)&&ms>0?shopTime(ms/1000)+' · МСК':'Нет данных'}
