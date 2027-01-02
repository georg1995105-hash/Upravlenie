import React,{useEffect,useRef,useState} from 'react'

const actions={vpn:'Запуск службы VPN',add:'Регистрация в CONTROL',detach:'Отвязка от CONTROL'}
const states={CLAIMED:'Запрос принят',VERIFYING:'Проверяем результат',UNKNOWN:'Результат неизвестен',
 HOLD:'Ожидает сверки',COMMITTED:'Подтверждено',ROLLED_BACK:'Откат подтверждён',REJECTED:'Отклонено'}
const time=t=>new Date(t*1000).toLocaleString('ru-RU',{year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'})
const reference=x=>typeof x==='string'&&/^[a-f0-9]{12}$/.test(x)
function status(){
 try{
  if(typeof window.Device.serviceRepairView!=='function')return {busy:false}
  const v=JSON.parse(window.Device.serviceRepairView())
  if(!v||typeof v.busy!=='boolean'||typeof v.notice!=='string'||
    (v.ref!==undefined&&(!reference(v.ref)||!Number.isSafeInteger(v.at)||!Object.hasOwn(states,v.status))))throw Error()
  return v
 }catch{return {busy:true,notice:'Ссылка на операцию недоступна. Новый запуск заблокирован.'}}
}
function useNative(read){
 const [value,setValue]=useState(read)
 useEffect(()=>{
  const update=()=>setValue(read())
  const events=['repairStateChanged','entryLockChanged','online','offline']
  for(const name of events)window.addEventListener(name,update)
  update()
  return ()=>{for(const name of events)window.removeEventListener(name,update)}
 },[])
 return value
}
export function RepairAction({disabled,rowId,revision,passport,valid}){
 const value=useNative(status)
 if(typeof window.Device.inspectRepair!=='function'||value.ref)return null
 return <button type="button" className="small" disabled={disabled||value.busy||navigator.onLine===false}
  onClick={()=>{if(!document.hidden&&navigator.onLine!==false&&valid()&&!status().busy)
   window.Device.inspectRepair(rowId,revision,passport)}}>Восстановить службу</button>
}
export function RepairSummary({journal=false}){
 const view=useNative(status)
 const box=useRef(null)
 useEffect(()=>{
  // A saved repair link may outlive the old bridge epoch or an in-flight reply.
  // One owner return may request one reconciliation; HOLD never wakes itself.
  let wake=false,queued=false,live=true
  const inView=()=>journal?['#history','#diagnostics/history'].includes(location.hash):location.hash==='#servers'
  const drain=()=>{
   queued=false
   if(!live||!wake)return
   if(!inView()){wake=false;return}
   if(document.hidden||navigator.onLine===false)return
   const saved=status()
   if(saved.busy)return
   wake=false
   if(saved.ref)window.Device.reconcileRepair?.()
  }
  const schedule=()=>{
   if(!live||!wake||queued)return
   queued=true
   queueMicrotask(drain)
  }
  const activate=()=>{
   if(!inView()||document.hidden||navigator.onLine===false)return
   wake=true;schedule()
  }
  activate()
  window.addEventListener('online',activate)
  window.addEventListener('entryLockChanged',activate)
  document.addEventListener('visibilitychange',activate)
  window.addEventListener('repairStateChanged',schedule)
  return ()=>{
   live=false;wake=false
   window.removeEventListener('online',activate)
   window.removeEventListener('entryLockChanged',activate)
   document.removeEventListener('visibilitychange',activate)
   window.removeEventListener('repairStateChanged',schedule)
  }
 },[journal])
 useEffect(()=>{
  if(!journal&&(view.ref||view.notice&&!view.busy))box.current?.scrollIntoView?.({block:'center'})
 },[view.ref,view.notice,journal])
 if(!view.ref&&(!view.notice||journal))return null
 return <div ref={box} className="card stack" role="status">
  <b>Запуск службы VPN</b>
  {view.ref&&<><small>Операция {view.ref} · {time(view.at)}</small><span>{states[view.status]}</span></>}
  {view.notice&&<small>{view.notice}</small>}
  {view.ref&&<button type="button" className="small" disabled={view.busy||navigator.onLine===false}
    onClick={()=>window.Device.reconcileRepair?.()}>Сверить результат</button>}
  {!journal&&<a href="#history" className="small">История операций</a>}
 </div>
}
function records(){
 try{
  const data=JSON.parse(window.Device.localOperationHistory?.()??'[]')
  if(!Array.isArray(data)||data.length>32||!data.every(r=>r&&reference(r.ref)&&Object.hasOwn(actions,r.kind)&&
    ['COMMITTED','ROLLED_BACK','REJECTED'].includes(r.status)&&Number.isSafeInteger(r.at)&&r.at>0))throw Error()
  return data
 }catch{return null}
}
export function OperationHistory(){
 const rows=useNative(records)
 return <>
  <RepairSummary journal/>
  {!rows?<small>Журнал на этом устройстве недоступен.</small>:rows.length>0&&
   <section aria-label="Операции с серверами" className="stack">
    <small>Операции с серверами · на этом телефоне</small>
    {rows.map((r,i)=><div className="card stack" key={r.ref+i}>
     <b>{actions[r.kind]}</b>
     <div className="row"><small>{time(r.at)}</small><small>№ {r.ref}</small></div>
     <span className={r.status==='COMMITTED'?'mint':''}>{states[r.status]}</span>
    </div>)}
   </section>}
 </>
}

// Only the native broker may discover a fixed, already admitted pilot.
// There is no visible control when that exact server offer is absent.
const collectorStates={UNRESOLVED:'Результат не получен',OFFERED:'Согласие не подтверждено',
 APPROVED:'Согласие принято',STARTED:'Начало зафиксировано',HOLD:'Ожидает сверки',
 PILOT_VERIFIED:'Пилот проверен исторически',ROLLED_BACK:'Откат подтверждён',NOT_SWITCHED:'Переключение не выполнено'}
type CollectorNativeBridge = {collectorPilotView:()=>string,discoverCollector:()=>void,inspectCollector:()=>void,
 reconcileCollector:()=>void,closeCollector:()=>void}
function collectorNative(){
 const d=window.Device as unknown as Partial<CollectorNativeBridge>|undefined
 return d&&typeof d.collectorPilotView==='function'&&typeof d.discoverCollector==='function'&&
  typeof d.inspectCollector==='function'&&typeof d.reconcileCollector==='function'&&
  typeof d.closeCollector==='function'?d as CollectorNativeBridge:null
}
function collectorView(){
 const d=collectorNative()
 if(!d)return {pending:false,available:false,busy:false,notice:''}
 try{
  const v=JSON.parse(d.collectorPilotView())
  if(typeof v.pending!=='boolean'||typeof v.available!=='boolean'||typeof v.busy!=='boolean'||typeof v.notice!=='string'||
    (v.pending&&(!reference(v.ref)||!Object.hasOwn(collectorStates,v.state)||typeof v.terminal!=='boolean')))throw Error()
  return v
 }catch{return {pending:true,available:false,busy:false,invalid:true,notice:'Сохранённая ссылка не подтверждена. Повтор заблокирован.'}}
}
export function CollectorPilotPanel(){
 const [view,setView]=useState(collectorView)
 useEffect(()=>{
  const update=()=>setView(collectorView())
  const events=['collectorPilotChanged','entryLockChanged','online','offline']
  for(const name of events)window.addEventListener(name,update)
  update()
  // Initial read-only discovery on entering Servers. No timer, polling,
  // re-offer or retry after loss of acknowledgement.
  if(location.hash==='#servers'&&!document.hidden&&navigator.onLine!==false)
   collectorNative()?.discoverCollector()
  return()=>{for(const name of events)window.removeEventListener(name,update)}
 },[])
 const d=collectorNative()
 if(!d||(!view.pending&&!view.available))return null
 return <div className="card stack">
  <b>Пилотное обновление CONTROL</b>
  {view.pending?<>
   {!view.invalid&&<><small>Операция {view.ref}</small><span>{collectorStates[view.state]}</span></>}
   {view.notice&&<small role="status">{view.notice}</small>}
   {!view.invalid&&<button type="button" className="small" disabled={view.busy||navigator.onLine===false}
    onClick={()=>d.reconcileCollector()}>Сверить результат обновления</button>}
   {view.terminal&&<button type="button" className="small" disabled={view.busy}
    onClick={()=>d.closeCollector()}>Закрыть проверку обновления</button>}
  </>:<>
   <small>CONTROL допущен к одному проверенному обновлению пассивного сборщика.</small>
   <button type="button" className="small" disabled={view.busy||navigator.onLine===false}
    onClick={()=>d.inspectCollector()}>Проверить допуск обновления</button>
  </>}
 </div>
}
