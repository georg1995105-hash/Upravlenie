import React,{useEffect,useLayoutEffect,useRef,useState} from 'react'
import {CalendarDays,ChevronDown,ChevronLeft,ChevronRight,X} from 'lucide-react'
import {civilDay,utcDate,monthDay,addMonths,endMonth,clamp,normalizeRange,monthGrid,moveCalendarDay,dayCaption,dayAria,monthCaption,rangeCaption,projectPeriod} from './shopPeriods.mjs'

const week=['Пн','Вт','Ср','Чт','Пт','Сб','Вс']
const months=['Январь','Февраль','Март','Апрель','Май','Июнь','Июль','Август','Сентябрь','Октябрь','Ноябрь','Декабрь']
const amount=v=>(v.cents/100).toLocaleString('ru-RU',{maximumFractionDigits:2})+(v.currency==='RUB'?' ₽':' '+v.currency)
export function ShopPeriodPicker({value,commit,bounds,parsed,days,sourceAt}){
 const {min,max,hasHistory}=bounds
 const modal=useRef(null),trigger=useRef(null),grid=useRef(null)
 const [draft,setDraft]=useState(value),[preview,setPreview]=useState(null)
 const [month,setMonth]=useState(monthDay(value.to)),[focus,setFocus]=useState(value.to),[jump,setJump]=useState(false)
 const anchor=useRef(null),gesture=useRef(null),holdTimer=useRef(0),edgeTimer=useRef(0),edgeDir=useRef(0),ignoreClick=useRef(0)
 const view=useRef(month),focusPending=useRef(false),boundsRef=useRef(bounds)
 boundsRef.current=bounds
 const selected=preview||draft
 const report=projectPeriod(parsed,normalizeRange(selected.from,selected.to,min,max))
 const year=utcDate(month).getUTCFullYear(),m=utcDate(month).getUTCMonth()
 const firstMonth=monthDay(min),lastMonth=monthDay(max)
 const historyThrough=civilDay(sourceAt*1000)

 function changeMonth(target,focusDay=null,keyboard=false){
   const b=boundsRef.current,next=clamp(monthDay(target),monthDay(b.min),monthDay(b.max))
   view.current=next;setMonth(next)
   setFocus(clamp(focusDay??next,Math.max(next,b.min),Math.min(endMonth(next),b.max)))
   focusPending.current=keyboard
 }
 function clearTimers(){
   window.clearTimeout(holdTimer.current);window.clearTimeout(edgeTimer.current)
   holdTimer.current=edgeTimer.current=0;edgeDir.current=0
 }
 function release(){
   const g=gesture.current;gesture.current=null;clearTimers()
   if(g&&grid.current?.hasPointerCapture(g.id)){try{grid.current.releasePointerCapture(g.id)}catch{}}
   return g
 }
 function close(){
   release();setPreview(null);anchor.current=null;setJump(false)
   if(modal.current?.open)modal.current.close()
 }
 useEffect(()=>()=>{clearTimers();gesture.current=null},[])
 useLayoutEffect(()=>{
   if(focusPending.current&&modal.current?.open){
    focusPending.current=false
    grid.current?.querySelector('[data-cal-day="'+focus+'"]')?.focus({preventScroll:true})
   }
 },[focus,month,preview,draft])
 useEffect(()=>{
   if(!modal.current?.open)return
   // A refresh may extend history while the dialog is open, but never changes a user's anchor.
   if(view.current<monthDay(min)||view.current>monthDay(max))changeMonth(view.current)
 },[min,max])
 function open(){
   release();setPreview(null);anchor.current=null;setJump(false)
   const range=normalizeRange(value.from,value.to,min,max)
   setDraft(range);changeMonth(range.to,range.to,true)
   modal.current?.showModal()
   // showModal may focus Close by default when the selected month is unchanged.
   window.requestAnimationFrame(()=>grid.current?.querySelector('[data-cal-day="'+range.to+'"]')?.focus({preventScroll:true}))
 }
 function selectDay(d){
   if(d<min||d>max)return
   if(anchor.current===null){setDraft({from:d,to:d});anchor.current=d}
   else{setDraft(normalizeRange(anchor.current,d,min,max));anchor.current=null}
   setFocus(d)
 }
 function quick(a,b){
   release();setPreview(null);anchor.current=null
   const r=normalizeRange(a,b,min,max);setDraft(r);changeMonth(r.to,r.to)
 }
 function targetAt(x,y){
   const el=document.elementFromPoint(x,y)
   if(!el||!modal.current?.contains(el))return {}
   const day=el.closest('[data-cal-day]'),nav=el.closest('[data-cal-nav]')
   return {d:day&&!day.disabled?Number(day.dataset.calDay):null,dir:nav&&!nav.disabled?Number(nav.dataset.calNav):0}
 }
 function advanceEdge(dir){
   if(dir===edgeDir.current)return
   window.clearTimeout(edgeTimer.current);edgeDir.current=dir
   function step(){
    const g=gesture.current
    if(!g?.active||!edgeDir.current||edgeDir.current!==dir)return
    const b=boundsRef.current,current=view.current,next=addMonths(current,dir)
    if(next<monthDay(b.min)||next>monthDay(b.max)){edgeDir.current=0;return}
    changeMonth(next)
    edgeTimer.current=window.setTimeout(step,650)
   }
   if(dir)edgeTimer.current=window.setTimeout(step,560)
 }
 function startDrag(g){
   if(gesture.current!==g||g.cancelled)return
   g.active=true;g.last=g.start
   setPreview({from:g.start,to:g.start})
   const hit=targetAt(g.x,g.y)
   if(Number.isInteger(hit.d)){g.last=hit.d;setPreview(normalizeRange(g.start,g.last,min,max))}
   advanceEdge(hit.dir||0)
 }
 function pointerStart(e){
   const el=e.target.closest('[data-cal-day]')
   if(gesture.current&&gesture.current.id!==e.pointerId){release();setPreview(null);ignoreClick.current=performance.now()+400;return}
   if(gesture.current||!e.isPrimary||e.button!==0||!el||el.disabled)return
   const d=Number(el.dataset.calDay)
   if(!Number.isInteger(d))return
   // Keep capture on the stable grid, even when changing the displayed month while held.
   try{grid.current.setPointerCapture(e.pointerId)}catch{return}
   const g={id:e.pointerId,start:d,last:d,x:e.clientX,y:e.clientY,sx:e.clientX,sy:e.clientY,active:false,cancelled:false,type:e.pointerType}
   gesture.current=g
   holdTimer.current=window.setTimeout(()=>startDrag(g),310)
 }
 function pointerMove(e){
   const g=gesture.current;if(!g||g.id!==e.pointerId)return
   g.x=e.clientX;g.y=e.clientY
   if(!g.active){
    if(Math.hypot(g.x-g.sx,g.y-g.sy)>8){
     // Desktop may drag immediately; touch is intentionally a long press.
     if(g.type==='mouse')startDrag(g)
     else{g.cancelled=true;window.clearTimeout(holdTimer.current)}
    }
    return
   }
   if(e.cancelable)e.preventDefault()
   const hit=targetAt(g.x,g.y)
   if(Number.isInteger(hit.d)&&hit.d>=min&&hit.d<=max&&hit.d!==g.last){g.last=hit.d;setPreview(normalizeRange(g.start,g.last,min,max))}
   advanceEdge(hit.dir||0)
 }
 function pointerEnd(e,cancel=false){
   const g=gesture.current;if(!g||g.id!==e.pointerId)return
   const hit=targetAt(e.clientX,e.clientY)
   release();setPreview(null);ignoreClick.current=performance.now()+400
   if(cancel||g.cancelled)return
   if(g.active){
    const end=Number.isInteger(hit.d)?hit.d:g.last
    setDraft(normalizeRange(g.start,end,min,max));anchor.current=null;setFocus(clamp(end,min,max))
   }else if(hit.d===g.start)selectDay(g.start)
 }
 function keyboard(e,d){
   const target=moveCalendarDay(d,e.key,e.shiftKey)
   if(target===null)return
   e.preventDefault();const next=clamp(target,min,max)
   if(e.shiftKey&&e.key.startsWith('Arrow')){
     const from=anchor.current??draft.from;anchor.current=from;setDraft(normalizeRange(from,next,min,max))
   }
   changeMonth(next,next,true)
 }
 function apply(){
   if(gesture.current?.active)return
   commit(normalizeRange(draft.from,draft.to,min,max));close()
 }
 const yMin=utcDate(min).getUTCFullYear(),yMax=utcDate(max).getUTCFullYear()
 const yearOptions=Array.from({length:yMax-yMin+1},(_,i)=>yMin+i)
 return <>
   <button ref={trigger} type="button" className="shopPeriodTrigger" aria-label="Выбрать период оплат" aria-haspopup="dialog" onClick={open}>
     <CalendarDays size={20} aria-hidden="true"/><span><b>{rangeCaption(value)}</b><small>Период · МСК</small></span><ChevronDown size={18} aria-hidden="true"/>
   </button>
   <dialog ref={modal} className="shopCalendarDialog" aria-label="Период оплат" onCancel={()=>{release();setPreview(null);anchor.current=null}} onClose={()=>{release();setPreview(null);anchor.current=null;setJump(false);trigger.current?.focus({preventScroll:true})}} onClick={e=>{if(e.target===modal.current)close()}}>
    <div className="shopCalendarBody">
     <header className="shopCalTitle"><h2>Период оплат</h2><button className="shopCalIcon" type="button" aria-label="Закрыть календарь" onClick={close}><X size={20}/></button></header>
     <div className="shopCalQuick">
      <button type="button" onClick={()=>quick(max,max)}>Сегодня</button>
      {max>min&&<button type="button" onClick={()=>quick(max-1,max-1)}>Вчера</button>}
      <button type="button" onClick={()=>quick(min,max)}>Весь период</button>
     </div>
     <div className="shopCalMonth">
      <button type="button" className="shopCalIcon" data-cal-nav="-1" aria-label="Предыдущий месяц" disabled={month<=firstMonth} onClick={()=>changeMonth(addMonths(month,-1))}><ChevronLeft size={22}/></button>
      <button type="button" className="shopCalMonthLabel" aria-expanded={jump} aria-label="Выбрать месяц и год" onClick={()=>setJump(x=>!x)}>{monthCaption(month)}<ChevronDown size={16}/></button>
      <button type="button" className="shopCalIcon" data-cal-nav="1" aria-label="Следующий месяц" disabled={month>=lastMonth} onClick={()=>changeMonth(addMonths(month,1))}><ChevronRight size={22}/></button>
     </div>
     {jump&&<div className="shopCalJump"><select aria-label="Месяц" value={m} onChange={e=>changeMonth(Date.UTC(year,Number(e.target.value),1)/86400000)}>{months.map((v,i)=>{const d=Date.UTC(year,i,1)/86400000;return <option value={i} key={i} disabled={d<firstMonth||d>lastMonth}>{v}</option>})}</select><select aria-label="Год" value={year} onChange={e=>changeMonth(Date.UTC(Number(e.target.value),m,1)/86400000)}>{yearOptions.map(y=><option key={y} value={y}>{y}</option>)}</select></div>}
     <div className="shopCalWeek" aria-hidden="true">{week.map(w=><span key={w}>{w}</span>)}</div>
     <div ref={grid} className="shopCalGrid" aria-label="Дни месяца" onPointerDown={pointerStart} onPointerMove={pointerMove} onPointerUp={e=>pointerEnd(e,false)} onPointerCancel={e=>pointerEnd(e,true)} onLostPointerCapture={e=>{if(gesture.current?.id===e.pointerId)pointerEnd(e,true)}} onContextMenu={e=>e.preventDefault()}>
      {monthGrid(month).map(d=>{
        const current=monthDay(d)===month,enabled=current&&d>=min&&d<=max
        if(!current)return <span className="shopCalEmpty" key={d} aria-hidden="true"/>
        const inside=d>=selected.from&&d<=selected.to,edge=d===selected.from||d===selected.to,n=days.get(d)||0
        return <button type="button" key={d} data-cal-day={d} disabled={!enabled} tabIndex={enabled&&d===focus?0:-1}
          className={'shopCalDay'+(inside?' inRange':'')+(edge?' rangeEdge':'')+(d===max?' today':'')}
          aria-pressed={inside} aria-current={d===max?'date':undefined} aria-label={dayAria(d)+(n?', оплат: '+n:'')}
          onClick={e=>{if(e.detail===0||performance.now()>=ignoreClick.current)selectDay(d)}} onKeyDown={e=>keyboard(e,d)}>
          <span>{utcDate(d).getUTCDate()}</span>{n>0&&<i className="shopCalDot" aria-hidden="true"/>}
        </button>
      })}
     </div>
     <small className="shopCalHint">{hasHistory?'Данные с '+dayCaption(min)+' · МСК':'Подтверждённых оплат пока нет'}<br/>Выберите один день или два края диапазона. Можно удержать и провести.</small>
     {anchor.current!==null&&!preview&&<small className="shopCalHint" role="status">Начало выбрано. Для диапазона выберите другой день.</small>}
     <div className="shopCalSummary" aria-live="polite">
      <b>{rangeCaption(report.range)}</b>
      <small>{report.count} оплат · {report.renew} продлений</small>
      <strong>{amount(report.rub)}{report.currencies.map(v=>' + '+amount(v)).join('')}</strong>
      {report.range.to>historyThrough&&<small role="status">Последний снимок ещё не охватывает весь выбранный период.</small>}
     </div>
     <button type="button" className="shopCalApply action main" disabled={!!preview} onClick={apply}>Показать оплаты</button>
    </div>
   </dialog>
 </>
}
