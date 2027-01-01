import React, {useEffect,useRef,useState} from 'react'
import {readFresh} from './request'
import {hosted,dollars,reviewSoon,inconsistent} from './hostingInventory.mjs'
const now=()=>Math.floor(Date.now()/1000)
const local=t=>new Date(t*1000).toLocaleString('ru-RU',{year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'})
const unavailable={
 no_access:'CONTROL не получил доступ к хостингу.',
 invalid_data:'Ответ хостинга не прошёл проверку.',
 unavailable:'Свежих данных хостинга пока нет.',
 rate_limit:'Провайдер ограничил частоту запросов.'
}
export function useHosting(){
 const [snapshot,update]=useState(null), [state,set]=useState('closed')
 const [clock,tick]=useState(now)
 const run=useRef(0), elapsed=useRef(0), wall=useRef(0), waiting=useRef(false)
 useEffect(()=>{
  function hide(){if(document.hidden)close()}
  document.addEventListener('visibilitychange',hide)
  window.addEventListener('entryLockChanged',close)
  window.addEventListener('pagehide',close)
  return ()=>{
   run.current++;waiting.current=false
   document.removeEventListener('visibilitychange',hide)
   window.removeEventListener('entryLockChanged',close)
   window.removeEventListener('pagehide',close)
  }
 },[])
 useEffect(()=>{
  if(!snapshot?.data)return
  function check(){
   const value=now()
   if(!hosted(snapshot,value)||Math.abs(Date.now()-wall.current-(performance.now()-elapsed.current))>2000){
    update(null)
    set('expired')
   }
   tick(value)
  }
  check()
  const timer=setInterval(check,1000)
  document.addEventListener('visibilitychange',check)
  return ()=>{clearInterval(timer);document.removeEventListener('visibilitychange',check)}
 },[snapshot])
 function close(){run.current++;waiting.current=false;update(null);set('closed')}
 async function refresh(){
  if(waiting.current||document.hidden)return
  const id=++run.current
  waiting.current=true;update(null);set('reading')
  const start=Date.now(), stamp=performance.now()
  try{
   const response=await readFresh('hostingInventory',null,16000)
   if(run.current!==id)return
   if(document.hidden){close();return}
   const at=now(), data=hosted(response,at)
   if(!data||Math.abs(Date.now()-start-(performance.now()-stamp))>2000)throw Error('inventory')
   elapsed.current=stamp;wall.current=start
   tick(at);update(data);set('present')
  }catch{if(run.current===id)set('failed')}
  finally{if(run.current===id)waiting.current=false}
 }
 const busy=state==='reading'
 const facts=busy?'Запрашиваем данные хостинга.':state==='expired'?'Срок проверки истёк. Обновите хостинг.':
  !snapshot?'Данные хостинга не подтверждены.':snapshot.status==='unavailable'?unavailable[snapshot.reason]:
  snapshot.historyGap?'Проверка неполная. В истории есть пропуски.':
  snapshot.data.items.some(r=>inconsistent(r,clock))?'Сведения о сроках расходятся. Нужна сверка.':
  snapshot.status==='partial'?'Список или сведения о VPS неполные.':'Получен список VPS провайдера.'
 return {snapshot,state,clock,close,busy,refresh,facts}
}
const role={owner:'Владелец',admin:'Администратор',view:'Просмотр'}
const lifecycle={active:'Аренда активна',expired_stopped:'Аренда истекла',reload:'Перезагрузка',unknown:'Аренда не подтверждена'}
const power={running:'включён',on:'включён',paused:'приостановлен',off:'выключен',stopped:'остановлен',unknown:'питание неизвестно'}
function HostedList({data,clock}){
 const [urgent,filter]=useState(false)
 const due=reviewSoon(data.items,clock)
 const list=urgent?due:data.items
 return <>
  <b>Баланс · {dollars(data.balanceMinor)}</b>
  <div>Расходы за месяц · {dollars(data.monthlySpendMinor)}</div>
  <small>Доступно VPS · {data.listed}. Свои · {data.owned}. Общий доступ · {data.shared}. Блокировка · {data.locked}.</small>
  <small>Суммы провайдера показаны отдельно от бюджета. Номер VPS действует только в этом списке.</small>
  {data.truncated&&<small role="status">Показаны только первые {data.items.length} VPS.</small>}
  {!!data.items.length&&<button type="button" className="small" aria-pressed={urgent} onClick={()=>filter(!urgent)}>
   {urgent?'Все в списке':'Проверить в ближайшие 7 дней · '+due.length}</button>}
  {urgent&&!list.length&&<small>Среди показанных VPS нет сроков на ближайшую неделю или нерешённых вопросов аренды.</small>}
  {list.map(r=><div key={r.ordinal} className="stack">
   <b>VPS {r.ordinal} · {role[r.role]}</b>
   <small>{inconsistent(r,clock)?'Сведения о сроке расходятся':lifecycle[r.lifecycle]} · {power[r.power]}{r.locked?' · заблокирован':''}</small>
   <span>{r.expiresAt===null?'Срок не получен':(r.expiresAt<=clock?'Срок прошёл · ':'До ')+local(r.expiresAt)}</span>
   <small>{dollars(r.monthlyMinor)} в месяц</small>
  </div>)}
 </>
}
export function Hosting({model:h,disabled}){
 const v=h.snapshot
 return <section className="card stack" aria-label="Хостинг" style={{overflowWrap:'anywhere',minWidth:0}}>
  <b>Хостинг · ExpressHost</b>
  {h.state!=='closed'&&<>
    <div role="status">{h.facts}</div>
    {v?.retryAfterSeconds&&<small>Подсказка провайдера · подождите {v.retryAfterSeconds} с.</small>}
    {v?.data&&<small>Проверено {local(v.checkedAt)} по времени телефона.</small>}
  </>}
  <button type="button" className="small" disabled={disabled||h.busy} onClick={h.refresh}>
   {h.state==='closed'?'Показать VPS хостинга':'Обновить хостинг'}</button>
  {h.state!=='closed'&&<button type="button" className="small" onClick={h.close}>Скрыть хостинг</button>}
  {v?.data&&<HostedList data={v.data} clock={h.clock}/>}
 </section>
}
