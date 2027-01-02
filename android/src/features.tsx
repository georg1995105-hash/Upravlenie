import {rentForecast} from './rentForecast.mjs'
import {SectionHelp} from './Health'
import {OperationHistory} from './Operations'
import {dayCaption} from './shopPeriods.mjs'
import {makeReadController,isUnknownWrite} from './requestSafety.mjs'
import {monthlyFinance,expenseDraft,expenseRowFor,sameExpenseDraft,expenseEditBody,EXPENSE_CONFLICT} from './financeProjection.mjs'
import {nextMonthDate} from './rentalDateInput.mjs'
import {shopFeed,needsRefresh,shopTime,shopPaidTime} from './shopFreshness.mjs'
import {civilDay,parsePayments,calendarBounds,legacyRange,normalizeRange,paymentDays,projectPeriod} from './shopPeriods.mjs'
import {ShopPeriodPicker} from './ShopPeriodPicker'
import {nextCopy,copyChosen} from './subscriptionCopy.mjs'
import React,{useEffect,useState} from 'react'
import {api,dateText,readFresh} from './request'
import {Art,styles} from './Art'
import {Copy,House,Users,Store,Wallet,Settings2,ChevronLeft,Clock3,Smartphone,ChevronRight,Plus,PenLine,Server,Check,ArrowDownToLine,Search,Activity,History,Monitor,RefreshCw} from 'lucide-react'
const day=86400000
const tabs=[['home','Главная',House],['search','Подписки',Users],['shop','Магазин',Store],['expenses','Расходы',Wallet]]
const states={ACTIVE:'Активна',EXPIRED:'Истекла',DISABLED:'Отключена',LIMITED:'Лимит исчерпан'}
const money=x=>Number(x).toLocaleString('ru-RU',{maximumFractionDigits:2})+' ₽'
const df=v=>v?dateText(v):'Нет данных'
export function useLoad(path,interval=0){
 const [data,set]=useState(null),[error,fail]=useState(''),[lastRead,readAt]=useState(null),[loadedScope,setScope]=useState(path)
 const active=React.useRef(null),renderedPath=React.useRef(path)
 renderedPath.current=path
 function run(force=false){const slot=active.current;return renderedPath.current===path&&slot?.path===path?slot.controller.refresh(force===true):Promise.resolve(false)}
 useEffect(()=>{
  setScope(path);set(null);fail('');readAt(null)
  if(!path){active.current=null;return}
  const controller=makeReadController({read:()=>api(path),now:()=>Date.now(),
   ok:(x,at)=>{if(renderedPath.current===path){set(x);fail('');readAt(at)}},fail:e=>{if(renderedPath.current===path)fail(e)}})
  active.current={path,controller};controller.refresh()
  const tick=()=>{if(!document.hidden)controller.refresh()}
  const timer=interval?window.setInterval(tick,interval):null
  if(interval){document.addEventListener('visibilitychange',tick);window.addEventListener('online',tick)}
  return ()=>{controller.stop();if(active.current?.controller===controller)active.current=null;window.clearInterval(timer);document.removeEventListener('visibilitychange',tick);window.removeEventListener('online',tick)}
 },[path,interval])
 function accept(value,at=Date.now()){if(renderedPath.current===path){set(value);fail('');readAt(at)}}
 function scopedSet(value){if(renderedPath.current===path)set(value)}
 return [loadedScope===path?data:null,loadedScope===path?error:'',run,scopedSet,loadedScope===path?lastRead:null,accept]
}
function Wait({error,retry}){return <div className="card">{error||'Загрузка…'}{error&&<button type="button" className="small" onClick={retry}>Повторить</button>}</div>}
export function Chrome({screen,theme}){
 const active=['edit','create','history'].includes(screen)?'search':['settings','servers','diagnostics'].includes(screen)?'home':screen
 return <><nav>{tabs.map(([id,text,Icon])=><a key={id} href={'#'+id} aria-current={active===id?'page':undefined}><Icon size={21}/>{text}</a>)}</nav>
 {screen==='home'&&<a href="#settings" className="gear" aria-label="Настройки"><Settings2 size={21}/></a>}</>
}
export function Banner({theme,children}){
 return <>
  <header className="hero landscape dashboardHero">
    <Art theme={theme} id="hero"/>
    <h1 className="identity"><Activity aria-hidden="true" size={22}/>Управление</h1>
  </header>
  {children}
  <section className="quick shortcuts" aria-label="Быстрые действия">
    <a className="quick-action primary" href="#create"><Plus aria-hidden="true"/>Создать<br/>подписку</a>
    <a className="quick-action" href="#search"><PenLine aria-hidden="true"/>Изменить<br/>или продлить</a>
    <a className="quick-action" href="#servers"><Server aria-hidden="true"/>Управление<br/>серверами</a>
  </section>
 </>
}
export function Chips({list,value,set,disabled=false}){return <div className="chips">{list.map(([id,title])=><button type="button" key={id} disabled={disabled} aria-pressed={id===value} onClick={()=>set(id)}>{title}</button>)}</div>}
export function Settings({theme,choose}){
 const [lock,setLock]=useState(window.Device.locked()),[info,err,retry]=useLoad('version'),[message,tell]=useState('')
 const [local]=useState(JSON.parse(window.Device.version()))
 useEffect(()=>{window.updateProgress=tell;const sync=()=>setLock(window.Device.locked());window.addEventListener('entryLockChanged',sync);return()=>{delete window.updateProgress;window.removeEventListener('entryLockChanged',sync)}},[])
 return <div className="stack"><SectionHelp section="settings" facts={lock?'Подтверждение входа включено.':'Подтверждение входа отключено.'}
   operation={err?'Версию на сервере проверить не удалось.':info?'Ответ о версии получен.':'Проверяем версию.'}
   read={()=>retry()} label="Проверить обновления"/><h2>Оформление</h2><div className="themes">{styles.map(([key,title,desc])=><button key={key} type="button" data-color={key} aria-pressed={theme===key} onClick={()=>choose(key)}>
 <div className="mini"><Art theme={key} id={key}/>{theme===key&&<Check size={18}/>}</div><b>{title}</b><small>{desc}</small></button>)}</div>
 <div className="card"><label className="row"><b>Подтверждать вход</b><input type="checkbox" role="switch" checked={lock} onChange={()=>window.Device.lock(!lock)}/></label><small>{lock?'Android предложит доступную защищённую биометрию или код телефона. Повторный вход нужен спустя минуту вне приложения. На Android 12L и старше защита также отключает снимки экрана.':'Приложение открывается без подтверждения входа.'}</small></div>
 <div className="card stack"><div className="row"><b>Обновление</b><small>Версия {local.name}</small></div>
 {info?<>{info.code>local.code?<><p>Доступна версия {info.name}</p><button className="action main" onClick={()=>{tell('Загрузка…');window.Device.upgrade()}}>Скачать и установить</button></>:<small>Установлена последняя версия</small>}</>:<small>{err||'Проверка…'}</small>}
 {message&&<p className="result">{message}</p>}<button className="small" onClick={()=>{tell('');retry()}}>Проверить обновления</button></div>
 <a className="card row" href="#history">История действий <ChevronRight/></a></div>
}
function stamp(s){return Date.parse(s)||0}
function recent(a,b){return stamp(b.online)-stamp(a.online)||newest(a,b)}
function newest(a,b){return stamp(b.created)-stamp(a.created)||(b.id||0)-(a.id||0)}
function Ordering({value,set}){
 return <div className="ordering"><Chips value={value} set={set} list={[[ 'last','По подключению'],['new','Сначала новые']]}/></div>
}
function vpnTime(value,never=false){
 if(!stamp(value))return never?'VPN · ни разу не подключался':'Время VPN неизвестно'
 const now=new Date(),date=new Date(value),yesterday=new Date(now)
 yesterday.setDate(now.getDate()-1)
 const day=date.toDateString()===now.toDateString()?'сегодня':date.toDateString()===yesterday.toDateString()?'вчера':dateText(value,false)
 return 'Последний трафик · '+day+', '+date.toLocaleTimeString('ru-RU',{hour:'2-digit',minute:'2-digit'})
}
const preferences={peopleOrder:'last',clientOrder:'last',period:'month',shopRange:null}
function SubscriptionCopy({id}){
 const [state,setState]=useState('idle')
 const alive=React.useRef(false),busy=React.useRef(false)
 useEffect(()=>{alive.current=true;return()=>{alive.current=false}},[])
 async function copy(){
  if(busy.current)return
  busy.current=true; const ticket=nextCopy()
  setState('pending')
  try{
   const copied=await copyChosen(id,ticket,()=>alive.current&&document.visibilityState==='visible',api,v=>window.Device.copy(v))
   if(alive.current)setState(copied?'copied':'idle')
  }catch{if(alive.current)setState('failed')}
  finally{busy.current=false}
 }
 return <div><button type="button" className="small" disabled={state==='pending'} onClick={copy} aria-label={'Скопировать ссылку на подписку №'+id}>
  <Copy size={15} aria-hidden="true"/>{state==='pending'?'Копирую…':state==='copied'?'Скопировано':'Копировать ссылку'}
 </button>{state==='failed'&&<small role="status">Не удалось скопировать ссылку</small>}</div>
}
export function People({q,change,filter,select}){
 const [rows,error,run]=useLoad('subscriptions',30000),[limit,more]=useState(40)
 const [sort,order]=useState(preferences.peopleOrder||'last')
 useEffect(()=>more(40),[q,filter,sort])
 const help=<SectionHelp section="search" facts={error?'Не удалось обновить список.':rows?'Список подписок загружен.':'Загрузка списка.'} read={run} label="Обновить список"/>
 if(!rows)return <>{help}<Wait error={error} retry={run}/></>
 const selected=rows.filter(p=>{
 const text=q.trim().toLowerCase()
 if(text&&!p.username.toLowerCase().includes(text)&&p.id+''!==text&&p.tg!==text)return false
 if(filter==='all')return true
 if(filter==='expired')return p.status==='EXPIRED'
 if(filter==='never')return !p.online&&!p.first&&!p.ever
 if(p.status!=='ACTIVE'||Date.parse(p.expireAt)<=Date.now()||!p.online)return false
 return filter==='today'?new Date(p.online).toDateString()===new Date().toDateString():Date.now()-Date.parse(p.online)>=Number(filter)*day
 }).sort(sort==='last'?recent:newest)
 return <div className="stack">{help}<div className="row"><a className="small" href="#create"><Plus size={16}/>Создать</a><a className="small" href="#history"><History size={16}/>История</a></div>
 <label className="field"><input type="search" placeholder="Юзернейм, ID или Telegram ID" value={q} onChange={e=>change(e.target.value)}/></label>
 <Chips value={filter} set={select} list={[['all','Все'],['today','Сегодня'],['7','7+ дней'],['14','14+ дней'],['30','30+ дней'],['never','Ни разу'],['expired','Истекли']]}/>
 <Ordering value={sort} set={v=>{preferences.peopleOrder=v;order(v)}}/>
 <small>{selected.length} из {rows.length} · {['7','14','30'].includes(filter)?'Действующие без активности за этот срок':'в списке'}</small>
 {error&&<p className="error">{error}</p>}
 {selected.slice(0,limit).map(p=><div key={p.id} className="card stack"><a className="person" href={'#edit/'+p.id}><span className="avatar">{p.username.slice(0,2).toUpperCase()}</span><div><b>{p.username}</b><small>{sort==='new'?'Создана '+dateText(p.created,false):states[p.status]+' · до '+dateText(p.expireAt,false)}</small><small className="lastVPN">{vpnTime(p.online,!p.ever&&!p.first)}</small></div><ChevronRight size={17}/></a><SubscriptionCopy id={p.id}/></div>)}
 {!selected.length&&<p>Нет подписок по этому фильтру</p>}
 {limit<selected.length&&<button className="action" onClick={()=>more(limit+40)}>Показать ещё</button>}</div>
}
export function Devices({user}){
 const [snapshot,err,retry,set]=useLoad('deviceStatus&id='+user.id,30000)
 const [edit,pick]=useState(''),[name,type]=useState(''),[msg,say]=useState(''),[busy,wait]=useState(false)
 const [open,show]=useState(''),[all,expand]=useState(false)
 const items=snapshot?.items
 const last=snapshot?snapshot.online:user.online
 const ordered=items?.slice().sort((a,b)=>stamp(b.lastVpnAt)-stamp(a.lastVpnAt)||newest(a,b))
 const more=items?.length>4
 function toggle(key){show(key===open?'':key);pick('');say('')}
 async function act(d,remove){
  wait(true);say('')
  try{
   const next=await api(remove?'detach':'rename','POST',{id:user.id,key:d.key,name,confirm:remove?d.key:null})
   set(prev=>({...prev,items:next}));toggle('');say(remove?'Устройство отвязано':'Имя сохранено')
  }catch(e){if(isUnknownWrite(e)&&Array.isArray(e.readback?.items))set(e.readback);say(e.message)}finally{wait(false)}
 }
 return <div className="card deviceList">
  <b className="userName">{user.username}</b>
  <div className="lastVPN">{vpnTime(last,snapshot?.never)}</div>
  <div className="row deviceHeader"><b>Устройства</b><span>{items?.length??'…'}{user.hwidDeviceLimit?' из '+user.hwidDeviceLimit:''}</span></div>
  {err&&<Wait error={err} retry={retry}/>}
  {msg&&<p className="result" role="status">{msg}</p>}
  {!items?!err&&<Wait retry={retry}/>:!items.length?<p>Нет зарегистрированных устройств</p>:<>
   
   {ordered.slice(0,all?undefined:4).map(d=>{
    const Icon=/Windows|Linux|Mac|TV/i.test(d.os||'')?Monitor:Smartphone
    return <div key={d.key} className="device">
     <button type="button" className="deviceRow" disabled={busy} aria-expanded={open===d.key} onClick={()=>toggle(d.key)}>
      <span className="gadget"><Icon size={18}/></span>
      <span><b>{d.name||d.model||d.os||'Устройство'}</b>
       <small>{[d.name&&d.model,d.os,d.version].filter(Boolean).join(' ')}</small>
       {stamp(d.lastVpnAt)>0&&<small className="lastVPN">{vpnTime(d.lastVpnAt)}</small>}
      </span>
      <ChevronRight className="chev" size={18}/>
     </button>
     {open===d.key&&<div className="deviceBody stack">
      <small>Добавлено · {df(d.created)}<br/>Запись в панели обновлена · {df(d.updated)}</small>
      {edit==='name'?<><label className="field">Имя в приложении<input onKeyDown={e=>{if(e.key==="Enter")e.preventDefault()}} value={name} onChange={e=>type(e.target.value)} maxLength={60}/></label>
       <div className="pair"><button type="button" className="small" onClick={()=>pick('')}>Отмена</button><button type="button" disabled={busy} className="small" onClick={()=>act(d,false)}>Сохранить</button></div></>
      :edit==='remove'?<><p>Отвязать устройство? Оно сможет зарегистрироваться заново при наличии ссылки.</p>
       <div className="pair"><button type="button" className="small" onClick={()=>pick('')}>Отмена</button><button type="button" disabled={busy} className="small danger" onClick={()=>act(d,true)}>Подтвердить</button></div></>
      :<div className="pair"><button type="button" className="small" onClick={()=>{type(d.name||d.model||'');pick('name')}}>Переименовать</button><button type="button" className="small danger" onClick={()=>pick('remove')}>Отвязать</button></div>}
     </div>}
    </div>
   })}
   {more&&<button type="button" className="small moreDevices" onClick={()=>{expand(!all);toggle('')}}>{all?'Свернуть':'Все устройства · '+items.length}</button>}
   {items.some(d=>!stamp(d.lastVpnAt))&&<small className="deviceHint">{items.some(d=>stamp(d.lastVpnAt))?'Время VPN есть только у части устройств.':'Время VPN доступно только по подписке.'}</small>}
  </>}
 </div>
}
export function Journal(){
 const [items,err,run]=useLoad('history')
 const fields={activeInternalSquads:'сквады',externalSquadUuid:'внешний сквад',trafficLimitBytes:'трафик',trafficLimitStrategy:'сброс трафика',hwidDeviceLimit:'лимит устройств',telegramId:'Telegram ID',tag:'тег',description:'описание',email:'email'}
 const help=<SectionHelp section="history" facts={err?'История недоступна.':items?.length?'История получена.':items?'В журнале нет действий.':'Загрузка истории.'} read={run} label="Обновить историю"/>
 return <div className="stack">{help}<OperationHistory/><small>Подписки и устройства</small>{!Array.isArray(items)?<Wait error={err} retry={run}/>:<>{!items.length&&<p>Пока нет действий</p>}{items.map((r,i)=><a className="card stack" key={i} href={'#edit/'+r.id}><div className="row"><b>{r.name}</b><small>{df(r.at*1000)}</small></div>
 <span className="mint">{r.kind==='create'?'Создана подписка':r.kind==='detach'?'Отвязано устройство':Date.parse(r.expiry)>Date.parse(r.previous)?'Продление': 'Изменена подписка'}</span>
 {r.previous!==r.expiry&&r.expiry&&<small>{r.previous&&df(r.previous)+' → '}{df(r.expiry)}</small>}<small>{(typeof r.fields==='string'?r.fields:'').split(',').map(k=>fields[k]).filter(Boolean).join(', ')}</small></a>)}</>}</div>
}
function useShopFeed(){
 const [snapshot,setSnapshot]=useState(null),[error,fail]=useState(''),[busy,setBusy]=useState(false)
 const feed=React.useRef(null)
 useEffect(()=>{
  const f=shopFeed({visible:()=>!document.hidden,timer:(fn,delay)=>window.setTimeout(fn,delay),clear:id=>window.clearTimeout(id),
   read:()=>api('shop'),busy:setBusy,ok:x=>{setSnapshot(x);fail('')},error:fail})
  feed.current=f
  document.addEventListener('visibilitychange',f.wake);window.addEventListener('online',f.wake);window.addEventListener('focus',f.wake);f.refresh()
  return ()=>{feed.current=null;f.stop();document.removeEventListener('visibilitychange',f.wake);window.removeEventListener('online',f.wake);window.removeEventListener('focus',f.wake)}
 },[])
 return [snapshot,error,()=>feed.current?.refresh(),busy]
}
export function Shop(){
 const [s,e,r,busy]=useShopFeed(),[tab,show]=useState('paid'),[q,set]=useState(''),[max,more]=useState(15),[focus,view]=useState(null)
 const [chosen,choose]=useState(preferences.shopRange),[sort,order]=useState(preferences.clientOrder)
 const [people,problem,reload]=useLoad(tab==='clients'?'subscriptions':'',30000)
 const parsed=React.useMemo(()=>s?parsePayments(s.payments,s.at):[],[s]),days=React.useMemo(()=>paymentDays(parsed),[parsed])
 const help=<SectionHelp key={focus?.id??tab} section="shop" component={focus||tab!=='clients'?'payments':'shop'}
   facts={focus?'Выбрана карточка клиента.':tab==='clients'?'Список клиентов.':tab==='issues'?'Платежи без подтверждения выдачи.':'Платежи за выбранный период.'}
   operation={busy?'Чтение отчёта.':e||!s||needsRefresh(s.at)?'Текущий отчёт не подтверждён.':'Получен отчёт магазина.'}
   disabled={busy} read={r} label="Обновить платежи"/>
 if(!s)return <>{help}<Wait error={e} retry={r}/></>
 const index=new Map(s.clients.map(c=>[c.id,c]))
 const label=c=>c?.username?'@'+c.username:c?.tg?'Telegram '+c.tg:'Клиент №'+(c?.id||'—')
 const matches=c=>!q.trim()||[c?.username,c?.tg,String(c?.id)].some(x=>x&&x.toLowerCase().includes(q.trim().replace(/^@/,'').toLowerCase()))
 const problems=s.payments.filter(p=>p.check)
 const bounds=calendarBounds(parsed),range=chosen?normalizeRange(chosen.from,chosen.to,bounds.min,bounds.max):legacyRange(preferences.period,bounds)
 const periodData=projectPeriod(parsed,range),applyPeriod=v=>{preferences.shopRange=v;choose(v);more(15);set('');show('paid')}
 const byId=new Map((people||[]).map(u=>[u.id,u]))
 const clients=tab==='clients'?s.clients.filter(matches).map(c=>{
  const latest=(c.ids||[]).map(id=>byId.get(id)).filter(Boolean).sort(recent)[0]
  return {...c,online:latest?.online}
 }).sort(sort==='last'?recent:newest):[]
 const list=focus?s.payments.filter(p=>p.client===focus.id):tab==='clients'?clients:(tab==='paid'?periodData.paid:problems).filter(p=>matches(index.get(p.client)))
 const kinds={NEW:'Покупка',RENEW:'Продление',CHANGE:'Смена тарифа',TRAFFIC:'Трафик'}
 return <div className="stack">
 {help}
 {e&&<p className="error">{e}</p>}
 {!focus?<><section className="card balance revenue">
 <div className="row"><b>Выручка</b></div>
   <strong>{money(periodData.total)}</strong>
   <p>Оплат · {periodData.count}　Продлений · {periodData.renew}</p>
   {!!periodData.currencies.length&&<div className="shopCurrencyDetails"><span>RUB · {periodData.rub.count} оплат</span>{periodData.currencies.map(v=><span key={v.currency}>{(v.cents/100).toLocaleString('ru-RU',{maximumFractionDigits:2})} {v.currency} · {v.count} оплат</span>)}</div>}
   <ShopPeriodPicker value={range} commit={applyPeriod} bounds={bounds} parsed={parsed} days={days} sourceAt={s.at}/>
   {range.to>civilDay(s.at*1000)&&<small role="status">Данные за конец выбранного периода ещё не получены.</small>}
 </section>
  <div className="row"><small aria-live="polite">{e||needsRefresh(s.at)?'Последние полученные данные':'Данные магазина'}: {shopTime(s.at)} · МСК</small>
  <button type="button" className="small" aria-label="Обновить платежи" title="Обновить платежи" disabled={busy} onClick={r}><RefreshCw size={18}/></button></div>
 <Chips value={tab} set={x=>{show(x);more(15);set('')}} list={[['paid','Платежи'],['clients','Клиенты'],['issues','Проверить · '+problems.length]]}/>
 {tab==='clients'&&<>
  <Ordering value={sort} set={v=>{preferences.clientOrder=v;order(v);more(15)}}/>
  {problem?<Wait error={problem} retry={reload}/>:sort==='last'&&<small>{people?'По последней активности VPN, затем по дате регистрации':'Загружаю активность подписок…'}</small>}
 </>}
 <label className="field"><input type="search" value={q} placeholder="Юзернейм или Telegram ID" onChange={ev=>set(ev.target.value)}/></label>
 {tab==='issues'&&<small>Оплаты без подтверждения выдачи более 10 минут за всю историю. Подарки и старые перенесённые платежи исключены.</small>}</>:<>
 <button className="small" onClick={()=>view(null)}>К списку</button>
 <div className="card stack"><b>{label(focus)}</b><small>Telegram ID · {focus.tg||'Не указан'}</small>
 {(focus.ids||[]).map(id=><div className="row" key={id}><a className="small" href={'#edit/'+id}>Подписка №{id} · устройства и срок <ChevronRight size={16}/></a><SubscriptionCopy id={id}/></div>)}
 {!focus.ids?.length&&<small>Связанных подписок нет</small>}</div><h2>Платежи клиента · вся история</h2></>}
 {!focus&&tab==='paid'&&q.trim()&&<small>Найдено {list.length} из {periodData.count} оплат за выбранный период</small>}
  {!list.length&&<p className="card">{tab==='issues'&&!q?'Зависших оплат не найдено':'Нет записей'}</p>}
 {list.slice(0,max).map((x,i)=>{
 const client=x.client?index.get(x.client):x
 return <button key={x.id??i} className="card row pay" disabled={!!focus||!client} onClick={()=>{view(client);more(15);window.scrollTo(0,0)}}><div><b>{label(client)}</b>{x.client?<><small>{x.plan||kinds[x.kind]} · {kinds[x.kind]||x.kind}</small><small>{shopPaidTime(x.date)}</small></>:<><small>Telegram ID · {x.tg||'—'}</small><small className={sort==='last'&&x.online?'lastVPN':''}>{sort==='last'&&x.online?vpnTime(x.online):'Регистрация · '+df(x.created)}</small></>}</div>{x.client?<b className="mint">{x.currency==='RUB'?money(x.price):x.price+' '+x.currency}</b>:<ChevronRight size={18}/>}</button>
 })}
 {max<list.length&&<button className="action" onClick={()=>more(max+30)}>Показать ещё</button>}</div>
}
const costSymbols={RUB:'₽',USD:'$',EUR:'€'}
const expenseAmount=(amount,sign)=>Number(amount/100).toLocaleString('ru-RU',{maximumFractionDigits:2})+' '+sign
function costText(cost){
 if(!cost.priced)return cost.unpriced?'Цены не указаны':money(0)
 if(cost.rub!==null)return money(cost.rub/100)
 return Object.entries(cost.raw).filter(([,v])=>v).map(([k,v])=>expenseAmount(v,costSymbols[k])).join(' + ')
}
const dateLabel=d=>d?.slice(0,10).split('-').reverse().join('.')
const slotKey=id=>'slot-'+id
const serviceKey=id=>'service-'+id
function PaymentSwitch({disabled,revision}){
 const read=()=>{try{return JSON.parse(window.Device.paymentsStatus?.()||'{}')}catch{return {}}}
 const [active,setActive]=useState(()=>window.Device.paymentsEnabled())
 const [status,setStatus]=useState(read)
 const [note,setNote]=useState('')
 useEffect(()=>{
  const sync=(message='')=>{setActive(window.Device.paymentsEnabled());setStatus(read());setNote(message)}
  const resume=()=>{if(!document.hidden){setActive(window.Device.paymentsEnabled());setStatus(read())}}
  window.paymentResult=sync
  resume()
  document.addEventListener('visibilitychange',resume);window.addEventListener('focus',resume)
  return ()=>{delete window.paymentResult;document.removeEventListener('visibilitychange',resume);window.removeEventListener('focus',resume)}
 },[revision])
 return <div className="card stack">
  <label className="row"><b>Напомнить за 3 дня</b><input type="checkbox" role="switch" checked={active}
    disabled={disabled&& !active} onChange={()=>window.Device.payments(!active)}/></label>
  <small>В 09:00 МСК; Android может задержать доставку. Пропущенное напоминание появится при восстановлении работы до даты оплаты.</small>
  {status.allowed===false?<div className="row"><small role="status">Уведомления отключены Android.</small><button type="button" className="small" onClick={()=>window.Device.paymentsOpenSettings?.()}>Настройки</button></div>:active&&<small role="status">{status.next?(status.catchup?'Ожидается сегодня: ':'Следующее напоминание: ')+dateLabel(status.next)+(status.catchup?'':' · 09:00 МСК'):'Нет предстоящих напоминаний'}</small>}
  {note&&<small role="status">{note}</small>}
 </div>
}
function FinanceSummary({shop,budget,readAt,shopError,expenseError}){
 if(!shop)return shopError?<small role="status">{shopError}</small>:null
 let value
 try{value=monthlyFinance(shop,budget,Date.now(),readAt)}catch(e){return <small role="alert">{e.message}</small>}
 if(!value)return null
 const {revenue,expenses,knownFees,unknownFees,net,daily,rangeLabel,incomplete,sameMonth,staleShop,staleExpenses}=value
 const stale=staleShop||staleExpenses||!!shopError||!!expenseError
 const visibleNet=stale?null:net
 const maximum=Math.max(1,revenue,expenses||0),peak=Math.max(1,...daily.map(d=>d.cents))
 const fmt=v=>money(v/100)
 const bar=(label,amount,muted=false)=><div className="stack" style={{gap:4}}><div className="row"><small>{label}</small><b>{amount===null?'—':fmt(amount)}</b></div>
  {amount!==null&&<div className="track" aria-hidden="true"><i style={{width:Math.min(100,amount/maximum*100)+'%',background:'var(--accent)',opacity:muted?0.55:1}}/></div>}</div>
 return <section className="card stack financeSummary" aria-label="Финансы за месяц">
  <div className="row"><b>{unknownFees?'Оценка до неизвестных комиссий':'Оценка месяца'}</b><b className="mint">{visibleNet===null?'—':fmt(visibleNet)}</b></div>
  <small>{rangeLabel} · МСК</small>
  {bar('Подтверждённая выручка',revenue)}
  {bar('Месячный план расходов',expenses,true)}
  <div className="row"><small>Известные комиссии</small><b>{fmt(knownFees)}</b></div>
  {!!unknownFees&&<small>Комиссия неизвестна: {unknownFees} оплат. Итог не является точной прибылью.</small>}
  {!!value.foreignCurrencies.length&&<small>Платежи в других валютах не переведены в рубли.</small>}
  {incomplete&&<small>Не все расходы подтверждены, итог пока недоступен.</small>}
  {!sameMonth&&<small>Снимок относится к прошлому месяцу; не смешиваем с текущим планом.</small>}
  <div className="stack" style={{gap:4}}>
   <small>Выручка по дням</small><div style={{display:'grid',gridTemplateColumns:'repeat('+Math.max(1,daily.length)+', minmax(0, 1fr))',gap:3,alignItems:'end',height:36}} role="img" aria-label={'Дневная выручка: '+daily.map(d=>dayCaption(d.day)+' '+fmt(d.cents)).join(', ')}>
    {daily.map(d=><span key={d.day} title={dayCaption(d.day)+' · '+fmt(d.cents)} style={{height:(d.cents?Math.max(3,36*d.cents/peak):1)+'px',background:d.cents?'var(--accent)':'var(--wash)',borderRadius:3}}/>)}
   </div><div className="row"><small>1</small><small>{daily.length}</small></div>
  </div>
  <small>{stale?'Последние полученные данные':'Снимок магазина'}: {shopTime(shop.at)} · МСК{Number.isFinite(readAt)?'; расходы получены '+shopTime(readAt/1000)+' · МСК':''}</small>
  {(shopError||expenseError)&&<small role="status">{shopError||expenseError}</small>}
  <small>Расходы — текущий план, а не история списаний.</small>
 </section>
}
function RentForecast({budget,readAt,stale,disabled,onSelect}){
 const now=Date.now(),f=rentForecast(budget,now)
 if(!f)return <small role="status">Не удалось сверить прогноз на 30 дней. Обновите расходы.</small>
 const sums=Object.entries(f.amounts).map(([code,n])=>expenseAmount(n,costSymbols[code]))
 return <section className="card stack" aria-label="Прогноз на 30 дней" style={{overflowWrap:'anywhere'}}>
  <b>Прогноз на 30 дней</b>
  <small>{dayCaption(f.from)} – {dayCaption(f.end)} · МСК</small>
  {(stale||!Number.isFinite(readAt)||Math.abs(now-readAt)>120000)&&<small role="status">Последние полученные данные. Обновите расходы.</small>}
  <strong>{sums.length?sums.join(' + '):f.inRange?'Цены не указаны':'В этом периоде нет известных дат'}</strong>
  <small>Ближайшие платежи · {f.inRange}{f.unpriced?' · Без цены · '+f.unpriced:''}</small>
  <small>Оценка по одной дате на каждую запись. Нужна сверка у поставщика.</small>
  {!!(f.undated||f.past||f.skipped)&&<small>Вне суммы · Без даты {f.undated} · Дата прошла {f.past} · Исключено из продления или на проверке {f.skipped}</small>}
  {!!f.entries.length&&<details>
   <summary style={{padding:'12px 0'}}>Показать сроки</summary>
   <div className="stack">{f.entries.map(row=>
    <button className="plain" style={{width:'100%',textAlign:'left',whiteSpace:'normal',overflowWrap:'anywhere',minHeight:48}} type="button" disabled={disabled} key={row.key} onClick={()=>onSelect(row.key)}>
      <b>{row.name}</b><br/>
      <small>{row.day!==null?(row.day<f.from?'Дата прошла · ':'')+dayCaption(row.day)+' · ':''}{row.label} · {row.price?expenseAmount(row.price.minor,costSymbols[row.price.currency]):'Без цены'}</small>
    </button>
   )}</div>
  </details>}
 </section>
}
export function Expenses(){
 const [s,e,run,,expenseReadAt,acceptExpense]=useLoad('expenses',60000),[shop,err]=useShopFeed()
 const [edit,select]=useState(location.hash.split('/')[1]||''),[form,fill]=useState({base:null,price:'',symbol:'₽',name:'',alias:'',due:'',dueTouched:false,url:''})
 const [msg,tell]=useState(''),[notice,setNotice]=useState(''),[busy,wait]=useState(false),[clear,confirmClear]=useState(false),[refreshNeeded,markRefresh]=useState(false)
 const budget=s?.budget
 const alive=React.useRef(false),saving=React.useRef(false),editRef=React.useRef(edit)
 editRef.current=edit
 useEffect(()=>{alive.current=true;return()=>{alive.current=false}},[])
 useEffect(()=>{
  if(!edit||!budget)return
  const match=expenseRowFor(budget,edit)
  if(!match)return
  const draft=expenseDraft(match.kind,match.row)
  if(draft)fill(draft)
  const frame=requestAnimationFrame(()=>document.getElementById('p'+edit)?.scrollIntoView({block:'center'}))
  return ()=>cancelAnimationFrame(frame)
 },[edit,!!budget])
 const help=<SectionHelp key={edit} section="expenses"
   facts={edit?'Выбрана строка расходов. Дата в форме может ещё не быть сохранена.':'Сводка расходов и сроков.'}
   operation={busy?'Сохранение выполняется.':refreshNeeded||notice?'Перед повтором сверьте результат записи.':e||!budget?'Нет текущего расчёта.':'Расчёт получен.'}
   disabled={busy} read={retry} label="Обновить расходы"/>
 if(!s)return <>{help}<Wait error={e} retry={run}/></>
 if(!budget)return <>{help}<div className="card">Обновление расчёта расходов пока недоступно на сервере. <button className="small" type="button" onClick={run}>Повторить</button></div></>
 const {monthly,nextSeven,earliest,optionalUnpriced,fxDate,fxState,review}=budget
 const exclusions=review?.exclusions||[]
 function open(key){
  if(saving.current||refreshNeeded)return
  tell('');setNotice('');confirmClear(false);select(edit===key?'':key)
 }
 const set=(key,value)=>fill(v=>({...v,[key]:value}))
 const current=expenseRowFor(budget,edit)
 const same=!!current&&sameExpenseDraft(form,current.kind,current.row)
 const confirmed=same&&form.base.revision!==null
 function useCurrent(){
  if(!current||saving.current)return
  const draft=expenseDraft(current.kind,current.row)
  if(draft){fill(draft);tell('');setNotice('');confirmClear(false)}
 }
 async function retry(){if(await run(true)){markRefresh(false);if(notice)setNotice('Текущее состояние обновлено. Проверьте прежнюю операцию перед новым действием.')}}
 async function save(kind,key,reset=false){
  if(saving.current||refreshNeeded||editRef.current!==key||!current||current.kind!==kind)return
  const draft=form
  let body
  try{body=expenseEditBody(draft,kind,current.row,reset)}
  catch(ex){tell(ex.message);return}
  if(!body){select('');return}
  saving.current=true;wait(true);tell('');setNotice('')
  const active=()=>alive.current&&editRef.current===key
  let attempted=false
  try{
   // Use a fresh GET rather than the old editor snapshot. The server
   // then conditionally mutates the same durable row revision atomically.
   const snapshot=await readFresh('expenses',null,50000,active)
   if(!active())return
   if(!snapshot?.budget)throw Error('Не удалось получить текущие расходы.')
   acceptExpense(snapshot)
   const fresh=expenseRowFor(snapshot.budget,key)
   if(!fresh||fresh.kind!==kind)throw Object.assign(Error('Строка больше недоступна. Черновик не сохранён.'),{code:EXPENSE_CONFLICT})
   body=expenseEditBody(draft,kind,fresh.row,reset)
   if(!body){select('');return}
   attempted=true
   const reply=await api(kind==='slot'?'expenseSlot':'expenseRow','PUT',body)
   if(!active())return
   if(reply?.ok===false&&reply.code===EXPENSE_CONFLICT){
    setNotice('Данные изменились во время сохранения. Черновик не сохранён; проверьте актуальную строку.')
    markRefresh(!(await run(true)));return
   }
   if(reply?.ok!==true){
    setNotice('Результат сохранения не подтверждён. Сначала сверьте актуальную строку.')
    markRefresh(!(await run(true)));return
   }
   if(kind==='node')window.dispatchEvent(new Event('upravlenie:nodes-changed'))
   const refreshed=await run(true)
   if(active()){markRefresh(!refreshed);select('');confirmClear(false)}
  }catch(ex){
   if(!active())return
   if(!attempted){tell(ex.code===EXPENSE_CONFLICT?ex.message:'Не удалось сверить текущие данные. Запись не отправлена. '+ex.message)}
   else if(isUnknownWrite(ex)){
    setNotice(ex.message)
    if(ex.readback?.budget){acceptExpense(ex.readback);select('');confirmClear(false);markRefresh(false)}
    else markRefresh(true)
   }else tell(ex.message)
  }finally{saving.current=false;if(alive.current)wait(false)}
 }
 const draftWarning=edit&&!confirmed&&<small role="alert">{!current?'Строка больше недоступна.':same?'Сервер пока не подтвердил версию строки.':'Данные изменились. Черновик не сохранён.'} {!same&&current&&<button type="button" className="small" disabled={busy||refreshNeeded} onClick={useCurrent}>Открыть актуальные данные</button>}</small>
 const priceInput=<><label className="field">Стоимость в месяц<input type="number" step=".01" min="0" max="9999999" value={form.price} disabled={busy} onChange={ev=>set('price',ev.target.value)}/></label>
 <Chips value={form.symbol} list={Object.values(costSymbols).map(v=>[v,v])} disabled={busy} set={v=>set('symbol',v)}/></>
  const setDue=value=>fill(v=>({...v,due:value,dueTouched:true}))
  const proposal=nextMonthDate(form.due)
  const dueInput=<><label className="field">Дата оплаты<input type="date" value={form.due} disabled={busy} onChange={ev=>setDue(ev.target.value)}/></label>
   {proposal&&<div className="row"><button type="button" className="small" disabled={busy} onClick={()=>setDue(proposal)}>Продлено</button><small>Предложить {dateLabel(proposal)}; дата изменится после сохранения.</small></div>}
   {form.base?.dueSource==='legacy_name'&&form.due&&!form.dueTouched&&<div className="row"><small>Дата из прежнего названия.</small><button type="button" className="small" disabled={busy||!confirmed} onClick={()=>setDue(form.due)}>Закрепить дату</button></div>}</>
 function expenseRow(n,kind){
  const key=kind==='node'?n.id:serviceKey(n.id)
  const status=n.payment==='paused'?'Оплата на паузе':n.payment==='stopped'?'Не продлевается':n.payment==='review'?'Проверить оплату':''
  const editableDate=n.dueEditable===true && !status
  function submit(ev){
   ev.preventDefault()
   if(confirmed&&!refreshNeeded)save(kind,key)
  }
  return <div className="card stack" id={'p'+key} key={key}>
   <button className="row plain" type="button" disabled={busy||refreshNeeded} onClick={()=>open(key)} aria-expanded={edit===key}>
    {n.provider?<div><b>{n.alias||n.name}</b><small>{n.provider}</small></div>:<b>{n.alias||n.name}</b>}
    <span>{status||n.price||'Указать цену'}</span><PenLine size={15}/>
   </button>
   {edit!==key&&n.dueEditable===true&&!status&&<small>{n.due?'Оплата · '+dateLabel(n.due)+(n.dueSource==='legacy_name'?' · из названия':''):'Дата оплаты не указана'}</small>}
   {edit===key&&<form className="stack" onSubmit={submit}>
    <label className="field">Название<input value={form.alias} placeholder={n.name} maxLength={80} disabled={busy} onChange={ev=>set('alias',ev.target.value)}/></label>
    {editableDate?dueInput:kind==='service'&&n.dueEditable!==true?<small>До обновления сервера для напоминания укажите дату в конце названия, например «Панель 26.12.2026».</small>:null}
    {priceInput}<small>Пустое название вернёт исходное. {kind==='service'?'Пустая цена вернёт исходную.':'Пустая цена удалит значение.'}</small>
    {draftWarning}<button className="action main" disabled={busy||refreshNeeded||!confirmed}>Сохранить</button>{msg&&<small role="alert">{msg}</small>}
   </form>}
  </div>
 }
 return <div className="stack">
 {help}
 {notice&&<small role="status">{notice}</small>}
 {edit&&!current&&draftWarning}
 {(e||refreshNeeded)&&<small role="alert">{refreshNeeded?(notice?'Требуется сверка текущих данных.':'Сохранено. Не удалось обновить экран.'):e} <button type="button" className="small" onClick={retry}>Обновить</button></small>}
 <section className="card balance"><small>Расходы в месяц</small><strong>{exclusions.length&&!monthly.priced?'Нет подтверждённых сумм':costText(monthly)}</strong>
 <p>{monthly.unpriced?'Без цены · '+monthly.unpriced:monthly.missingRate?'В исходных валютах':exclusions.length||optionalUnpriced?'По известным ценам':'Все цены учтены'}</p>
 {!!exclusions.length&&<p role="status">Проверь оплату: {exclusions.join(', ')}</p>}
 <div className="figures"><div><small>На 7 дней</small><b>{exclusions.length&&!nextSeven.priced?'Нет подтверждённых сумм':costText(nextSeven)}</b>{!!nextSeven.unpriced&&<small>Не все цены указаны</small>}</div><div><small>Ближайшая оплата{exclusions.length?' из известных':''}</small><b>{earliest?.name||'—'}</b><small>{dateLabel(earliest?.due)}{earliest?.estimated?' · из названия':''}</small></div></div></section>
 <FinanceSummary shop={shop} budget={budget} readAt={expenseReadAt} shopError={err} expenseError={e}/>
 <small>{fxState==='fresh'&&fxDate?'Курс ЦБ на '+dateLabel(fxDate):'Актуальный курс валют недоступен'}</small>
 <RentForecast budget={budget} readAt={expenseReadAt} stale={!!e||refreshNeeded} disabled={busy||refreshNeeded} onSelect={key=>{
  if(edit!==key)open(key)
  else document.getElementById('p'+key)?.scrollIntoView({block:'center'})
 }}/>
 <PaymentSwitch disabled={busy||refreshNeeded} revision={budget}/>
 {budget.nodes.map(n=>expenseRow(n,'node'))}
 <small>Инфраструктура</small>
 {budget.services.map(n=>expenseRow(n,'service'))}
 <small>Другие серверы</small>
 {budget.slots.map(n=><div className="card stack" id={'p'+slotKey(n.id)} key={n.id}>
 <button className="row plain" type="button" disabled={busy||refreshNeeded} onClick={()=>open(slotKey(n.id))}>
 <b>{n.name||'Сервер '+n.id}</b><span>{n.price||(!n.name?'Добавить':'Без цены')}</span><PenLine size={15}/></button>
 {n.name&&edit!==slotKey(n.id)&&n.due&&<small>Оплата · {dateLabel(n.due)}</small>}
 {n.name&&edit!==slotKey(n.id)&&n.url&&<a href={n.url} target="_self">Сайт хостинга</a>}
 {edit===slotKey(n.id)&&<form className="stack" onSubmit={ev=>{ev.preventDefault();if(confirmed&&!refreshNeeded)save('slot',slotKey(n.id))}}>
 <label className="field">Название<input value={form.name} maxLength={80} required disabled={busy} onChange={ev=>set('name',ev.target.value)}/></label>
 {priceInput}
 {dueInput}
 <label className="field">Сайт хостинга<input type="url" inputMode="url" placeholder="https://" value={form.url} maxLength={2048} disabled={busy} onChange={ev=>set('url',ev.target.value)}/></label>
 {draftWarning}<button className="action main" disabled={busy||refreshNeeded||!confirmed||!form.name.trim()}>Сохранить</button>
 {n.name&&(clear?<div className="stack"><small>Очистить это место?</small><div className="row"><button className="small" type="button" disabled={busy} onClick={()=>confirmClear(false)}>Отмена</button><button className="small" type="button" disabled={busy||refreshNeeded||!confirmed} onClick={()=>save('slot',slotKey(n.id),true)}>Очистить</button></div></div>:<button className="small" type="button" disabled={busy} onClick={()=>confirmClear(true)}>Очистить место</button>)}
 {msg&&<small role="alert">{msg}</small>}</form>}</div>)}
 </div>
}
