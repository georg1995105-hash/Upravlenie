// Closed v1 read-only response from the signed networkTopology operation.
// Do not turn SSH declarations, DNS equality or a service check into traffic.
const ROLES = ['FI','NL','PL','DE','RU','CDN']
const SITES = ['PANEL','BEGET']
const SERVICES = ['vpn','control','panel','shop','bot','dns','tls','app']
const PROVIDER = new Set(['match','diff','missing','conflict','unknown','partial','stale','masked'])
const RESOLVER = new Set(['match','diff','unknown','not_comparable','stale'])
const SITE = new Set(['match','diff','unknown'])
const TARGET = new Set(['match','diff','unknown','masked','conflict'])
const SERVICE = new Set(['ok','failed','unreachable','partial','stale','unknown'])
const DIGEST = /^[a-f0-9]{64}$/
const ALIAS = /^[A-Za-z0-9][A-Za-z0-9._-]{0,62}$/
const PROVIDER_MAX = 600
const RESOLVER_MAX = 1500
const ROSTER_MAX = 1200
const MAX_CLOCK_SKEW = 240 // native paired-owner request's allowed clock skew

const plain = v => v !== null && typeof v === 'object' && !Array.isArray(v) &&
  (Object.getPrototypeOf(v) === Object.prototype || Object.getPrototypeOf(v) === null)
const exact = (v, keys) => plain(v) && Object.keys(v).length === keys.length &&
  keys.every(k => Object.prototype.hasOwnProperty.call(v, k))
const count = v => Number.isSafeInteger(v) && v >= 0 && v <= 1000
const time = v => Number.isSafeInteger(v) && v > 0
const timestamp = (v, at) => v === null || (time(v) && v <= at)
const recent = (v, at, max) => time(v) && v <= at && at - v <= max
// Existing roster expiresAt is exclusive; individual monitor age is inclusive.
const rosterCurrent = (v, at) => time(v) && v <= at && at-v < ROSTER_MAX
const oneOf = (v, xs) => xs.includes(v)
const knownSites = s => exact(s,SITES) && SITES.every(k => SITE.has(s[k]))
const neutralSites = () => ({PANEL:'unknown',BEGET:'unknown'})
function conflict(provider, target, resolver) {
  return provider === 'conflict' ||
    (oneOf(target,['match','diff']) && oneOf(resolver,['match','diff']) && target !== resolver)
}
function roleValid(r, id, d, at) {
  if (!exact(r,['id','purpose','provider','resolver','visibleCount','visibleTarget','proxied','evidenceConflict','sites']) ||
      r.id !== id || r.purpose !== (id === 'CDN'?'cdn_alias':'ingress') ||
      !PROVIDER.has(r.provider) || !RESOLVER.has(r.resolver) || !TARGET.has(r.visibleTarget) ||
      !(r.proxied === null || typeof r.proxied === 'boolean') ||
      typeof r.evidenceConflict !== 'boolean' || !knownSites(r.sites)) return false
  const pCurrent = d.state === 'available' || d.state === 'partial'
  if (pCurrent) {
    if (!count(r.visibleCount) || r.visibleCount > d.listed) return false
    if (!d.complete && !oneOf(r.provider,['partial','conflict'])) return false
    if (d.complete && r.provider === 'partial') return false
    if (r.visibleCount !== 1 && r.proxied !== null) return false
    if (r.visibleCount === 0 && r.visibleTarget !== 'unknown') return false
    if (r.visibleCount > 1 && (r.visibleTarget !== 'conflict' || r.provider !== 'conflict')) return false
    if (r.visibleCount <= 1 && (r.visibleTarget === 'conflict' || r.provider === 'conflict')) return false
    if (r.provider === 'missing' && (!d.complete || r.visibleCount !== 0)) return false
    if (r.provider === 'match' && (!d.complete || r.visibleCount !== 1 || r.visibleTarget !== 'match' || r.proxied !== false)) return false
    if (r.provider === 'diff' && (!d.complete || r.visibleCount !== 1)) return false
  } else {
    if (!oneOf(r.provider,['stale','unknown']) || r.visibleCount !== null ||
        r.visibleTarget !== 'unknown' || r.proxied !== null) return false
  }
  if (oneOf(r.resolver,['match','diff','not_comparable']) && !recent(d.resolverAt,at,RESOLVER_MAX)) return false
  if (r.resolver === 'match' && !SITES.every(k => r.sites[k] === 'match')) return false
  if (r.resolver === 'diff' && !SITES.some(k => r.sites[k] === 'diff')) return false
  if (oneOf(r.resolver,['stale','not_comparable']) && !SITES.every(k => r.sites[k] === 'unknown')) return false
  if (r.resolver === 'unknown' && (SITES.some(k => r.sites[k] === 'diff') || !SITES.some(k => r.sites[k] === 'unknown'))) return false
  if (r.evidenceConflict !== conflict(r.provider,r.visibleTarget,r.resolver)) return false
  return true
}
function dnsValid(d, at) {
  if (!exact(d,['state','source','providerAt','resolverAt','complete','listed','total','nlPhase','roles']) ||
      d.source !== 'cloud_inventory' || !oneOf(d.state,['available','partial','stale','unknown']) ||
      typeof d.complete !== 'boolean' || !timestamp(d.providerAt,at) || !timestamp(d.resolverAt,at) ||
      !oneOf(d.nlPhase,[null,'primary','secondary']) || !Array.isArray(d.roles) ||
      d.roles.length !== ROLES.length || d.complete !== (d.state === 'available')) return false
  if (d.state === 'available' || d.state === 'partial') {
    if (!recent(d.providerAt,at,PROVIDER_MAX) || !count(d.listed) || !count(d.total) ||
        d.listed > d.total || (d.complete && d.listed !== d.total)) return false
  } else if (d.listed !== null || d.total !== null || d.nlPhase !== null) return false
  if (d.state === 'stale' && (d.providerAt === null || recent(d.providerAt,at,PROVIDER_MAX))) return false
  if (d.state === 'unknown' && d.providerAt !== null) return false
  if (!ROLES.every((k,i)=>roleValid(d.roles[i],k,d,at))) return false
  if (d.listed !== null && d.roles.reduce((n,r)=>n+(r.visibleCount||0),0)>d.listed) return false
  return true
}
function managementValid(m,at) {
  if (!exact(m,['state','source','observedAt','items']) ||
      m.source !== 'control-roster-cache' || !oneOf(m.state,['unknown','configured']) ||
      !timestamp(m.observedAt,at) || !Array.isArray(m.items) || m.items.length>128) return false
  if (m.state==='unknown') return m.observedAt===null && m.items.length===0
  if (!rosterCurrent(m.observedAt,at)) return false
  const ids=new Set(), aliases=new Set()
  for (const r of m.items) {
    if (!exact(r,['id','alias','declaredSshRoute','monitorObservation','observedAt','routeVerified']) ||
        typeof r.id!=='string' || !DIGEST.test(r.id) || ids.has(r.id) ||
        typeof r.alias!=='string' || !ALIAS.test(r.alias) || aliases.has(r.alias.toLowerCase()) ||
        !oneOf(r.declaredSshRoute,['direct','proxy_declared']) || !oneOf(r.monitorObservation,['ok','failed','unknown','stale']) ||
        !timestamp(r.observedAt,at) || r.routeVerified!==false) return false
    if (oneOf(r.monitorObservation,['ok','failed']) && !recent(r.observedAt,at,ROSTER_MAX)) return false
    ids.add(r.id);aliases.add(r.alias.toLowerCase())
  }
  return true
}
function servicesValid(rows,at) {
  return Array.isArray(rows) && rows.length===SERVICES.length && rows.every((r,i)=>
    exact(r,['id','state','observedAt']) && r.id===SERVICES[i] && SERVICE.has(r.state) &&
    timestamp(r.observedAt,at) && (!oneOf(r.state,['ok','failed','unreachable']) || time(r.observedAt)))
}

/**
 * Return a closed, cloned, locally re-aged display projection or null.
 * Unknown future route schema/edge/actions never silently become trusted.
 * now is local epoch seconds. A small legitimate server clock lead cannot
 * make evidence younger: use the later of authenticated response/local time.
 */
export function parseNetworkTopology(input,now=Math.floor(Date.now()/1000)) {
  if (!time(now) || !exact(input,['schema','at','complete','trafficEdges','trafficState','actionsAllowed',
          'management','dns','services']) || input.schema!==1 || !time(input.at) ||
      input.at>now+MAX_CLOCK_SKEW || input.complete!==false || input.actionsAllowed!==false ||
      input.trafficState!=='not_verified' || !Array.isArray(input.trafficEdges) || input.trafficEdges.length!==0 ||
      !dnsValid(input.dns,input.at) || !managementValid(input.management,input.at) ||
      !servicesValid(input.services,input.at)) return null
  const at=Math.max(now,input.at)
  const d=input.dns
  const pCurrent=oneOf(d.state,['available','partial']) && recent(d.providerAt,at,PROVIDER_MAX)
  const rCurrent=recent(d.resolverAt,at,RESOLVER_MAX)
  const pState=pCurrent?d.state:d.providerAt!==null?'stale':'unknown'
  const dns={
    state:pState,source:d.source,providerAt:d.providerAt,resolverAt:d.resolverAt,
    complete:pCurrent&&d.complete,listed:pCurrent?d.listed:null,total:pCurrent?d.total:null,
    nlPhase:pCurrent?d.nlPhase:null,
    roles:d.roles.map(r => {
      const provider=pCurrent?r.provider:d.providerAt!==null?'stale':'unknown'
      const resolver=rCurrent?r.resolver:d.resolverAt!==null?'stale':'unknown'
      const visibleTarget=pCurrent?r.visibleTarget:'unknown'
      return {id:r.id,purpose:r.purpose,provider,resolver,visibleTarget,
        visibleCount:pCurrent?r.visibleCount:null,proxied:pCurrent?r.proxied:null,
        evidenceConflict:conflict(provider,visibleTarget,resolver),
        sites:rCurrent?{PANEL:r.sites.PANEL,BEGET:r.sites.BEGET}:neutralSites()}
    })
  }
  const m=input.management
  const mCurrent=m.state==='configured' && rosterCurrent(m.observedAt,at)
  const management={state:mCurrent?'configured':'unknown',source:m.source,
    observedAt:mCurrent?m.observedAt:null,items:mCurrent?m.items.map(r=>({
      id:r.id,alias:r.alias,declaredSshRoute:r.declaredSshRoute,routeVerified:false,observedAt:r.observedAt,
      monitorObservation:recent(r.observedAt,at,ROSTER_MAX)?r.monitorObservation:r.observedAt!==null?'stale':'unknown'
    })):[]}
  return {schema:1,at:input.at,complete:false,trafficState:'not_verified',trafficEdges:[],actionsAllowed:false,
    dns,management}
}

/**
 * Display time is a monotonic floor, not another freshness source. Keep
 * elapsed monotonic time through a wall rollback and while hidden/reopened.
 * timeOrigin projects elapsed WebView time even on a component remount.
 * authenticatedAt may come ONLY from a successfully parsed authenticated DTO.
 * A later genuine observation can be fresh; an older observation cannot
 * become fresh because the phone clock or component lifetime changed.
 */
export function advanceTopologyDisplayClock(previous,wallMs,monotonicMs,timeOriginMs,authenticatedAt=null) {
  const validMs = v => typeof v==='number' && Number.isFinite(v) && v>0
  const validMono = v => typeof v==='number' && Number.isFinite(v) && v>=0
  const mono=validMono(monotonicMs)?monotonicMs:null
  const prior=previous&&validMs(previous.displayMs)?previous:null
  const priorMono=prior&&validMono(prior.monotonicMs)?prior.monotonicMs:null
  const elapsed=priorMono!==null&&mono!==null?Math.max(0,mono-priorMono):0
  const page=mono!==null&&validMs(timeOriginMs)?timeOriginMs+mono:0
  let displayMs=Math.max(validMs(wallMs)?wallMs:0,validMs(page)?page:0,prior?prior.displayMs+elapsed:0)
  if (time(authenticatedAt) && displayMs>0 &&
      authenticatedAt*1000 <= displayMs+MAX_CLOCK_SKEW*1000+999) {
    displayMs=Math.max(displayMs,authenticatedAt*1000)
  }
  if (!validMs(displayMs))return null
  return {displayMs,monotonicMs:priorMono===null?mono:mono===null?priorMono:Math.max(priorMono,mono)}
}
export function displayClockSeconds(clock) {
  return clock&&Number.isFinite(clock.displayMs)&&clock.displayMs>0?Math.floor(clock.displayMs/1000):0
}

export function evidenceAge(at,now=Math.floor(Date.now()/1000)) {
  if (!time(at) || !time(now)) return 'Нет времени проверки'
  const s=Math.max(0,now-at)
  if (s<60) return 'Менее минуты назад'
  if (s<3600) return Math.floor(s/60)+' мин назад'
  if (s<86400) return Math.floor(s/3600)+' ч назад'
  return Math.floor(s/86400)+' дн назад'
}
