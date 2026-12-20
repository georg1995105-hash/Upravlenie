import React,{useEffect,useState} from 'react'
import {api,dateText} from './request'
import {Art,styles} from './Art'
import {House,Users,Store,Wallet,Settings2,ChevronLeft,Clock3,Smartphone,ChevronRight,Plus,PenLine,Check,ArrowDownToLine,Search,Activity,History,Monitor,RefreshCw} from 'lucide-react'
const day=86400000
const tabs=[['home','Главная',House],['search','Подписки',Users],['shop','Магазин',Store],['expenses','Расходы',Wallet]]
const states={ACTIVE:'Активна',EXPIRED:'Истекла',DISABLED:'Отключена',LIMITED:'Лимит исчерпан'}
const money=x=>Number(x).toLocaleString('ru-RU',{maximumFractionDigits:2})+' ₽'
const df=v=>v?dateText(v):'Нет данных'
export function useLoad(path,interval=0){
 const [data,set]=useState(null),[error,fail]=useState('')
 const seq=React.useRef(0)
 async function run(){
  const id=++seq.current
  try{const x=await api(path);if(id===seq.current){set(x);fail('');return true}}
  catch(e){if(id===seq.current)fail(e.message)}
  return false
 }
 useEffect(()=>{
  set(null);fail('')
  if(!path)return
  run()
  const tick=()=>{if(!document.hidden)run()}
  const timer=interval?setInterval(tick,interval):null
  if(interval)document.addEventListener('visibilitychange',tick)
  return ()=>{++seq.current;clearInterval(timer);document.removeEventListener('visibilitychange',tick)}
 },[path,interval])
 return [data,error,run,set]
}
function Wait({error,retry}){return <div className="card">{error||'Загрузка…'}{error&&<button type="button" className="small" onClick={retry}>Повторить</button>}</div>}
export function Chrome({screen,theme}){
 const active=['edit','create','history'].includes(screen)?'search':screen==='settings'?'home':screen
 return <><nav>{tabs.map(([id,text,Icon])=><a key={id} href={'#'+id} aria-current={active===id?'page':undefined}><Icon size={21}/>{text}</a>)}</nav>
 {screen==='home'&&<a href="#settings" className="gear" aria-label="Настройки"><Settings2 size={21}/></a>}</>
}
export function Banner({theme,data}){
 return <><header className="hero landscape"><Art theme={theme} id="hero"/><div className="identity"><Activity size={18}/> УПРАВЛЕНИЕ</div><h1>Серверы<br/>и подписки<span>.</span></h1>
 </header>
 <div className="quick"><a className="quick-action primary" href="#create"><Plus/>Создать<br/>подписку</a><a className="quick-action" href="#search"><PenLine/>Изменить<br/>или продлить</a></div></>
}
export function Chips({list,value,set}){return <div className="chips">{list.map(([id,title])=><button type="button" key={id} aria-pressed={id===value} onClick={()=>set(id)}>{title}</button>)}</div>}
export function Settings({theme,choose}){
 const [lock,setLock]=useState(window.Device.locked()),[info,err,retry]=useLoad('version'),[message,tell]=useState('')
 const [local]=useState(JSON.parse(window.Device.version()))
 useEffect(()=>{window.updateProgress=tell;return()=>{delete window.updateProgress}},[])
 return <div className="stack"><h2>Оформление</h2><div className="themes">{styles.map(([key,title,desc])=><button key={key} type="button" data-color={key} aria-pressed={theme===key} onClick={()=>choose(key)}>
 <div className="mini"><Art theme={key} id={key}/>{theme===key&&<Check size={18}/>}</div><b>{title}</b><small>{desc}</small></button>)}</div>
 <div className="card"><label className="row"><b>Подтверждать вход</b><input type="checkbox" role="switch" checked={lock} onChange={()=>{window.Device.lock(!lock);setLock(!lock)}}/></label><small>Биометрия или код блокировки телефона. Запись экрана разрешена.</small></div>
 <div className="card stack"><div className="row"><b>Обновление</b><small>Версия {local.name}</small></div>
 {info?<>{info.code>local.code?<><p>Доступна версия {info.name}</p><button className="action main" onClick={()=>{tell('Загрузка…');window.Device.upgrade()}}>Скачать и установить</button></>:<small>Установлена последняя версия</small>}</>:<small>{err||'Проверка…'}</small>}
 {message&&<p className="result">{message}</p>}<button className="small" onClick={()=>{tell('');retry()}}>Проверить обновления</button></div>
 <VpsStageCard/>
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
const preferences={peopleOrder:'last',clientOrder:'last',period:'month'}
export function People({q,change,filter,select}){
 const [rows,error,run]=useLoad('subscriptions',30000),[limit,more]=useState(40)
 const [sort,order]=useState(preferences.peopleOrder||'last')
 useEffect(()=>more(40),[q,filter,sort])
 if(!rows)return <Wait error={error} retry={run}/>
 const selected=rows.filter(p=>{
 const text=q.trim().toLowerCase()
 if(text&&!p.username.toLowerCase().includes(text)&&p.id+''!==text&&p.tg!==text)return false
 if(filter==='all')return true
 if(filter==='expired')return p.status==='EXPIRED'
 if(filter==='never')return !p.online&&!p.first&&!p.ever
 if(p.status!=='ACTIVE'||Date.parse(p.expireAt)<=Date.now()||!p.online)return false
 return filter==='today'?new Date(p.online).toDateString()===new Date().toDateString():Date.now()-Date.parse(p.online)>=Number(filter)*day
 }).sort(sort==='last'?recent:newest)
 return <div className="stack"><div className="row"><a className="small" href="#create"><Plus size={16}/>Создать</a><a className="small" href="#history"><History size={16}/>История</a></div>
 <label className="field"><input type="search" placeholder="Юзернейм, ID или Telegram ID" value={q} onChange={e=>change(e.target.value)}/></label>
 <Chips value={filter} set={select} list={[['all','Все'],['today','Сегодня'],['7','7+ дней'],['14','14+ дней'],['30','30+ дней'],['never','Ни разу'],['expired','Истекли']]}/>
 <Ordering value={sort} set={v=>{preferences.peopleOrder=v;order(v)}}/>
 <small>{selected.length} из {rows.length} · {['7','14','30'].includes(filter)?'Действующие без активности за этот срок':'в списке'}</small>
 {error&&<p className="error">{error}</p>}
 {selected.slice(0,limit).map(p=><a key={p.id} className="card person" href={'#edit/'+p.id}><span className="avatar">{p.username.slice(0,2).toUpperCase()}</span><div><b>{p.username}</b><small>{sort==='new'?'Создана '+dateText(p.created,false):states[p.status]+' · до '+dateText(p.expireAt,false)}</small><small className="lastVPN">{vpnTime(p.online,!p.ever&&!p.first)}</small></div><ChevronRight size={17}/></a>)}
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
  }catch(e){say(e.message)}finally{wait(false)}
 }
 return <div className="card deviceList">
  <b className="userName">{user.username}</b>
  <div className="lastVPN">{vpnTime(last,snapshot?.never)}</div>
  <div className="row deviceHeader"><b>Устройства</b><span>{items?.length??'…'}{user.hwidDeviceLimit?' из '+user.hwidDeviceLimit:''}</span></div>
  {err&&<Wait error={err} retry={retry}/>}
  {!items?!err&&<Wait retry={retry}/>:!items.length?<p>Нет зарегистрированных устройств</p>:<>
   {msg&&<p className="result" role="status">{msg}</p>}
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
 return !items?<Wait error={err} retry={run}/>:<div className="stack"><small>Последние действия в приложении с версии 1.1</small>{!items.length&&<p>Пока нет действий</p>}{items.map((r,i)=><a className="card stack" key={i} href={'#edit/'+r.id}><div className="row"><b>{r.name}</b><small>{df(r.at*1000)}</small></div>
 <span className="mint">{r.kind==='create'?'Создана подписка':r.kind==='detach'?'Отвязано устройство':Date.parse(r.expiry)>Date.parse(r.previous)?'Продление': 'Изменена подписка'}</span>
 {r.previous!==r.expiry&&r.expiry&&<small>{r.previous&&df(r.previous)+' → '}{df(r.expiry)}</small>}<small>{r.fields.split(',').map(k=>fields[k]).filter(Boolean).join(', ')}</small></a>)}</div>
}
const periods=[['1','Сегодня'],['2','2 дня'],['3','3 дня'],['7','7 дней'],['month','Месяц']]
function revenue(shop,period){
 // Days start at midnight in Moscow. Use the snapshot clock, including across month boundaries.
 const end=shop.at*1000,offset=10800000
 const local=new Date(end+offset)
 const first=(period==='month'?Date.UTC(local.getUTCFullYear(),local.getUTCMonth(),1):
  Math.floor((end+offset)/day)*day-(Number(period)-1)*day)-offset
 const tomorrow=(Math.floor((end+offset)/day)+1)*day-offset
 const paid=shop.payments.filter(p=>stamp(p.date)>=first&&stamp(p.date)<tomorrow)
 const rub=paid.filter(p=>p.currency==='RUB')
 const fmt=ts=>new Date(ts+offset).toLocaleDateString('ru-RU',{day:'numeric',month:'short',timeZone:'UTC'})
 return {paid,count:rub.length,total:rub.reduce((v,p)=>v+Math.round(p.price*100),0)/100,
  renew:rub.filter(p=>p.kind==='RENEW').length,range:fmt(first)+(fmt(first)===fmt(end)?'':' – '+fmt(end))}
}
export function Shop(){
 const [s,e,r]=useLoad('shop',180000),[tab,show]=useState('paid'),[q,set]=useState(''),[max,more]=useState(15),[focus,view]=useState(null)
 const [period,choose]=useState(preferences.period),[sort,order]=useState(preferences.clientOrder)
 const [people,problem,reload]=useLoad(tab==='clients'?'subscriptions':'',30000)
 if(!s)return <Wait error={e} retry={r}/>
 const index=new Map(s.clients.map(c=>[c.id,c]))
 const label=c=>c?.username?'@'+c.username:c?.tg?'Telegram '+c.tg:'Клиент №'+(c?.id||'—')
 const matches=c=>!q.trim()||[c?.username,c?.tg,String(c?.id)].some(x=>x&&x.toLowerCase().includes(q.trim().replace(/^@/,'').toLowerCase()))
 const problems=s.payments.filter(p=>p.check)
 const periodData=revenue(s,period)
 const byId=new Map((people||[]).map(u=>[u.id,u]))
 const clients=tab==='clients'?s.clients.filter(matches).map(c=>{
  const latest=(c.ids||[]).map(id=>byId.get(id)).filter(Boolean).sort(recent)[0]
  return {...c,online:latest?.online}
 }).sort(sort==='last'?recent:newest):[]
 const list=focus?s.payments.filter(p=>p.client===focus.id):tab==='clients'?clients:(tab==='paid'?periodData.paid:problems).filter(p=>matches(index.get(p.client)))
 const kinds={NEW:'Покупка',RENEW:'Продление',CHANGE:'Смена тарифа',TRAFFIC:'Трафик'}
 return <div className="stack">
 {e&&<p className="error">{e}</p>}
 {!focus?<><section className="card balance revenue">
 <div className="row"><b>Выручка</b><small>{periodData.range} · МСК</small></div>
 <strong>{money(periodData.total)}</strong>
 <p>Оплат в рублях · {periodData.count}　Продлений · {periodData.renew}</p>
 <Chips list={periods} value={period} set={v=>{preferences.period=v;choose(v);more(15);set('');show('paid')}}/>
 </section>
 <small>Данные на {df(s.at*1000)} · расчёт по Москве</small>
 <Chips value={tab} set={x=>{show(x);more(15);set('')}} list={[['paid','Платежи'],['clients','Клиенты'],['issues','Проверить · '+problems.length]]}/>
 {tab==='clients'&&<>
  <Ordering value={sort} set={v=>{preferences.clientOrder=v;order(v);more(15)}}/>
  {problem?<Wait error={problem} retry={reload}/>:sort==='last'&&<small>{people?'По последней активности VPN, затем по дате регистрации':'Загружаю активность подписок…'}</small>}
 </>}
 <label className="field"><input type="search" value={q} placeholder="Юзернейм или Telegram ID" onChange={ev=>set(ev.target.value)}/></label>
 {tab==='issues'&&<small>Оплаты без подтверждения выдачи более 10 минут. Подарки и старые перенесённые платежи исключены.</small>}</>:<>
 <button className="small" onClick={()=>view(null)}>К списку</button>
 <div className="card stack"><b>{label(focus)}</b><small>Telegram ID · {focus.tg||'Не указан'}</small>
 {(focus.ids||[]).map(id=><a className="small" href={'#edit/'+id} key={id}>Подписка №{id} · устройства и срок <ChevronRight size={16}/></a>)}
 {!focus.ids?.length&&<small>Связанных подписок нет</small>}</div><h2>Платежи клиента</h2></>}
 {!list.length&&<p className="card">{tab==='issues'&&!q?'Зависших оплат не найдено':'Нет записей'}</p>}
 {list.slice(0,max).map((x,i)=>{
 const client=x.client?index.get(x.client):x
 return <button key={i} className="card row pay" disabled={!!focus||!client} onClick={()=>{view(client);more(15);window.scrollTo(0,0)}}><div><b>{label(client)}</b>{x.client?<><small>{x.plan||kinds[x.kind]} · {kinds[x.kind]||x.kind}</small><small>{df(x.date)}</small></>:<><small>Telegram ID · {x.tg||'—'}</small><small className={sort==='last'&&x.online?'lastVPN':''}>{sort==='last'&&x.online?vpnTime(x.online):'Регистрация · '+df(x.created)}</small></>}</div>{x.client?<b className="mint">{x.currency==='RUB'?money(x.price):x.price+' '+x.currency}</b>:<ChevronRight size={18}/>}</button>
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
function priceFields(value){
 const m=/^([0-9]{1,7}(?:[.,][0-9]{1,2})?) ([₽€$]) \/ месяц$/.exec(value||'')
 return {price:m?.[1].replace(',','.')||'',symbol:m?.[2]||'₽'}
}
const dateLabel=d=>d?.slice(0,10).split('-').reverse().join('.')
const slotKey=id=>'slot-'+id
const serviceKey=id=>'service-'+id
function PaymentSwitch({disabled}){
 const [active,setActive]=useState(()=>window.Device.paymentsEnabled())
 const [note,setNote]=useState('')
 useEffect(()=>{
  const sync=(message='')=>{setActive(window.Device.paymentsEnabled());setNote(message)}
  const resume=()=>{if(!document.hidden)setActive(window.Device.paymentsEnabled())}
  window.paymentResult=sync
  document.addEventListener('visibilitychange',resume)
  return ()=>{delete window.paymentResult;document.removeEventListener('visibilitychange',resume)}
 },[])
 return <div className="card stack">
  <label className="row"><b>Напомнить за 3 дня</b><input type="checkbox" role="switch" checked={active}
    disabled={disabled&& !active} onChange={()=>window.Device.payments(!active)}/></label>
  <small>Ноды, инфраструктура и другие серверы. Телефон напомнит по сохранённым датам, даже если приложение закрыто.</small>
  {note&&<small role="status">{note}</small>}
 </div>
}
export function Expenses(){
 const [s,e,run]=useLoad('expenses'),[shop,err]=useLoad('shop')
 const [edit,select]=useState(location.hash.split('/')[1]||''),[form,fill]=useState({price:'',symbol:'₽',name:'',alias:'',due:'',url:''})
 const [msg,tell]=useState(''),[busy,wait]=useState(false),[clear,confirmClear]=useState(false),[refreshNeeded,markRefresh]=useState(false)
 const budget=s?.budget
 useEffect(()=>{
  if(!edit||!budget)return
  const row=budget.nodes.find(n=>n.id===edit)||budget.services.find(n=>serviceKey(n.id)===edit)||budget.slots.find(n=>slotKey(n.id)===edit)
  if(!row)return
  fill({...priceFields(row.price),name:row.name||'',alias:row.alias||'',due:row.due||'',url:row.url||''})
  requestAnimationFrame(()=>document.getElementById('p'+edit)?.scrollIntoView({block:'center'}))
 },[edit,!!budget])
 if(!s)return <Wait error={e} retry={run}/>
 if(!budget)return <div className="card">Обновление расчёта расходов пока недоступно на сервере. <button className="small" type="button" onClick={run}>Повторить</button></div>
 const {monthly,nextSeven,earliest,optionalUnpriced,fxDate,fxState,review}=budget
 const exclusions=review?.exclusions||[]
 const approximate=exclusions.length>0||monthly.unpriced>0||monthly.missingRate||optionalUnpriced>0
 function open(key){
  tell('');confirmClear(false);select(edit===key?'':key)
 }
 const set=(key,value)=>fill(v=>({...v,[key]:value}))
 async function retry(){if(await run())markRefresh(false)}
 async function save(op,body){
  if(busy||refreshNeeded)return
  wait(true);tell('')
  try{
   await api(op,'PUT',body)
   if(op==='expenseRow'&&body.kind==='node')window.dispatchEvent(new Event('upravlenie:nodes-changed'))
   markRefresh(!(await run()));select('');confirmClear(false)
  }
  catch(ex){tell(ex.message)}finally{wait(false)}
 }
 const price=()=>form.price===''?'':form.price+' '+form.symbol+' / месяц'
 const priceInput=<><label className="field">Стоимость в месяц<input type="number" step=".01" min="0" max="9999999" value={form.price} onChange={ev=>set('price',ev.target.value)}/></label>
 <Chips value={form.symbol} list={Object.values(costSymbols).map(v=>[v,v])} set={v=>set('symbol',v)}/></>
 function expenseRow(n,kind){
  const key=kind==='node'?n.id:serviceKey(n.id)
  const status=n.payment==='paused'?'Оплата на паузе':n.payment==='stopped'?'Не продлевается':n.payment==='review'?'Проверить оплату':''
  function submit(ev){
   ev.preventDefault()
   const body={kind,id:n.id}, initial=priceFields(n.price)
   if(form.alias.trim()!==(n.alias||''))body.alias=form.alias.trim()
   if(form.price!==initial.price||form.symbol!==initial.symbol)body.price=price()
   if(Object.keys(body).length===2){select('');return}
   save('expenseRow',body)
  }
  return <div className="card stack" id={'p'+key} key={key}>
   <button className="row plain" type="button" disabled={busy||refreshNeeded} onClick={()=>open(key)} aria-expanded={edit===key}>
    {n.provider?<div><b>{n.alias||n.name}</b><small>{n.provider}</small></div>:<b>{n.alias||n.name}</b>}
    <span>{status||n.price||'Указать цену'}</span><PenLine size={15}/>
   </button>
   {edit===key&&<form className="stack" onSubmit={submit}>
    <label className="field">Название<input value={form.alias} placeholder={n.name} maxLength={80} onChange={ev=>set('alias',ev.target.value)}/></label>
    {kind==='service'&&<small>Для напоминания добавьте дату в конец названия, например «Панель 26.12.2026».</small>}
    {priceInput}<small>Пустое название вернёт исходное. {kind==='service'?'Пустая цена вернёт исходную.':'Пустая цена удалит значение.'}</small>
    <button className="action main" disabled={busy}>Сохранить</button>{msg&&<small role="alert">{msg}</small>}
   </form>}
  </div>
 }
 return <div className="stack">
 {(e||refreshNeeded)&&<small role="alert">{refreshNeeded?'Сохранено. Не удалось обновить экран.':e} <button type="button" className="small" onClick={retry}>Повторить</button></small>}
 <section className="card balance"><small>Расходы в месяц</small><strong>{exclusions.length&&!monthly.priced?'Нет подтверждённых сумм':costText(monthly)}</strong>
 <p>{monthly.unpriced?'Без цены · '+monthly.unpriced:monthly.missingRate?'В исходных валютах':exclusions.length||optionalUnpriced?'По известным ценам':'Все цены учтены'}</p>
 {!!exclusions.length&&<p role="status">Проверь оплату: {exclusions.join(', ')}</p>}
 <div className="figures"><div><small>На 7 дней</small><b>{exclusions.length&&!nextSeven.priced?'Нет подтверждённых сумм':costText(nextSeven)}</b>{!!nextSeven.unpriced&&<small>Не все цены указаны</small>}</div><div><small>Ближайшая оплата{exclusions.length?' из известных':''}</small><b>{earliest?.name||'—'}</b><small>{dateLabel(earliest?.due)}{earliest?.estimated?' · по названию ноды':''}</small></div></div></section>
 {shop?<div className="card stack"><div className="row"><b>{approximate||shop.unknown?'Оценка за месяц':'Прибыль за месяц'}</b><b className="mint">{!monthly.priced||monthly.rub===null?'—':money((Math.round(shop.totals[2]*100)-Math.round(shop.fees*100)-monthly.rub)/100)}</b></div>
 <small>Выручка в рублях минус месячные расходы и известные комиссии ({money(shop.fees)}). {exclusions.length?'Неподтверждённые расходы не учтены. ':''}{shop.unknown?'Без данных о комиссии у '+shop.unknown+' платежей.':''}</small></div>:<small>{err}</small>}
 <small>{fxState==='fresh'&&fxDate?'Курс ЦБ на '+dateLabel(fxDate):'Актуальный курс валют недоступен'}</small>
 <PaymentSwitch disabled={busy||refreshNeeded}/>
 {budget.nodes.map(n=>expenseRow(n,'node'))}
 <small>Инфраструктура</small>
 {budget.services.map(n=>expenseRow(n,'service'))}
 <small>Другие серверы</small>
 {budget.slots.map(n=><div className="card stack" id={'p'+slotKey(n.id)} key={n.id}>
 <button className="row plain" type="button" disabled={busy||refreshNeeded} onClick={()=>open(slotKey(n.id))}>
 <b>{n.name||'Сервер '+n.id}</b><span>{n.price||(!n.name?'Добавить':'Без цены')}</span><PenLine size={15}/></button>
 {n.name&&edit!==slotKey(n.id)&&n.due&&<small>Оплата · {dateLabel(n.due)}</small>}
 {n.name&&edit!==slotKey(n.id)&&n.url&&<a href={n.url} target="_self">Сайт хостинга</a>}
 {edit===slotKey(n.id)&&<form className="stack" onSubmit={ev=>{ev.preventDefault();save('expenseSlot',{id:n.id,name:form.name,price:price(),due:form.due,url:form.url.trim()})}}>
 <label className="field">Название<input value={form.name} maxLength={80} required onChange={ev=>set('name',ev.target.value)}/></label>
 {priceInput}
 <label className="field">Дата оплаты<input type="date" value={form.due} onChange={ev=>set('due',ev.target.value)}/></label>
 <label className="field">Сайт хостинга<input type="url" inputMode="url" placeholder="https://" value={form.url} maxLength={2048} onChange={ev=>set('url',ev.target.value)}/></label>
 <button className="action main" disabled={busy||!form.name.trim()}>Сохранить</button>
 {n.name&&(clear?<div className="stack"><small>Очистить это место?</small><div className="row"><button className="small" type="button" disabled={busy} onClick={()=>confirmClear(false)}>Отмена</button><button className="small" type="button" disabled={busy} onClick={()=>save('expenseSlot',{id:n.id,reset:true})}>Очистить</button></div></div>:<button className="small" type="button" disabled={busy} onClick={()=>confirmClear(true)}>Очистить место</button>)}
 {msg&&<small role="alert">{msg}</small>}</form>}</div>)}
 </div>
}

/* Internal staged screen. Call only from the already authenticated owner's app. */
const ownerVpsStageLabel={
 enroll:'Добавление в CONTROL', prepare:'Подготовка сервера', reboot:'Проверка после перезапуска', done:'Подготовка завершена',
}
const ownerVpsReason={
 ownership_unverified:'VPS не подтверждён вашим доверенным подключением.',
 invalid_policy:'Для этого VPS нет разрешённой настройки.',
 another_run:'Для этого VPS уже есть задача с другими параметрами.',
 identity_changed:'Подтверждён другой VPS. Ничего дальше не запускалось.',
 enrollment_refused:'Добавление в CONTROL не подтверждено.',
 previous_result_unknown:'Ответ этапа потерян. Повторно изменения не запускаются.',
 prepare_failed:'Подготовка не подтверждена.',
 manual_restart_required:'Нужна перезагрузка. Сервер ещё не отмечен готовым.',
 preserve_port_driver_missing:'Подготовка без смены порта пока не подтверждена.',
 ssh_proof_missing:'Не подтверждён вход SSH после подготовки.',
 authorization_changed:'Разрешение этого VPS изменилось. Ничего дальше не запускалось.',
 rollback_verified:'Смена порта отменена, старый SSH проверен.',
 recovery_required:'Не удалось подтвердить восстановление SSH.',
 existing_host:'Выбран уже существующий сервер. Рабочие VPS не меняются.',
 temporary_unavailable:'Этап временно недоступен. Повторных изменений не было.',
}
function OwnerVpsWorkflowCard({api}){
 const configuredPort=window.Device.preferredSshPort?.()
 const defaultPort=configuredPort ? String(configuredPort) : ''
 const [snapshot,setSnapshot]=useState(null), [ip,setIp]=useState(''),[newPort,setNewPort]=useState(defaultPort)
 const [sending,busy]=useState(false),[note,setNote]=useState('')
 const [keep22,setKeep22]=useState(false)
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
   const next=await api('vpsWorkflowStatus')
   if(generation!==request.generation)return
   if(next?.enabled!==true){
    setSnapshot(null)
    setStatus('disabled')
    return
   }
   if(!Array.isArray(next.items))throw new Error('invalid_owner_status')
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
  const n=keep22?'':newPort.trim()
  const port=n===''?null:Number(n)
  if((n!==''&&(!/^\d{4,5}$/.test(n)||port<1024||port>65535||window.Device.isReservedSshPort?.(port)===true))||!ip.trim()){
   setNote('Укажи IP и, если нужно, доступный порт SSH от 1024 до 65535.')
   return
  }
  busy(true);setNote('')
  try{
   const r=await api('vpsStartWorkflow','POST',{ip:ip.trim(),...(port===null?{}:{newPort:port})})
   setNote(ownerVpsReason[r.reason]||(r.state==='queued'?'Задача принята. Дальше всё выполняется автоматически.':'Смотри этап ниже.'))
   if(r.id){setIp('');setNewPort(defaultPort);setKeep22(false)}
   await refresh()
  }catch{
   setStatus('stale')
   setNote('Связь с CONTROL прервалась. Проверь статус перед повторной отправкой.')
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
   <small>Первый вход SSH: порт 22. Нужен уже доверенный ключ. Добавляет сервер в CONTROL и подготавливает его.</small>
   <label className="field">IP сервера<input value={ip} maxLength={46} placeholder="IP" required onChange={e=>setIp(e.target.value)}/></label>
   <label className="field">Новый порт SSH<input value={keep22?'':newPort} disabled={keep22} maxLength={5} inputMode="numeric" placeholder={defaultPort || "Порт"} onChange={e=>setNewPort(e.target.value)}/></label>
   <label className="row"><input type="checkbox" checked={keep22} onChange={e=>setKeep22(e.target.checked)}/> Оставить 22</label>
   {!keep22&&newPort.trim()===''&&<small>Порт не указан: SSH останется на 22.</small>}
   <button className="small" type="submit" disabled={sending}>Подключить и подготовить</button>
  </form>}
  {confirmed&&snapshot.items.map(x=>{
   const ready=x.state==='ready'&&x.stage==='done'
   const progress=x.state==='queued'||x.state==='active'
   const tint=ready?'#65d596':progress?'#d8b15c':'#ee7979'
   const label=ready?'Готов к установке ноды':progress?ownerVpsStageLabel[x.stage]:'Остановлено: '+ownerVpsStageLabel[x.stage]

   return <div key={x.id} className="stack" role="status" aria-live="polite">
    <div className="row"><small>{x.ip}</small><b style={{color:tint}}>{label}</b></div>
    <div aria-hidden="true" style={{height:3,borderRadius:3,background:tint}}/>
    {ownerVpsReason[x.reason]&&<small>{ownerVpsReason[x.reason]}</small>}
   </div>
  })}
  {note&&<small role="status">{note}</small>}
 </details>
}

function VpsStageCard(){return <OwnerVpsWorkflowCard api={api}/>}
