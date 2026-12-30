import React from 'react'
import {api} from './request'
import {METRICS,normalizeHistory,selectedBucket,mostRecentBucket,chartCeiling,qualityLabel,displayHistoryValue,sourceFreshness} from './nodeHistoryView.mjs'

const date = at => new Date(at*1000).toLocaleString('ru-RU',{day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit'})
const tick = at => new Date(at*1000).toLocaleDateString('ru-RU',{day:'2-digit',month:'2-digit'})
const time = at => new Date(at*1000).toLocaleTimeString('ru-RU',{hour:'2-digit',minute:'2-digit'})
function Chart({metric,period,active,change}){
 const ref=React.useRef(null),pointer=React.useRef(null)
 const width=304,height=112,left=30,right=6,top=10,bottom=18
 const plotW=width-left-right,plotH=height-top-bottom
 const ceiling=chartCeiling(metric)
 const info=METRICS[metric.id],n=metric.buckets.length
 const y=value=>top+plotH*(1-value/ceiling)
 const x=i=>left+plotW*(i+.5)/n
 const axis=value=>new Intl.NumberFormat('ru-RU',{maximumFractionDigits:1,notation:'compact'}).format(value/info.scale)
 const choose=event=>{
  const box=ref.current?.getBoundingClientRect()
  if(!box||!box.width)return
  let chartX=(event.clientX-box.left)*width/box.width
  try{const point=ref.current.createSVGPoint();point.x=event.clientX;point.y=event.clientY;chartX=point.matrixTransform(ref.current.getScreenCTM().inverse()).x}catch{}
  change(selectedBucket(metric,(chartX-left)/plotW))
 }
 const kb=event=>{
  if(event.key==='ArrowLeft'||event.key==='ArrowRight'||event.key==='Home'||event.key==='End'){
   event.preventDefault()
   change(event.key==='Home'?0:event.key==='End'?n-1:Math.max(0,Math.min(n-1,active+(event.key==='ArrowLeft'?-1:1))))
  }
 }
 const b=metric.buckets[active]
 return <svg ref={ref} viewBox={'0 0 '+width+' '+height} className="nodeHistChart"
  aria-label="График. Нажмите или проведите по графику, чтобы посмотреть замеры. Стрелки переключают интервал."
  role="group" tabIndex={0} onKeyDown={kb} data-skip-drag
  onPointerDown={e=>{pointer.current=e.pointerId;e.currentTarget.setPointerCapture?.(e.pointerId);choose(e)}}
  onPointerMove={e=>{if(pointer.current===e.pointerId)choose(e)}}
  onPointerUp={e=>{if(pointer.current===e.pointerId)choose(e);pointer.current=null}}
  onPointerCancel={()=>{pointer.current=null}}>
  {[0,.5,1].map(f=><g key={f}><line x1={left} x2={width-right} y1={y(ceiling*f)} y2={y(ceiling*f)} className="nodeHistGrid"/><text x={left-4} y={y(ceiling*f)+3} textAnchor="end" className="nodeHistTick">{axis(ceiling*f)}</text></g>)}
  <rect x={left+plotW*active/n} y={top} width={Math.max(1,plotW/n)} height={plotH} className="nodeHistSelect"/>
  {metric.buckets.map((bucket,i)=>{
    if(!bucket.count)return <line key={i} x1={x(i)} x2={x(i)} y1={top+plotH-4} y2={top+plotH} className={'nodeHistGap '+bucket.quality}/>
    const c=bucket.quality==='partial'?'partial':'complete'
    return <g key={i} className={'nodeHistSample '+c} strokeWidth={Math.max(1,Math.min(3,plotW/n*.68))}>
     <line x1={x(i)} x2={x(i)} y1={y(bucket.min.value)} y2={y(bucket.max.value)} strokeLinecap="round"/>
     <circle cx={x(i)} cy={y(bucket.latest.value)} r={Math.max(1,Math.min(2.2,plotW/n*.38))}/>
    </g>
  })}
  <text x={left} y={height-3} className="nodeHistTick">{period==='24h'?time(metric.buckets[0].start):tick(metric.buckets[0].start)}</text>
  <text x={width-right} y={height-3} className="nodeHistTick" textAnchor="end">{period==='24h'?time(metric.buckets[n-1].end):tick(metric.buckets[n-1].end)}</text>
  {metric.buckets[active]?.count>0&&<circle cx={x(active)} cy={y(b.latest.value)} r={3.5} className="nodeHistFocusedPoint"/>}
 </svg>
}
export function NodeHistory({uuid}){
 const [period,setPeriod]=React.useState('24h'),[metricId,setMetric]=React.useState('cpu')
 const [state,setState]=React.useState({key:'',phase:'loading'}),[attempt,retry]=React.useState(0)
 const [cursor,setCursor]=React.useState(null)
 const key=uuid+'|'+period
 React.useEffect(()=>{
  let alive=true
  setState({key,phase:'loading'});setCursor(null)
  api('nodeHistory&uuid='+encodeURIComponent(uuid)+'&period='+period,'GET',null,22000).then(raw=>{
   if(!alive)return
   const data=normalizeHistory(raw,uuid,period)
   setState(data?{key,phase:data.status,data}:{key,phase:'error'})
  }).catch(()=>{if(alive)setState({key,phase:'error'})})
  return ()=>{alive=false}
 },[uuid,period,attempt])
 const phase=state.key===key?state.phase:'loading'
 const metric=['ready','stale'].includes(phase)?state.data.metrics.find(m=>m.id===metricId):null
 const active=metric?(cursor?.key===key&&cursor?.id===metricId?Math.min(metric.buckets.length-1,cursor.index):mostRecentBucket(metric)):0
 const b=metric?.buckets[active]
 const freshness=metric?sourceFreshness(metric,state.data.generatedAt):null
 const coverage=metric?metric.buckets.reduce((sum,b)=>sum+Math.min(b.expected,b.count),0):0
 const expected=metric?metric.buckets.reduce((sum,b)=>sum+b.expected,0):0
 return <section className="nodeHistory" aria-label="История ноды">
  <header className="nodeHistHeadline"><strong>История</strong><div className="nodeHistPeriods" role="group" aria-label="Период">
   {Object.entries({'24h':'24 ч','7d':'7 дней'}).map(([id,title])=><button type="button" key={id} aria-pressed={period===id} onClick={()=>setPeriod(id)}>{title}</button>)}
  </div></header>
  {phase==='loading'&&<small role="status">Загружаем историю…</small>}
  {(phase==='unavailable'||phase==='error')&&<div className="nodeHistEmpty"><small role="status">{phase==='error'?'Не удалось получить историю':'История пока недоступна'}</small><button type="button" onClick={()=>retry(n=>n+1)}>Повторить</button></div>}
  {metric&&<>
   <div className="nodeHistMetrics" role="group" aria-label="Показатель">
    {Object.entries(METRICS).map(([id,info])=><button type="button" key={id} aria-pressed={id===metricId} onClick={()=>{setMetric(id);setCursor(null)}}>{info.label}</button>)}
   </div>
   {phase==='stale'&&<small className="nodeHistStale" role="status">История устарела · {date(state.data.generatedAt)}<button type="button" onClick={()=>retry(n=>n+1)}>Обновить</button></small>}
   {freshness==='missing'&&<small role="status">Нет подтверждённых замеров за период</small>}
   {freshness==='unknown'&&<small role="status">Свежесть источника неизвестна</small>}
   {freshness==='stale'&&<small className="nodeHistStale" role="status">Последний подтверждённый замер: {date(metric.latestAt)} · новых подтверждённых данных нет</small>}
   <div className="nodeHistCaption"><small>{metricId==='users'?'Активные за 10 мин':metricId==='cpu'?'CPU за интервал, %':'Средняя скорость, Мбит/с'}</small><small>Покрытие {coverage}/{expected}</small></div>
   <Chart metric={metric} period={period} active={active} change={index=>setCursor({key,id:metricId,index})}/>
   <div className="nodeHistInspect" aria-live="polite">
    <small>{date(b.start)} — {date(b.end)} · {qualityLabel(b.quality)} ({b.count}/{b.expected})</small>
    {b.count>0?<><div className="nodeHistValues"><strong>{displayHistoryValue(metric,b.latest.value)}</strong><small>Замер {date(b.latest.at)}</small></div>
     {b.count>1&&<div className="nodeHistRange"><small>Мин. {displayHistoryValue(metric,b.min.value)} · {date(b.min.at)}</small><small>Макс. {displayHistoryValue(metric,b.max.value)} · {date(b.max.at)}</small></div>}</>:<small>{b.quality==='offline'?'Измерение не подтверждено':'Нет подтверждённого значения'}</small>}
   </div>
  </>}
 </section>
}
