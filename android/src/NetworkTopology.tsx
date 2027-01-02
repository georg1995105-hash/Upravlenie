import React, {useCallback,useEffect,useMemo,useRef,useState} from 'react'
import {parseNetworkTopology,evidenceAge,advanceTopologyDisplayClock,displayClockSeconds} from './networkTopology.mjs'
import './network-topology.css'

export type NetworkTopologyProps = {
  value?: unknown
  busy?: boolean
  disabled?: boolean
  /** Set only while owner deliberately opens this diagnostics section. */
  active?: boolean
  onRefresh?: ()=>void
}

type DnsRoleView = {
  id:string;purpose:string;provider:string;resolver:string;visibleTarget:string
  visibleCount:number|null;proxied:boolean|null;evidenceConflict:boolean;sites:{PANEL:string;BEGET:string}
}
type ManagementRouteView = {
  id:string;alias:string;declaredSshRoute:string;monitorObservation:string;observedAt:number|null
}
const providerText:Record<string,string> = {
  match:'Совпадает',diff:'Расхождение',missing:'Нет записи',conflict:'Несколько записей',
  unknown:'Нет подтверждения',partial:'Частично',stale:'Устарело',masked:'Значение скрыто'
}
const resolverText:Record<string,string> = {
  match:'Совпадают',diff:'Расхождение',unknown:'Нет подтверждения',stale:'Устарели',
  not_comparable:'Не сравнивается'
}
const siteText:Record<string,string> = {match:'Совпадает',diff:'Расхождение',unknown:'Нет данных'}
const sourceText:Record<string,string> = {
  available:'Список записей получен целиком',
  partial:'Состав зоны проверен частично',
  stale:'Сведения устарели',
  unknown:'Нет сведений'
}
const monitorText:Record<string,string> = {ok:'Монитор: OK',failed:'Монитор: сбой',stale:'Проверка устарела',unknown:'Нет проверки'}
const purposeText:Record<string,string> = {ingress:'DNS-вход',cdn_alias:'CDN-псевдоним'}
const tone = (state:string) => state==='match'||state==='ok'?'ok':state==='diff'||state==='conflict'||state==='failed'||state==='missing'?'conflict':'muted'
type DisplayClock = {displayMs:number;monotonicMs:number|null}
// The page floor retains ONLY time across local component remounts. No
// topology payload, owner identity, request, or storage is retained here.
let pageClock:DisplayClock|null=null
function sampleClock(previous:DisplayClock|null,authenticatedAt:number|null=null):DisplayClock|null {
  const wall=Date.now()
  const mono=typeof performance!=='undefined'&&typeof performance.now==='function'?performance.now():null
  const origin=typeof performance!=='undefined'?performance.timeOrigin:null
  const local=advanceTopologyDisplayClock(previous,wall,mono,origin,authenticatedAt)
  const shared=advanceTopologyDisplayClock(pageClock,wall,mono,origin,authenticatedAt)
  pageClock=local&&(!shared||local.displayMs>=shared.displayMs)?local:shared
  return pageClock
}

export function NetworkTopology({value,busy=false,disabled=false,active=true,onRefresh}:NetworkTopologyProps){
  const clock=useRef<DisplayClock|null>(null)
  const [now,setNow]=useState(()=>{
    clock.current=sampleClock(null)
    return displayClockSeconds(clock.current)
  })
  const advance=useCallback((authenticatedAt:number|null=null)=>{
    clock.current=sampleClock(clock.current,authenticatedAt)
    setNow(displayClockSeconds(clock.current))
  },[])
  // Local freshness text only; no request, listener or fetch on mount/timer.
  useEffect(()=>{
    if(!active)return
    advance()
    const handle=window.setInterval(()=>advance(),30000)
    return ()=>window.clearInterval(handle)
  },[active,advance])
  const data=useMemo(()=>parseNetworkTopology(value,now),[value,now])
  const authenticatedAt=data?.at
  useEffect(()=>{
    if(active&&typeof authenticatedAt==='number')advance(authenticatedAt)
  },[active,authenticatedAt,advance])
  if(!active)return null
  return <section className="card stack networkTopology" aria-labelledby="networkTopologyTitle" aria-busy={busy}>
    <div className="ntHeading">
      <h2 id="networkTopologyTitle">Сеть и DNS</h2>
      {onRefresh&&<button type="button" className="small ntRefresh" disabled={disabled||busy}
        onClick={()=>{if(!disabled&&!busy)onRefresh?.()}}>{busy?'Проверяем…':'Обновить'}</button>}
    </div>
    <div className="ntNotice" role="status">
      <b>Публичные маршруты не подтверждены</b>
      <small>DNS и конфигурация SSH не доказывают цепочку VPN.</small>
    </div>
    {!data?<p className="ntEmpty" role="status">{busy?'Проверяем сведения…':'Данные топологии пока недоступны.'}</p>:<>
      <div className="ntSources">
        <div className="ntSource">
          <small>DNS-провайдер</small>
          <strong>{sourceText[data.dns.state]}</strong>
          {data.dns.listed!==null&&data.dns.total!==null&&<span>Получено {data.dns.listed} из {data.dns.total} записей</span>}
          <span>{evidenceAge(data.dns.providerAt,now)}</span>
        </div>
        <div className="ntSource">
          <small>Резолверы</small>
          <strong>Панель · Beget</strong>
          <span>{evidenceAge(data.dns.resolverAt,now)}</span>
        </div>
      </div>
      <ul className="ntRoles" aria-label="Подтверждения DNS по ролям">
        {data.dns.roles.map((row:DnsRoleView)=><li className="ntRole" key={row.id}>
          <div className="ntRoleHead">
            <div className="ntRoleName"><b>{row.id}</b><small>{purposeText[row.purpose]}</small></div>
            {row.evidenceConflict&&<span className="ntConflict">Противоречие</span>}
          </div>
          <div className="ntChecks">
            <div className="ntCheck">
              <small>Провайдер</small>
              <strong className={'ntState '+tone(row.provider)}>{providerText[row.provider]}</strong>
              {row.provider==='partial'&&row.visibleTarget==='match'&&<small>Видимое значение совпадает</small>}
              {row.provider==='partial'&&row.visibleTarget==='diff'&&<small>Видимое значение отличается</small>}
              {row.visibleCount!==null&&row.visibleCount>1&&<small>Найдено {row.visibleCount}</small>}
              {row.proxied===true&&<small>Проксирование включено</small>}
            </div>
            <div className="ntCheck">
              <small>Резолверы</small>
              <strong className={'ntState '+tone(row.resolver)}>{resolverText[row.resolver]}</strong>
              {row.resolver==='not_comparable'?<small>Проксирование не сравнивается с прямым адресом.</small>:
               <div className="ntSites"><span>Панель: {siteText[row.sites.PANEL]}</span><span>Beget: {siteText[row.sites.BEGET]}</span></div>}
            </div>
          </div>
          {row.id==='NL'&&data.dns.nlPhase!==null&&<small className="ntPhase">По данным контроллера: {data.dns.nlPhase==='primary'?'основной':'резервный'}</small>}
        </li>)}
      </ul>
      {data.management.state==='configured'&&<details className="ntSsh">
        <summary><span>Связь CONTROL (SSH)</span><small>{data.management.items.length} записей</small></summary>
        <p>Из текущей конфигурации SSH, не маршрут VPN. Прокси-цепочка не проверена.</p>
        <small>{evidenceAge(data.management.observedAt,now)}</small>
        {data.management.items.length===0?<p>Нет записей в текущем реестре.</p>:<ul className="ntSshList">
          {data.management.items.map((row:ManagementRouteView)=><li key={row.id}>
            <div><b>{row.alias}</b><small>{row.declaredSshRoute==='direct'?'Прямой SSH (настройка)':'Особый маршрут SSH указан'}</small></div>
            <div className="ntSshMeta"><span className={'ntState '+tone(row.monitorObservation)}>{monitorText[row.monitorObservation]}</span>
              <small>{evidenceAge(row.observedAt,now)}</small></div>
          </li>)}
        </ul>}
      </details>}
      {data.management.state==='unknown'&&<small className="ntEmpty">Конфигурация SSH недоступна.</small>}
    </>}
  </section>
}
