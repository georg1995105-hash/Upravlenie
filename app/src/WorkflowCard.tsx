import React,{useEffect,useState} from 'react';
// Reviewed UI behavior in a synthetic, local-only QA fixture.
const fixtureStageLabels={
 enroll:'Добавление в демо', prepare:'Подготовка сервера', reboot:'Проверка после перезапуска', done:'Подготовка завершена',
}
const fixtureMessages={
 case01:'Демо-адрес не принят.',
 case02:'Этот сценарий не поддерживается.',
 case03:'Демо-сценарий уже запущен.',
 case04:'Тестовая запись изменилась. Действие остановлено.',
 case05:'Добавление в демо не подтверждено.',
 case06:'Ответ этапа потерян. Повтор не запущен.',
 case07:'Подготовка не подтверждена.',
 case08:'Демо-перезапуск не подтверждён.',
 case09:'Сценарий без смены порта не подтверждён.',
 case10:'Демо-проверка подключения не подтверждена.',
 case11:'Параметры демо изменились. Действие остановлено.',
 case12:'Демо-откат подтверждён.',
 case13:'Не удалось подтвердить демо-восстановление.',
 case14:'Такая демо-запись уже есть.',
 case15:'Этап временно недоступен. Повтор не запущен.',
}
export function WorkflowCard({fixture}){
 const [snapshot,setSnapshot]=useState(null), [ip,setIp]=useState(''),[newPort,setNewPort]=useState('40222')
 const [sending,busy]=useState(false),[note,setNote]=useState('')
 const [keepPort,setKeepPort]=useState(false)
 const [status,setStatus]=useState('unknown')
 const [request]=useState(()=>({generation:0}))
 const refresh=async()=>{
  const generation=++request.generation
  const timeout=setTimeout(()=>{
   if(generation!==request.generation)return
   request.generation++
   setStatus('stale')
  },6500)
  try{
   const next=await fixture.status()
   if(generation!==request.generation)return
   if(next?.enabled!==true){
    setSnapshot(null)
    setStatus('disabled')
    return
   }
   if(!Array.isArray(next.items))throw new Error('invalid_fixture_status')
   setSnapshot(next)
   setStatus('confirmed')
  }catch{
   if(generation===request.generation)setStatus('stale')
  }finally{clearTimeout(timeout)}
 }
 const waiting=status==='confirmed'&&snapshot?.items?.some(x=>x.state==='queued'||x.state==='active')===true
 const details=React.useRef<HTMLDetailsElement>(null)
 const attention=!!snapshot&&status!=='disabled'&&(waiting||status!=='confirmed')
 useEffect(()=>{
  if(attention&&details.current)details.current.open=true
 },[attention])
 useEffect(()=>{
  const visible=()=>{
   request.generation++
   setStatus(s=>s==='confirmed'?'stale':s)
   if(!document.hidden)void refresh()
  }
  if(!document.hidden)void refresh()
  const i=setInterval(()=>{if(!document.hidden)void refresh()},10000)
  document.addEventListener('visibilitychange',visible)
  return ()=>{
   request.generation++
   clearInterval(i)
   document.removeEventListener('visibilitychange',visible)
  }
 },[])
 const submit=async e=>{
  e.preventDefault()
  if(sending||status!=='confirmed'||snapshot?.enabled!==true)return
  const n=keepPort?'':newPort.trim()
  const port=n===''?null:Number(n)
  if((n!==''&&(!/^\d{4,5}$/.test(n)||port<1024||port>65535||port===40221))||!ip.trim()){
   setNote('Укажи IP и, если нужно, демо-порт от 1024 до 65535, кроме 40221.')
   return
  }
  busy(true);setNote('')
  try{
   const r=await fixture.start({address:ip.trim(),...(port===null?{}:{desiredPort:port})})
   setNote(fixtureMessages[r.reason]||(r.state==='queued'?'Задача принята. Дальше всё выполняется автоматически.':'Смотри этап ниже.'))
   if(r.id){setIp('');setNewPort('40222');setKeepPort(false)}
   await refresh()
  }catch{
   setStatus('stale')
   setNote('Демо-состояние потеряно. Проверь статус перед повтором.')
   void refresh()
  }finally{busy(false)}
 }
 if(!snapshot||status==='disabled')return null
 const confirmed=status==='confirmed'
 return <details className="card stack" ref={details}>
  <summary><b>Новый VPS</b></summary>
  {!confirmed&&<div className="stack" role="status" aria-live="polite">
   <b>Статус не подтверждён</b>
   <button className="small" type="button" onClick={()=>void refresh()}>Проверить статус</button>
  </div>}
  {confirmed&&<form className="stack" onSubmit={submit}>
   <small>Только демо: ничего не подключается. Тестовые адреса из инструкции.</small>
   <label className="field">Адрес демо<input value={ip} maxLength={46} placeholder="IP" required onChange={e=>setIp(e.target.value)}/></label>
   <label className="field">Новый демо-порт<input value={keepPort?'':newPort} disabled={keepPort} maxLength={5} inputMode="numeric" placeholder="40222" onChange={e=>setNewPort(e.target.value)}/></label>
   <label className="row"><input type="checkbox" checked={keepPort} onChange={e=>setKeepPort(e.target.checked)}/> Оставить исходный порт</label>
   {!keepPort&&newPort.trim()===''&&<small>Порт не указан: будет использован исходный демо-порт.</small>}
   <button className="small" type="submit" disabled={sending}>Подключить и подготовить</button>
  </form>}
  {confirmed&&snapshot.items.map(x=>{
   const ready=x.state==='ready'&&x.stage==='done'
   const progress=x.state==='queued'||x.state==='active'
   const tint=ready?'#65d596':progress?'#d8b15c':'#ee7979'
   const label=ready?'Готов к установке ноды (демо)':progress?fixtureStageLabels[x.stage]:'Остановлено: '+fixtureStageLabels[x.stage]

   return <div key={x.id} className="stack" role="status" aria-live="polite">
    <div className="row"><small>{x.ip}</small><b style={{color:tint}}>{label}</b></div>
    <div aria-hidden="true" style={{height:3,borderRadius:3,background:tint}}/>
    {fixtureMessages[x.reason]&&<small>{fixtureMessages[x.reason]}</small>}
   </div>
  })}
  {note&&<small role="status">{note}</small>}
 </details>
}
