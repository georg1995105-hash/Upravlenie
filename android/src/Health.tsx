import React, {createContext, useCallback, useContext, useEffect, useRef, useState} from 'react'
import {Bell, ChevronDown, ChevronLeft, ChevronRight, RefreshCw, X} from 'lucide-react'
import {readFresh} from './request'
import {NetworkTopology} from './NetworkTopology'
import {age, confidence, draft, mergeSummary, present, states} from './healthSummary.mjs'
import {functions, guideEdition, sections, versionName} from './helpGuide.mjs'
import {catalog, grade, gaps, roles, sites, sources} from './catalog.mjs'
import './health.css'

const Summary = createContext(null)
const seconds = () => Math.floor(Date.now()/1000)
const online = () => navigator.onLine !== false && !document.hidden
const stamp = t => t ? new Date(t*1000).toLocaleString('ru-RU',{dateStyle:'short',timeStyle:'medium'}) : 'нет данных'
const frequency = t => !t ? 'нет данных' : t%3600 === 0 ? t/3600+' ч' : t%60 === 0 ? t/60+' мин' : t+' с'
function version() {
  try { return versionName(JSON.parse(window.Device.version()).name) }
  catch { return versionName(null) }
}

// Mounted only after the normal login. Keep sanitized observations only for
// this session. A backgrounded WebView cannot accept a delayed completion.
export function HealthProvider({children}) {
  const snapshot = useRef(null), active = useRef(null)
  const [now,tick] = useState(seconds)
  const [status,setStatus] = useState(online()?'loading':'offline')
  const [refreshing,mark] = useState(false)
  const [edition] = useState(version)
  const read = useCallback(async () => {
    if (active.current || !online()) return
    const token = {}
    active.current = token
    mark(true)
    setStatus(previous => previous==='ready' ? 'ready' : 'loading')
    try {
      const raw = await readFresh('healthSummary',null,12000)
      if (active.current !== token || !online()) return
      snapshot.current = mergeSummary(snapshot.current,raw,seconds())
      setStatus('ready')
    } catch {
      if (active.current === token) setStatus(online()?'unavailable':'offline')
    } finally {
      if (active.current === token) { active.current = null; mark(false); tick(seconds()) }
    }
  },[])
  useEffect(() => {
    const changed = () => {
      tick(seconds())
      if (!online()) { active.current = null; mark(false); setStatus('offline') }
      else void read()
    }
    changed()
    window.addEventListener('offline',changed)
    window.addEventListener('online',changed)
    document.addEventListener('visibilitychange',changed)
    const timer = window.setInterval(() => { if (!document.hidden) tick(seconds()) },5000)
    return () => {
      active.current = null
      window.clearInterval(timer)
      window.removeEventListener('offline',changed)
      window.removeEventListener('online',changed)
      document.removeEventListener('visibilitychange',changed)
    }
  },[read])
  useEffect(() => {
    if (status !== 'ready' || refreshing) return
    const timer = window.setTimeout(read,60000)
    return () => window.clearTimeout(timer)
  },[status,refreshing,read])
  useEffect(() => {
    const sync = () => { if (online()) window.Device.refreshServiceEvents?.() }
    sync()
    const timer = window.setInterval(sync,60000)
    window.addEventListener('online',sync)
    window.addEventListener('entryLockChanged',sync)
    document.addEventListener('visibilitychange',sync)
    return () => {
      window.clearInterval(timer)
      window.removeEventListener('online',sync)
      window.removeEventListener('entryLockChanged',sync)
      document.removeEventListener('visibilitychange',sync)
    }
  },[])
  const data = snapshot.current
  const saved = Boolean(data && (status !== 'ready' || !online()))
  const rows = present(data,now,saved)
  return <Summary.Provider value={{rows,now,read,edition,status,saved,refreshing,at:data?.at}}>{children}</Summary.Provider>
}

function Guide({section,component,edition}) {
  const [title,,step,stop] = sections[section]
  return <div className="stack">
    <small>Локальная справка · редакция {guideEdition} · приложение {edition}</small>
    <b>{title}</b>
    {component && <p>{functions[component][2]}</p>}
    <p>{step}</p>
    <div className="healthStop"><b>Когда остановиться</b><p>{stop}</p></div>
  </div>
}

export function OfflineGuide() {
  const [section,choose] = useState('login')
  const [edition] = useState(version)
  return <details className="card healthGuide">
    <summary>Справка без сети</summary>
    <div className="chips">{Object.entries(sections).map(([id,[label]]) =>
      <button key={id} type="button" aria-pressed={section===id} onClick={()=>choose(id)}>{label}</button>)}</div>
    <Guide section={section} edition={edition}/>
  </details>
}

function SnapshotNote({status,saved,at}) {
  const label = {offline:'Нет сети',unavailable:'Сводка недоступна',loading:'Проверяем сводку…',ready:''}[status]
  return <small>{label}{saved && ' · Сохранено '+stamp(at)+'. Текущее состояние не подтверждено.'}
    {!at && status !== 'loading' && ' · Справка работает без сети.'}</small>
}

const destinations={
 control:['Серверы CONTROL','servers'],rent:['Календарь аренды','expenses'],
 shop:['Открыть магазин','shop'],payments:['История действий','history'],
 app:['Настройки приложения','settings']
}
function Catalog(){
 const {now}=useContext(Summary)
 const [data,set]=useState(null)
 const [phase,mark]=useState('loading')
 const request=useRef(null)
 const load=useCallback(async()=>{
   if(!online()){mark('offline');return}
   if(request.current)return
   const id={}
   request.current=id
   mark('loading')
   try{
     const answer=catalog(await readFresh('recoveryCatalog',null,16000),seconds())
     if(request.current===id&&online()){
       set(answer)
       mark('loaded')
     }
   }catch{
     if(request.current===id)mark(online()?'unavailable':'offline')
   }finally{
     if(request.current===id)request.current=null
   }
 },[])
 useEffect(()=>{
   void load()
   const lost=()=>{request.current=null;mark('offline')}
   window.addEventListener('offline',lost)
   return ()=>{window.removeEventListener('offline',lost);request.current=null}
 },[load])
 const t=Math.max(seconds(),now)
 const live=online()&&phase==='loaded'&&data&&t>=data.at&&t-data.at<120
 const issues=list=>list.map(x=>gaps[x]).join(' · ')
 const detail=r=><React.Fragment key={r.key}>
  <div className="row"><b>{sources[r.key]||sites[r.key]}</b><span>{grade(r,t,live,data.sources.find(x=>x.key==='control'))}</span></div>
  <small>{r.at?stamp(r.at)+' · '+age(r.at,t):'Время не подтверждено'}{r.count!=null?' · Копий '+r.count:''}</small>
  {r.gaps?.length>0&&<small>{issues(r.gaps)}</small>}
  {r.history?.length>0&&<details><summary>Поколения</summary>{r.history.map(h=>
    <small key={h.at}>{stamp(h.at)}{h.current?' · Текущее':''}</small>)}</details>}
 </React.Fragment>
 return <section className="stack recoveryList" aria-label="Каталог копий">
  <b>Резервные копии</b>
  <small role="status">{phase==='loading'?'Запрашиваем каталог…':
    live?'Сведения на '+stamp(data.at):phase==='offline'?'Нет сети. Повторите после подключения.':
    phase==='unavailable'?'Не удалось подтвердить каталог.': 'Срок проверки каталога истёк.'}</small>
  <button type="button" className="small" disabled={!online()||phase==='loading'} onClick={load}>Обновить каталог</button>
  {data&&<>
    {!live&&<small>Показаны прежние данные. Текущая готовность неизвестна.</small>}
    {data.sources.map(detail)}
    <b>Копии CONTROL на других площадках</b>
    {data.offsite.map(detail)}
    <b>Что препятствует восстановлению</b>
    {data.roles.map(r=><div key={r.key}><b>{roles[r.key]}</b>
     <small>{issues(r.gaps)||(r.state==='blocked'?'Восстановление заблокировано':'Нет подтверждения')}</small></div>)}
   </>}
  <small>Чтение копии не доказывает запуск всей системы. Восстановление с этого экрана отключено.</small>
 </section>
}

const paymentRows = {
  withoutAccess:'Оплата без выдачи доступа', period:'Не совпал срок', tariff:'Не совпал тариф',
  uncertain:'Требуется сверка', historical:'Давняя выдача без подтверждения',
  other:'Другие отклонения', resolved:'Ранее урегулировано'
}
function checkPaymentWindow(v) {
  const shape=(obj,keys)=>obj && !Array.isArray(obj) && typeof obj==='object' &&
    Object.keys(obj).length===keys.length && keys.every(k=>Object.prototype.hasOwnProperty.call(obj,k))
  const fields='schema checkedAt windowDays validUntil complete panelChecked providerChecked methodAvailable total counts'.split(' ')
  if(!shape(v,fields)||v.schema!==1||!Number.isSafeInteger(v.checkedAt)||v.checkedAt<604801||
     v.checkedAt>seconds()+60||v.windowDays!==7||v.validUntil!==v.checkedAt+2100||
     ![null,false].includes(v.methodAvailable)||!['complete','panelChecked','providerChecked'].every(k=>typeof v[k]==='boolean')||
     !Number.isSafeInteger(v.total)||v.total<0||v.total>=1000000||!shape(v.counts,Object.keys(paymentRows))||
     !Object.values(v.counts).every(n=>Number.isSafeInteger(n)&&n>=0&&n<=50)||
     Object.keys(paymentRows).reduce((n,k)=>n+(k==='resolved'?0:v.counts[k]),0)!==Math.min(v.total,50)||
     (v.complete&&(!v.panelChecked||v.total>50||v.methodAvailable===false)))throw Error('Не удалось сверить ответ')
  return v
}
function PaymentReview() {
  const {now}=useContext(Summary)
  const [data,set]=useState(null)
  const [phase,mark]=useState('loading')
  const active=useRef(null)
  const load=useCallback(async()=>{
    if(!online()){mark('offline');return}
    if(active.current)return
    const id={}
    active.current=id
    mark('loading')
    set(null)
    try{
      const answer=checkPaymentWindow(await readFresh('paymentReview',null,16000))
      if(active.current===id&&online()){set(answer);mark('loaded')}
    }catch{if(active.current===id)mark(online()?'unavailable':'offline')}
    finally{if(active.current===id)active.current=null}
  },[])
  useEffect(()=>{
    const lost=()=>{active.current=null;set(null);mark('offline')}
    window.addEventListener('offline',lost)
    void load()
    return ()=>{active.current=null;window.removeEventListener('offline',lost)}
  },[load])
  const t=Math.max(now,seconds())
  const fresh=online()&&data&&t>=data.checkedAt&&t<data.validUntil
  return <section className="stack recoveryList" aria-label="Сверка оплат">
    <b>Сверка за 7 суток</b>
    <small>Также учтены незавершённые операции из отчёта. Вся история повторно не проверялась.</small>
    <button className="small" type="button" onClick={load} disabled={!online()||phase==='loading'}>Обновить сверку</button>
    {data?<><small>{stamp(data.checkedAt)} · {!fresh?'Данные устарели':data.complete?'Отчёт полный':'Отчёт неполный'}</small>
      {!fresh&&<small>Показаны прежние сведения. Текущее состояние неизвестно.</small>}
      {!data.providerChecked&&<small>Нет подтверждения от платёжного сервиса</small>}
      {!data.panelChecked&&<small>Выдача в панели не сверена</small>}
      {data.total>50&&<small>Разобраны первые 50 из {data.total} отклонений.</small>}
      {!data.total&&<small>{fresh&&data.complete?'В отчёте нет открытых отклонений.':'Отсутствие ошибок не подтверждено.'}</small>}
      {Object.keys(paymentRows).map(k=>data.counts[k]>0&&<div className="row" key={k}><span>{paymentRows[k]}</span><b>{data.counts[k]}</b></div>)}
      <small>{data.methodAvailable===false?'Есть ограничения приёма платежей или не удалось проверить настройки.':'Доступность способа оплаты отдельно не подтверждена.'}</small>
    </>:<small role="status">{phase==='loading'?'Читаю последний отчёт…':phase==='offline'?'Нет сети.':'Отчёт недоступен. Повторите позже.'}</small>}
    <small>Чтение отчёта не списывает деньги и не меняет доступ.</small>
  </section>
}

function Facts({row}) {
  const context = useContext(Summary)
  const {item,state,note,blocked,open,result,history} = row
  const title = functions[row.key][0]
  return <div className="stack healthFacts">
    <SnapshotNote {...context}/>
    <div className="row"><b>{title}</b><b data-check={state}>{states[state]}</b></div>
    {note && <p>{note}</p>}
    {blocked && blocked !== note && <p>{blocked}</p>}
    {open && <small>Последний сбой · {states[open.state]} · {stamp(open.attemptAt)}</small>}
    {context.saved && <small>Результат сохранённой проверки · {states[result]}</small>}
    {state !== 'ok' && <p>{functions[row.key][1]}</p>}
    <dl>{[
      ['Источник',item.source],['Попытка',stamp(item.attemptAt)],['Последний успех',stamp(item.successAt)],
      ['Давность',age(item.attemptAt,context.now)],[item.key==='vpn'||item.key==='shop'?'Частая проверка':'Интервал',frequency(item.period)],
      ['Действительно до',stamp(item.attemptAt&&item.maxAge?item.attemptAt+item.maxAge:null)],
      ['Ожидалось',item.expected],['Наблюдение',item.observed],['Причина',item.reason],
      ['Подтверждение источника',confidence[item.confidence]],['Свидетельство',item.evidence]
    ].map(([label,value])=><div key={label}><dt>{label}</dt><dd>{value || 'нет данных'}</dd></div>)}</dl>
    {(item.key==='vpn'||item.key==='shop')&&<small>У каждой проверки свой график. Срок всего результата заканчивается вместе с первым из измерений. Обновление читает доступные данные.</small>}
    <details><summary>История измерений за сеанс</summary>
      {history.length ? history.map(record => <small key={record.attemptAt}>{stamp(record.attemptAt)} · {record.observed || 'нет данных'} · {confidence[record.confidence]}</small>) :
        <small>Подтверждённых измерений нет.</small>}
    </details>
  </div>
}

const pages = ['Что происходит?', 'Что делать?', 'Выполнить', 'Поручить Codex']
function Panel({section,component,facts,operation,read,label,disabled,close}) {
  const context = useContext(Summary)
  const row = context.rows.find(x=>x.key===component)
  const [page,show] = useState(0)
  const [text,change] = useState(null)
  const [preview,confirm] = useState(false)
  const dialog = useRef(null)
  const scroller = useRef(null)
  const route = useRef(location.hash)
  const [list,setList]=useState(false)
  const jump=section==='home'&&destinations[component]
  React.useLayoutEffect(()=>{
    if(scroller.current) scroller.current.scrollTop=0
  },[page,list])
  useEffect(()=>{
    const sheet = dialog.current
    const dismiss = () => sheet.close()
    const hide = () => {if (document.hidden) dismiss()}
    const vp=window.visualViewport
    const resize=()=>{
      const height=Math.min(window.innerHeight,vp?.height||window.innerHeight)
      const bottom=Math.max(0,window.innerHeight-height-(vp?.offsetTop||0))
      sheet.style.setProperty('--viewport-height',height+'px')
      sheet.style.setProperty('--bottom-gap',(bottom+10)+'px')
    }
    resize()
    sheet.showModal()
    scroller.current.scrollTop=0
    vp?.addEventListener('resize',resize)
    vp?.addEventListener('scroll',resize)
    window.addEventListener('resize',resize)
    window.addEventListener('hashchange',dismiss)
    document.addEventListener('visibilitychange',hide)
    return () => {
      vp?.removeEventListener('resize',resize)
      vp?.removeEventListener('scroll',resize)
      window.removeEventListener('resize',resize)
      window.removeEventListener('hashchange',dismiss)
      document.removeEventListener('visibilitychange',hide)
      if (sheet.open) sheet.close()
    }
  },[])
  function openPage(index) {
    if (index===3 && text===null) change(draft(section,row,context.edition,context.now))
    show(index)
    setList(false)
    scroller.current.scrollTop = 0
  }
  function perform() {
    if (location.hash!==route.current || !online() || disabled || !read) return
    dialog.current.close()
    // A delegate from this exact mounted screen. No API dispatch based on the payload.
    read()
  }
  return <dialog ref={dialog} className="healthSheet" aria-label="Помощник" onClose={close}>
    <div className="row healthHeading"><h2>{sections[section][0]}</h2><button className="small" type="button" aria-label="Закрыть помощника" onClick={()=>dialog.current.close()}><X size={20}/></button></div>
    <div ref={scroller} className="stack healthScroll">
      <div className="chips healthTabs">{pages.map((name,i)=><button type="button" key={name} onClick={()=>openPage(i)} aria-pressed={page===i}>{name}</button>)}</div>
      {page===0 && <>
        {facts && <div className="healthStop"><b>Выбранная запись</b><p>{facts}</p></div>}
        {operation && <small>Операция · {operation}</small>}
        {component==='payments'&&<button type="button" className="small" onClick={()=>{show(2);setList(true)}}>Сверка оплат</button>}
        {component==='backups'&&<button type="button" className="small" onClick={()=>{show(2);setList(true)}}>Проверить копии</button>}
        <Facts row={row}/>
      </>}
      {page===1 && <Guide section={section} component={component} edition={context.edition}/>}
      {page===2 && <>
        {component==='payments'&&(list?<PaymentReview/>:<button type="button" className="small" onClick={()=>setList(true)}>Сверка оплат</button>)}
        {component==='backups'&&(list?<Catalog/>:<button type="button" className="small" onClick={()=>setList(true)}>Проверить копии</button>)}
        {jump&&<button type="button" className="small" onClick={()=>{
          if(location.hash!==route.current)return
          dialog.current.close()
          location.hash=jump[1]
        }}>{jump[0]}</button>}
        <p>{operation || 'Изменения выполняются только в исходной карточке.'}</p>
        <small>{!online() ? 'Нет сети. Действие не будет отложено.' :
          !read ? 'Вернитесь в форму и проверьте выбранную запись. Автоматическое выполнение недоступно.' :
          disabled ? 'Дождитесь завершения текущей проверки.' : 'Только повторное чтение. Никаких изменений или подтверждений от вашего имени.'}</small>
        {read && <button className="action main" type="button" disabled={disabled || !online()} onClick={perform}>{label}</button>}
      </>}
      {page===3 && <>
        <b>{preview ? 'Предпросмотр черновика' : 'Локальный черновик'}</b>
        <small>Раздел, категория, версия, результат и относительное время. Ссылок и вложений нет. Не добавляйте имена, адреса, ключи или платёжные данные.</small>
        {preview ? <p className="healthPreview">{text}</p> :
          <textarea aria-label="Текст черновика" maxLength={1200} rows={7} autoComplete="off" autoCorrect="off" spellCheck={false} value={text||''} onChange={e=>change(e.target.value)}/>}
        <button type="button" className="small" disabled={!text?.trim()} onClick={()=>confirm(!preview)}>{preview?'Изменить черновик':'Предпросмотр'}</button>
        <small>Подписка и безопасный маршрут не подтверждены. Отправка недоступна. Текст останется здесь до закрытия панели.</small>
      </>}
    </div>
  </dialog>
}

export function SectionHelp({section,component=sections[section][1],facts,operation,read,label,disabled=false}) {
  const [opened,open] = useState(false)
  return <>
    <button className="small healthHelp" type="button" aria-label="Помощник" onClick={()=>open(true)}>
      <span aria-hidden="true" className="healthQuestion">?</span>Помощник</button>
    {opened && <Panel section={section} component={component} facts={facts} operation={operation}
      read={read} label={label} disabled={disabled} close={()=>open(false)}/>}
  </>
}

const eventKinds = {open:'Сбой',change:'Изменение',resolved:'Восстановление'}
const deliveries = {
  suppressed:'Оповещение подавлено источником',blocked:'Уведомления отключены',
  history:'Только история',attempt:'Доставка не подтверждена',posted:'Доставлено в Android'
}
const problems = {
  lost:'История источника изменилась. Позиция чтения сохранена.',
  invalid:'Формат ленты не поддерживается.',unsupported:'Сервер пока не поддерживает ленту.',
  denied:'Сервер не подтвердил доступ к ленте.',unavailable:'Нет ответа от источника.',
  storage:'Не удалось подтвердить сохранение событий.'
}
function serviceEvents() {
  try {
    const raw=window.Device.serviceEventState?.()
    if (!raw || raw==='!') return null
    return JSON.parse(raw)
  } catch { return {problem:'storage'} }
}

function ServiceEvents({expanded,now}) {
  const [data,setData] = useState(serviceEvents)
  const [opened,open] = useState(Boolean(expanded))
  const [target,select] = useState('')
  const [error,warn] = useState(false)
  const panel = useRef(null)
  const update = useCallback(()=>{
    if (document.hidden) return
    const next=serviceEvents()
    if (!next || next.problem==='denied') {
      setData(next ? {problem:'denied'} : null)
      select('')
      open(false)
      return
    }
    setData(next)
    const seq=window.Device.serviceEventTarget?.()
    if (seq && /^(?:observer-)?[1-9][0-9]{0,15}$/.test(seq)) { select(seq); open(true) }
  },[])
  useEffect(()=>{
    const revoke=()=>{setData({problem:'denied'});select('');open(false)}
    update()
    window.addEventListener('serviceAccessLost',revoke)
    window.addEventListener('entryLockChanged',update)
    document.addEventListener('visibilitychange',update)
    return ()=>{
      window.removeEventListener('serviceAccessLost',revoke)
      window.removeEventListener('entryLockChanged',update)
      document.removeEventListener('visibilitychange',update)
    }
  },[update])
  useEffect(()=>{update()},[now,update])
  useEffect(()=>{
    if (!data?.busy) return
    const timer=window.setTimeout(update,650)
    return ()=>window.clearTimeout(timer)
  },[data,update])
  useEffect(()=>{
    if (!opened || !target || !panel.current) return
    const selected=panel.current.querySelector('[aria-current=true]')
    const focus = selected || panel.current
    focus.scrollIntoView({block:'center'})
  },[opened,target])
  if (!data) return expanded?<small>Сводка доступна при открытии приложения. Фоновые оповещения не подтверждены.</small>:null
  if (data.problem==='denied') return <small role="status">Доступ к событиям закрыт. Войдите заново.</small>
  const rows=(data.events || []).slice().reverse()
  const unread=rows.filter(row=>!row.read).length
  const muted=data.permission && data.permission!=='allowed'
  const note=!online()?'Нет сети.':problems[data.problem] ||
    (data.at && now-data.at>900?'Сведения устарели.':!data.at?'Нет свежих данных.':'')
  const deliveryHint=data.permission==='channel'?'Канал уведомлений отключён.':
    muted?'Уведомления отключены.':data.restricted?'Фоновая работа ограничена.':
    data.saving||data.idle?'Экономия заряда может задержать доставку.':
    !data.scheduled?'Фоновая проверка не запланирована.':''
  function mark(row){
    const saved=window.Device.readServiceEvent?.(String(row.seq))
    warn(!saved)
    update()
  }
  return <div className="serviceEvents" ref={panel}>
    <button className="row eventToggle" type="button" aria-expanded={opened} onClick={()=>{select('');open(!opened)}}>
      <b>{'События сервисов'+(unread?' · '+unread:'')}</b><ChevronDown size={16}/>
    </button>
    <small role="status">{[note,deliveryHint,'Доступно при открытии.'].filter(Boolean).join(' ')}</small>
    {opened && <div className="eventList">
      <small>Фоновая доставка за 15 минут не подтверждена.</small>
      {target.startsWith('observer-') && target!=='observer-'+data.observer?.id && <small role="status">Это событие уже не входит в последнюю независимую сводку.</small>}
      {data.observer?.at > 0 ? <small role="status" aria-current={target === 'observer-'+data.observer.id}>
        {(now<data.observer.at || now-data.observer.at>200)?'Независимые сведения устарели.':
          data.observer.visible==='down'?'Независимая проверка: внешний вход недоступен.':
          data.observer.visible==='up'?'Независимая проверка: внешний вход доступен.':'Независимая проверка: недостаточно данных.'}
        {data.observer.id > 0 && ' Событие №'+data.observer.id+'.'} {'Сведения на '+stamp(data.observer.at)}
      </small> : <small>Без связи с CONTROL независимый сигнал SHOP недоступен.</small>}
      {data.at && <small>{note?'Сохранено':'Сведения на'} {stamp(data.at)}</small>}
      {data.backgroundAt && <small>Последнее фоновое чтение · {stamp(data.backgroundAt)}</small>}
      {data.pauseFrom && <small>Перерыв в проверках с {stamp(data.pauseFrom)} до {stamp(data.pauseTo)}</small>}
      {data.gapAt && <small>Часть истории пропущена{data.gapFrom && data.gapTo ?
        ' · записи '+data.gapFrom+'–'+data.gapTo:''} · {stamp(data.gapAt)}. Пропуск не подтверждает восстановление.</small>}
      <div className="eventActions">
        {muted && <button className="small" type="button" onClick={()=>window.Device.serviceEventSettings?.()}>Настроить уведомления</button>}
        {data.observerEnrollment && <button className="small" type="button" onClick={()=>window.Device.configureObserver?.()}>Подключить независимый канал</button>}
        <button className="small" type="button" disabled={!online()||data.busy}
          onClick={()=>{window.Device.refreshServiceEvents?.();update()}}>Обновить события</button>
      </div>
      {error && <small role="alert">Не удалось сохранить отметку.</small>}
      {target && !rows.some(row=>String(row.seq)===target) && <small>Событие отсутствует в последних записях.</small>}
      {!rows.length && <small>Сохранённых событий нет.</small>}
      {rows.map(row=><div key={row.seq} className="eventItem" aria-current={String(row.seq)===target?'true':undefined}>
        <b>{functions[row.key][0]+' · '+eventKinds[row.kind]}</b>
        <small>Подтверждено · {stamp(row.confirmedAt)}</small>
        <small>{row.background?'В фоне':'При открытии'} · {stamp(row.receivedAt)}</small>
        <small>{deliveries[row.delivery]}{row.postedAt && row.postedAt>=row.confirmedAt ?
          ' · через '+(row.postedAt-row.confirmedAt)+' с':''}</small>
        {row.read?<small>Прочитано</small>:<button type="button" className="small" onClick={()=>mark(row)}>Отметить прочитанным</button>}
      </div>)}
    </div>}
  </div>
}

function EventShortcut({now}) {
  const [unread,setUnread]=useState(0)
  useEffect(()=>{
    function refresh(){
      const data=serviceEvents()
      setUnread(data && data.problem!=='denied' && Array.isArray(data.events) ?
        data.events.filter(row=>row && !row.read).length : 0)
    }
    function clear(){setUnread(0)}
    refresh()
    window.addEventListener('entryLockChanged',refresh)
    window.addEventListener('serviceAccessLost',clear)
    return ()=>{
      window.removeEventListener('entryLockChanged',refresh)
      window.removeEventListener('serviceAccessLost',clear)
    }
  },[now])
  return <a className="summaryBell" href="#diagnostics/events" aria-label={'События сервисов'+(unread?' · '+unread:'')}>
    <Bell size={19} aria-hidden="true"/>{unread>0&&<b aria-hidden="true">{unread>99?'99+':unread}</b>}
  </a>
}

export function HealthSummary({detail=false}) {
  const context = useContext(Summary)
  const {rows,now,status,read,at,saved} = context
  const [selected,select] = useState(null)
  const top = rows[0]
  const passed=rows.filter(r=>r.state==='ok'&&!r.open).length
  const allPassed=rows.length===Object.keys(functions).length && passed===rows.length
  const title = !at ? 'Состояние сервисов' : allPassed ? 'Все проверки пройдены' :
    functions[top.key][0]+' · '+(top.open?'Сбой не снят':states[top.state])
  const busy = status==='loading' || context.refreshing
  const base = {section:'home',read,label:'Обновить сводку',disabled:busy}
  return <section className={'card healthCard '+(detail?'fullHealth':'summaryBar')} aria-label="Сводка">
    <div className="row summaryTop">
      {detail?<b data-check={top.state}>{title}</b>:
        <button className="healthToggle" type="button" aria-label={title}
           onClick={()=>{location.hash='diagnostics'}}>
          <span>
            <b data-check={top.state}>{title}</b>
            <small>Диагностика{at&&!saved&&<span className="passedCount">{' · В норме '+passed+' из '+rows.length}</span>}</small>
          </span>
          <ChevronRight size={17} aria-hidden="true"/>
        </button>}
      {!detail&&<EventShortcut now={now}/>}
      <button type="button" className="small healthHelp healthCompact" aria-label="Помощник" onClick={()=>select(top.key)}>
        <span aria-hidden="true" className="healthQuestion">?</span></button>
    </div>
    {(saved || status!=='ready' || !at) && <SnapshotNote {...context}/>}
    {detail && <>
      {at && !allPassed && <button type="button" className="healthIssue" onClick={()=>select(top.key)}>
        <span>{top.note || (top.item.reason ? top.item.reason+'.' : 'Измерение не получено.')} {functions[top.key][1]}
        <small>{saved?'Измерение · ':''}{age(top.item.attemptAt,now)}</small></span><ChevronRight size={17}/></button>}
      {at && allPassed && <small>Старейшая проверка · {age(Math.min(...rows.map(r=>r.item.attemptAt)),now)}</small>}
      <div id="checks">
        {rows.map(row=><button type="button" key={row.key} className="row healthRow" onClick={()=>select(row.key)}>
          <span>{functions[row.key][0]}{row.open && <small>Сбой не снят</small>}</span>
          <b data-check={row.state}>{states[row.state]}</b><ChevronRight size={16}/></button>)}
      </div>
    </>}
    {(detail || !at || status !== 'ready') && <button type="button" className="small healthRead" disabled={busy || !online()} onClick={read}>
      <RefreshCw size={15} aria-hidden="true"/>{busy?'Чтение…':'Обновить сводку'}</button>}
    {selected && <Panel {...base} key={selected} component={selected} close={()=>select(null)}/>}
  </section>
}

// Network evidence belongs to an explicitly opened diagnostics section. No
 // requests on mount, timer, foreground return or owner-session change.
function NetworkEvidence() {
  const [opened,open]=useState(false), [busy,mark]=useState(false), [value,setValue]=useState(null)
  const ticket=useRef(null), visible=useRef(false)
  const reset=useCallback(()=>{
    ticket.current=null; visible.current=false; mark(false); setValue(null); open(false)
  },[])
  useEffect(()=>{
    const events=['offline','pagehide','entryLockChanged','serviceAccessLost','hashchange']
    for(const ev of events)window.addEventListener(ev,reset)
    const hide=()=>{if(document.hidden)reset()}
    document.addEventListener('visibilitychange',hide)
    return ()=>{
      ticket.current=null; visible.current=false
      for(const ev of events)window.removeEventListener(ev,reset)
      document.removeEventListener('visibilitychange',hide)
    }
  },[reset])
  const read=async()=>{
    if(!visible.current||ticket.current||!online())return
    const id={route:location.hash}
    const current=()=>ticket.current===id&&visible.current&&online()&&location.hash===id.route
    ticket.current=id; mark(true); setValue(null)
    try{
      const answer=await readFresh('networkTopology',null,18000,current)
      if(current())setValue(answer)
    }catch{if(current())setValue(null)}
    finally{if(ticket.current===id){ticket.current=null;mark(false)}}
  }
  const toggle=()=>{
    if(visible.current){reset();return}
    if(!online())return
    visible.current=true;open(true);void read()
  }
  return <>
    <section className="card healthCard summaryBar">
      <button className="healthToggle" type="button" aria-expanded={opened} disabled={!opened&&!online()} onClick={toggle}>
        <b>{opened?'Свернуть сведения о сети':'Сеть и DNS'}</b><ChevronDown size={17} aria-hidden="true"/>
      </button>
    </section>
    {opened&&<NetworkTopology active value={value} busy={busy} disabled={!online()} onRefresh={read}/>}
  </>
}

export function Diagnostics({page='',history}) {
  const {now}=useContext(Summary)
  return <>
    <header className="diagHeading">
      <a href="#home" aria-label="На главную"><ChevronLeft size={24}/></a>
      <h1 className="page-title">Диагностика</h1>
    </header>
    <div className="diagPages" role="group" aria-label="Разделы диагностики">
      {[['','Сервисы'],['events','События'],['history','История']].map(([key,title])=>
        <a key={key} href={'#diagnostics'+(key?'/'+key:'')} aria-current={page===key?'page':undefined}>{title}</a>)}
    </div>
    {page==='history'?history:page==='events'?
      <section className="card healthCard eventPage" aria-label="События">
        <ServiceEvents expanded now={now}/>
      </section>:<><HealthSummary detail/><NetworkEvidence/></>}
  </>
}
