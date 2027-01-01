import React, {createContext, useCallback, useContext, useEffect, useRef, useState} from 'react'
import {ChevronDown, ChevronRight, X} from 'lucide-react'
import {readFresh} from './request'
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
        {component==='backups'&&<button type="button" className="small" onClick={()=>{show(2);setList(true)}}>Проверить копии</button>}
        <Facts row={row}/>
      </>}
      {page===1 && <Guide section={section} component={component} edition={context.edition}/>}
      {page===2 && <>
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

export function HealthSummary() {
  const context = useContext(Summary)
  const {rows,now,status,read,at,saved} = context
  const [expanded,toggle] = useState(false)
  const [selected,select] = useState(null)
  const top = rows[0], allPassed = rows.length===Object.keys(functions).length && rows.every(r=>r.state==='ok'&&!r.open)
  const title = !at ? 'Состояние сервисов' : allPassed ? 'Все проверки пройдены' :
    functions[top.key][0]+' · '+states[top.state]
  const busy = status==='loading' || context.refreshing
  const base = {section:'home',read,label:'Обновить сводку',disabled:busy}
  return <section className="card healthCard" aria-label="Сводка">
    <div className="row">
      <button className="healthToggle" type="button" aria-expanded={expanded} aria-controls="checks"
          onClick={()=>toggle(!expanded)}><ChevronDown size={18}/><b data-check={top.state}>{title}</b></button>
      <button type="button" className="small healthHelp healthCompact" aria-label="Помощник" onClick={()=>select(top.key)}><span aria-hidden="true" className="healthQuestion">?</span></button>
    </div>
    <SnapshotNote {...context}/>
    {at && !allPassed && <button type="button" className="healthIssue" onClick={()=>select(top.key)}>
      <span>{top.note || top.item.reason || 'Измерение не получено.'} {functions[top.key][1]}
      <small>{saved?'Измерение · ':''}{age(top.item.attemptAt,now)}</small></span><ChevronRight size={17}/></button>}
    {at && allPassed && <small>Старейшая проверка · {age(Math.min(...rows.map(r=>r.item.attemptAt)),now)}</small>}
    <div id="checks" hidden={!expanded}>
      {rows.map(row=><button type="button" key={row.key} className="row healthRow" onClick={()=>select(row.key)}>
        <span>{functions[row.key][0]}{row.open && <small>Сбой не снят</small>}</span>
        <b data-check={row.state}>{states[row.state]}</b><ChevronRight size={16}/></button>)}
      <small>Сводка доступна при открытии приложения. Фоновые оповещения не подтверждены.</small>
    </div>
    {(expanded || !at || status !== 'ready') && <button type="button" className="small healthRead" disabled={busy || !online()} onClick={read}>
      {busy?'Чтение…':'Обновить сводку'}</button>}
    {selected && <Panel {...base} key={selected} component={selected} close={()=>select(null)}/>}
  </section>
}
