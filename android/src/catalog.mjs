// The catalog is a closed read-only view. Unknown data can never grant restore access.
export const sources = {
 control:'CONTROL · суточная копия',db:'Магазин и панель · базы',standby:'Магазин и панель · комплекты',
 nodes:'Настройки нод',restored:'Проба восстановления баз','panel-restored':'Проба запуска панели',heartbeat:'Внешнее наблюдение'
}
export const sites={nl:'NL-CDN',pl:'PL'}
export const roles={control:'CONTROL',monitor:'MONITOR',panel:'Панель',shop:'Магазин',vpn:'VPN',shadow:'Shadow',owner:'Доступ владельца'}
export const gaps={
 missing:'Нет подтверждения',invalid:'Неверные данные',denied:'Нет доступа к источнику',
 stale:'Устаревший результат',pending:'Операция не завершена',readback:'Обратное чтение не доказано',
 coverage:'Неполный состав',failed:'Проверка с ошибкой',cleanup:'Очистка не подтверждена',
 catalog:'Расхождение каталога',offsite:'Копия на другой площадке не подтверждена',decrypt:'Расшифровка не подтверждена',
 shared_trust:'Общий административный доступ',access:'Доступ к зависимостям не проверен',
 trial:'Нужна репетиция восстановления',generation:'Не совпало поколение',observation:'Наблюдение не подтверждает восстановление',
 scope:'Не подтверждён состав данных',consistency:'Не доказана согласованность',payments:'Не сверены выдачи и оплаты',
 rights:'Права требуют сверки',inventory:'Неполный инвентарь',owner_access:'Нет проверки аварийного входа',
 revocation:'Отзыв прежнего доступа не проверен',source_time:'Неизвестно время исходных данных',
 independent:'Нет независимого пути',full_trial:'Нет полного испытания',unavailable:'Источник недоступен',
 stale_catalog:'Устаревший каталог'
}
export const stages={verified:'Сверено',delivered:'Доставлено',recorded:'Зарегистрировано',partial:'Частично',probe:'Проба',unknown:'Не проверено'}
export const siteStates={verified:'Сверено',degraded:'Частично',unconfirmed:'Нет подтверждения',stale:'Устарело',unknown:'Не проверено'}
const own=(o,k)=>typeof k==='string' && Object.hasOwn(o,k)
const exact=(o,keys)=>o && typeof o==='object' && !Array.isArray(o) && Object.keys(o).length===keys.length && keys.every(k=>own(o,k))
const epoch=x=>Number.isSafeInteger(x)&&x>0&&x<253402300800
const count=(n,max)=>n===null||Number.isSafeInteger(n)&&n>=1&&n<=max
const codes=a=>Array.isArray(a)&&a.length<=Object.keys(gaps).length&&a.every(k=>own(gaps,k))&&new Set(a).size===a.length
function insist(ok){ if(!ok) throw Error('Каталог не подтверждён') }
function rows(a,names,keys,check){
 insist(Array.isArray(a)&&a.length===Object.keys(names).length)
 const seen=new Set()
 for(const row of a){
  insist(exact(row,keys)&&own(names,row.key)&&!seen.has(row.key)&&check(row))
  seen.add(row.key)
 }
}
export function catalog(raw,now){
 insist(exact(raw,['schema','at','independent','restoreAllowed','sources','offsite','roles'])&&
   raw.schema===1&&raw.independent===false&&raw.restoreAllowed===false&&epoch(raw.at)&&epoch(now)&&
   raw.at<=now+30&&now-raw.at<120)
 const valid=t=>t===null||epoch(t)&&t<=raw.at
 const timing=r=>valid(r.at)&&Number.isSafeInteger(r.maxAge)&&r.maxAge>0&&r.maxAge<=31*86400
 rows(raw.sources,sources,['key','stage','at','maxAge','freshness','count','history','gaps'],r=>
  own(stages,r.stage)&&['fresh','stale','unknown'].includes(r.freshness)&&timing(r)&&count(r.count,16)&&
  codes(r.gaps)&&Array.isArray(r.history)&&r.history.length<=16&&r.history.every((x,i,a)=>
    exact(x,['at','current'])&&epoch(x.at)&&valid(x.at)&&typeof x.current==='boolean'&&(!i||a[i-1].at>x.at))
    &&r.history.filter(x=>x.current).length<=1)
 rows(raw.offsite,sites,['key','state','at','maxAge','count'],r=>own(siteStates,r.state)&&timing(r)&&count(r.count,7))
 rows(raw.roles,roles,['key','state','gaps'],r=>['blocked','unknown'].includes(r.state)&&codes(r.gaps))
 return raw
}
export function grade(row,now,live,primary=null){
 if(!live||!epoch(row.at)||row.at>now)return 'Нет текущего подтверждения'
 if(now-row.at>=row.maxAge||row.freshness==='stale'||row.state==='stale')return 'Устарело'
 if(row.stage!==undefined){
  if(row.freshness!=='fresh')return 'Давность не подтверждена'
  return row.gaps.length&&row.stage==='verified'?'Проверено частично':stages[row.stage]
 }
 if(row.state==='verified'||row.state==='degraded'){
  if(primary?.key!=='control'||primary.stage!=='verified'||!epoch(primary.at)||primary.at>row.at)
   return 'Нет текущего подтверждения'
  if(primary.freshness==='stale'||now-primary.at>=primary.maxAge)return 'Устарело'
  if(primary.freshness!=='fresh')return 'Давность не подтверждена'
 }
 return row.state==='verified'&&!row.count?'Количество не подтверждено':siteStates[row.state]
}
