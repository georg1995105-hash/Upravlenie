export const TIMINGS = {'24h': [86400,1200], '7d': [604800,7200]}
export const METRICS = {
 cpu:{unit:'percent',cadence:1200,label:'CPU',axis:'%',scale:1},
 users:{unit:'count',cadence:600,label:'Пользователи',axis:'',scale:1},
 down:{unit:'bps',cadence:600,label:'↓ Трафик',axis:'Мбит/с',scale:1e6},
 up:{unit:'bps',cadence:600,label:'↑ Трафик',axis:'Мбит/с',scale:1e6}
}
const number = (id,v) => typeof v==='number' && Number.isFinite(v) && v>=0 &&
 (id!=='cpu'||v<=100) && (id!=='users'||Number.isInteger(v))
const sample = (id,x,start,end) => !!x && Number.isInteger(x.at) && start<x.at && x.at<=end && number(id,x.value)
const nonnegativeInt = x => Number.isInteger(x) && x>=0
const qualities = ['missing','offline','invalid','partial','complete']
const validateMetric = (metric,start,end,width) => {
 const info=METRICS[metric?.id]
 if(!info || metric.unit!==info.unit || metric.cadence!==info.cadence ||
    !Array.isArray(metric.buckets)||metric.buckets.length!==(end-start)/width) return false
 let latest=null
 for(let index=0;index<metric.buckets.length;index++){
  const b=metric.buckets[index],s=start+width*index,e=s+width
  if(!b||b.start!==s||b.end!==e||b.expected!==width/info.cadence||
      !['observed','count','offline'].every(k=>nonnegativeInt(b[k]))||
      b.count+b.offline>b.observed||!qualities.includes(b.quality)) return false
  let quality='missing'
  if(b.observed) quality=b.count===0?(b.offline===b.observed?'offline':'invalid'):
   (b.count<b.expected||b.count!==b.observed?'partial':'complete')
  if(b.quality!==quality) return false
  if(b.count===0){if(b.min!==null||b.max!==null||b.latest!==null) return false}
  else{
   if(![b.min,b.max,b.latest].every(x=>sample(metric.id,x,s,e))||
      b.min.value>b.max.value||b.latest.value<b.min.value||b.latest.value>b.max.value||
      b.latest.at<Math.max(b.min.at,b.max.at)) return false
   latest=Math.max(latest??0,b.latest.at)
  }
 }
 return metric.latestAt===latest
}
export function normalizeHistory(raw,uuid,period){
 if(!raw||raw.version!==1||raw.uuid!==uuid||raw.period!==period||!TIMINGS[period])return null
 if(raw.status==='unavailable')return {status:'unavailable'}
 if(!['ready','stale'].includes(raw.status))return null
 const [span,width]=TIMINGS[period]
 if(!Number.isInteger(raw.start)||!Number.isInteger(raw.end)||raw.end-raw.start!==span||
    raw.generatedAt!==raw.end||raw.bucketSeconds!==width||
    !Array.isArray(raw.metrics)||raw.metrics.length!==Object.keys(METRICS).length)return null
 const ids=new Set(raw.metrics.map(x=>x?.id))
 if(Object.keys(METRICS).some(k=>!ids.has(k))||!raw.metrics.every(m=>validateMetric(m,raw.start,raw.end,width)))return null
 return raw
}
export function sourceFreshness(metric,projectedAt){
 if(metric.latestAt===null)return 'missing'
 if(!Number.isInteger(projectedAt)||!Number.isInteger(metric.latestAt)||metric.latestAt>projectedAt||
    !Number.isInteger(metric.cadence)||metric.cadence<=0)return 'unknown'
 return projectedAt-metric.latestAt>2*metric.cadence?'stale':'fresh'
}
export function selectedBucket(metric,ratio){
 const n=metric.buckets.length
 return Math.min(n-1,Math.max(0,Math.floor(Math.min(1,Math.max(0,ratio))*n)))
}
export function mostRecentBucket(metric){
 for(let i=metric.buckets.length-1;i>=0;i--)if(metric.buckets[i].count>0)return i
 return metric.buckets.length-1
}
export function chartCeiling(metric){
 if(metric.id==='cpu')return 100
 const peak=Math.max(0,...metric.buckets.map(b=>b.max?.value??0))
 const padded=peak*1.08
 return peak>0?(Number.isFinite(padded)?padded:peak):1
}
export function qualityLabel(quality){
 return ({missing:'Нет замеров',offline:'Нода была недоступна',invalid:'Замер отклонён',partial:'Неполные данные',complete:'Замеры подтверждены'})[quality]??'Нет данных'
}
export function exactValue(metric,value){
 // Retain original numeric value, not a rescaled or interpolated quantity.
 const text=String(value).replace('.',',')
 return text+(metric.id==='cpu'?' %':metric.id==='users'?'':' бит/с')
}

/** Human-readable inspector presentation only. Keep the original samples for
 * validation, chart geometry, extrema, timestamps and precise export/debug. */
const historyDecimal = new Intl.NumberFormat('ru-RU',{maximumFractionDigits:2})
const historyInteger = new Intl.NumberFormat('ru-RU',{maximumFractionDigits:0})
const historyScientific = new Intl.NumberFormat('ru-RU',{notation:'scientific',maximumFractionDigits:2})
const readableNumber = value => value>0&&value<.01?'< 0,01':
 (value>=1e6?historyScientific:historyDecimal).format(value)
export function displayHistoryValue(metric,value){
 const id=metric?.id
 if(!Object.prototype.hasOwnProperty.call(METRICS,id)||!number(id,value))return '—'
 if(id==='users')return historyInteger.format(value)
 if(id==='cpu'){
  if(value>99.99&&value<100)return '> 99,99 %'
  return readableNumber(value)+' %'
 }
 const [factor,unit]=value>=1e12?[1e12,'Тбит/с']:value>=1e9?[1e9,'Гбит/с']:
  value>=1e6?[1e6,'Мбит/с']:value>=1e3?[1e3,'кбит/с']:[1,'бит/с']
 return readableNumber(value/factor)+' '+unit
}
