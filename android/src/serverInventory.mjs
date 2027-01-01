const uuidPattern=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/
const workflowPattern=/^[0-9a-f]{32}$/
const shaPattern=/^[0-9a-f]{64}$/
const workflowId=v=>typeof v==='string'&&workflowPattern.test(v)
const revision=v=>typeof v==='string'&&shaPattern.test(v)
const text=(value,max=160)=>typeof value==='string'?value.trim().slice(0,max):''
export function xrayConfirmed(node){
 // Old projections lack uptime. A supplied counter must agree with the label.
 return node?.state==='Онлайн'&&node.service==='работает'&&
  (!Object.prototype.hasOwnProperty.call(node,'uptime')||Number.isFinite(node.uptime)&&node.uptime>0)
}
export function nodeCheckResult(node){
 if(!node)return 'Нода не найдена'
 if(xrayConfirmed(node))return 'Нода доступна · Xray — работает'
 const state=node.state==='Онлайн'?'Панель видит ноду':node.state==='Офлайн'?'Нода недоступна':'Состояние ноды неизвестно'
 return state+' · Запуск Xray не подтверждён'
}
export function normalizePanelInventory(raw){
 if(raw?.demo!==false||!Array.isArray(raw.nodes)||raw.nodes.length>256)return null
 const seen=new Set(),rows=[]
 for(const n of raw.nodes){
  if(!n||typeof n.uuid!=='string'||!uuidPattern.test(n.uuid)||seen.has(n.uuid)||!text(n.name))return null
  seen.add(n.uuid)
  rows.push({uuid:n.uuid,name:text(n.alias)||text(n.name),place:text(n.place),provider:text(n.provider),state:n.state==='Онлайн'||n.state==='Офлайн'?n.state:'',service:xrayConfirmed(n)?'работает':'запуск не подтверждён'})
 }
 return rows
}
export function rosterPresentation(node,fresh){
 // Panel's node status is its own observation, not proof of VPS health.
 const state=node.state||'Нет данных'
 const service=node.state==='Онлайн'&&!xrayConfirmed(node)?' · Xray не подтверждён':''
 return {status:(fresh?'Панель: ':'Последнее состояние: ')+state+service,positive:fresh&&xrayConfirmed(node)}
}
export function recordPresentation(item,nowSec){
 const at=Number.isFinite(item.updatedAt)&&item.updatedAt>0&&item.updatedAt<=nowSec?item.updatedAt:null
 const historical=at!==null&&nowSec-at>=86400
 let status=null
 if(item.state==='ready')status='Подготовка была завершена'
 if(item.state==='installed')status='Установка была завершена'
 if(item.state==='offline')status='Связь не была подтверждена'
 return {at,record:historical?'Сохранённая запись':'Запись подготовки',status,notLive:true}
}
export function matchesSearch(values,needle){
 const q=text(needle).toLocaleLowerCase('ru-RU')
 return !q||values.some(v=>text(v).toLocaleLowerCase('ru-RU').includes(q))
}
export function archiveRequest(snapshot,item,ready,nowSec){
 // This optional contract is false on the current CONTROL. No age/name/IP
 // inference can grant capability or remove a record.
 if(!ready||snapshot?.enabled!==true||snapshot.canArchiveEnrollment!==true||
    item?.canArchiveEnrollment!==true||item.archived===true||item.mode!=='safe'||item.state!=='ready'||
    item.linked===true||item.linkedActive===true||item.nodeUuid||item.node?.uuid||item.node?.state==='installed'||
    !workflowId(item.id)||!revision(item.archiveRevision)||
    !revision(item.archiveProofHash)||!Number.isInteger(item.archiveProofExpiresAt)||
    !Number.isInteger(nowSec)||item.archiveProofExpiresAt-nowSec<=0||item.archiveProofExpiresAt-nowSec>120)return null
 if(!Array.isArray(snapshot.items)||snapshot.items.filter(row=>row?.id===item.id).length!==1)return null
 const actual=snapshot.items.find(row=>row?.id===item.id)
 if(actual!==item)return null
 return {workflowId:item.id,expectedRevision:item.archiveRevision,proofHash:item.archiveProofHash,confirmAction:'ARCHIVE_ENROLLMENT_ONLY'}
}
export function archiveReceipt(receipt,request){
 if(!receipt||!request||receipt.archived!==true||receipt.restored!==false||typeof receipt.replayed!=='boolean'||receipt.workflowId!==request.workflowId||
    !revision(receipt.archiveRevision)||receipt.recordRetained!==true||
    receipt.providerDeletion!==false||receipt.panelDeletion!==false||receipt.dnsChanged!==false)return null
 return {workflowId:receipt.workflowId,archiveRevision:receipt.archiveRevision}
}
export function archivedRows(snapshot,nowSec){
 if(snapshot?.enabled!==true||
    !Array.isArray(snapshot.archivedItems)||!Array.isArray(snapshot.items)||
    snapshot.archivedItems.length>256)return null
 const seen=new Set(snapshot.items.map(row=>row?.id)),out=[]
 for(const row of snapshot.archivedItems){
  if(!row||!workflowId(row.id)||seen.has(row.id)||row.archived!==true||
     row.recordRetained!==true||!revision(row.archiveRevision)||
     !Number.isInteger(row.archivedAt)||row.archivedAt<=0||row.archivedAt>nowSec)return null
  seen.add(row.id);out.push({id:row.id,name:text(row.name)||text(row.ip)||'Запись подготовки',
    archivedAt:row.archivedAt,archiveRevision:row.archiveRevision})
 }
 return out
}
export function archiveReadback(snapshot,receipt,nowSec){
 const rows=archivedRows(snapshot,nowSec)
 return !!receipt&&!!rows&&rows.some(row=>row.id===receipt.workflowId&&row.archiveRevision===receipt.archiveRevision)
}

/** Owner-signed CONTROL root registry schema 1. This is not a panel roster.
 * Current source has no endpoint-bound reachability proof. Optional root
 * action capabilities require a complete fresh explicit overlay; do not
 * upgrade alias observations into live status or infer actions from names. */
export const CONTROL_ROSTER_SOURCE='control-ssh-registry-v1'
const controlRosterLifetime=1200
const validEpoch=v=>Number.isSafeInteger(v)&&v>0
const observationKinds=new Set(['ok','failed','unknown'])
const admissionKinds=new Set(['allowed','not_admitted','unknown'])
const routeKinds=new Set(['direct','proxy_declared'])
const protectedAliases=new Set(['control','remnawave','remnashop','pl-alterra','nl-cdn','github-kb'])
const newAliasPattern=/^[a-z0-9][a-z0-9-]{0,62}$/
const validNewAlias=v=>typeof v==='string'&&newAliasPattern.test(v)&&!protectedAliases.has(v)
const ownedPrefix='uprav-owned-'
const ownedSlug=v=>typeof v==='string'&&v===v.trim()&&/^[a-z0-9](?:[a-z0-9-]{0,29}[a-z0-9])?$/.test(v)
export function controlOwnedAliasSuffix(value){
 if(typeof value!=='string')return null
 const slug=value.startsWith(ownedPrefix)?value.slice(ownedPrefix.length):value
 return ownedSlug(slug)?slug:null
}
export function controlOwnedAlias(suffix){return ownedSlug(suffix)?ownedPrefix+suffix:null}
const validOwnedAlias=v=>typeof v==='string'&&v.startsWith(ownedPrefix)&&ownedSlug(v.slice(ownedPrefix.length))
const nativeActions={add:'REGISTER_CONTROL_SERVER',detach:'DETACH_CONTROL_REGISTRATION_ONLY'}
const literalAlias=v=>typeof v==='string'&&v===v.trim()&&v.length>0&&v.length<=160&&!/[\u0000-\u001f\u007f]/.test(v)
function literalIp(v){
 if(typeof v!=='string'||!v||v.length>46)return false
 if(!v.includes(':'))return v.split('.').length===4&&v.split('.').every(p=>/^(0|[1-9]\d{0,2})$/.test(p)&&Number(p)<=255)
 if(!/^[\da-f:.]+$/i.test(v))return false
 try{return new URL('http://['+v+']').hostname.startsWith('[')}catch{return false}
}
function validObservation(row,at){
 return observationKinds.has(row?.observedStatus)&&
  (row.observedAt===null?row.observedStatus==='unknown':validEpoch(row.observedAt)&&row.observedAt<=at)
}
// Optional, display-only metadata on an already authenticated CONTROL projection.
const countryCode=v=>typeof v==='string'&&/^[A-Z]{2}$/.test(v)&&v!=='ZZ'&&v!=='XX'
export function normalizeAutomaticCountry(row){
 if(!countryCode(row?.countryCode))return {}
 if(row.countrySource==='panel_endpoint')return {countryCode:row.countryCode,countrySource:'panel_endpoint'}
 if(row.countrySource==='dbip_lite'&&typeof row.countryDataVersion==='string'&&/^20\d\d-(0[1-9]|1[0-2])$/.test(row.countryDataVersion))
  return {countryCode:row.countryCode,countrySource:'dbip_lite',countryDataVersion:row.countryDataVersion}
 return {}
}
export function controlCountryPresentation(row,ownerCode=''){
 if(countryCode(ownerCode))return {code:ownerCode,source:'owner',version:''}
 const auto=normalizeAutomaticCountry(row)
 return {code:auto.countryCode||'',source:auto.countrySource||'unknown',version:auto.countryDataVersion||''}
}
export function preparedCountryTagId(row){
 // Server supplies namespaced stable tag ID, not enrollment identity or permission.
 return workflowId(row?.id)&&revision(row?.countryTagId)?row.countryTagId:null
}

const planAvailabilityReasons=new Set(['PROOF_ON_DEMAND','AUTHORITY_EXPIRED','PREP_NOT_READY','WORKER_BUSY','FENCE_CONFLICT','DEPENDENCY_DRIFT','ROOT_PROOF_INVALID','PIN_OR_SSH_CHECK_FAILED','TRANSPORT_UNAVAILABLE','STALE_PLAN','UNAVAILABLE'])
function normalizePlanAvailability(value,raw,items,now){
 const fields=['schema','kind','status','sourceRevision','observedAt','expiresAt','planReadyWorkflowIds','planReadyDetachIds','reason']
 if(!exactFields(value,fields)||value.schema!==1||value.kind!=='control-registry-plan-only-v1'||
    !['PLAN_READY','HOLD'].includes(value.status)||value.sourceRevision!==raw.sourceRevision||
    !validEpoch(value.observedAt)||!validEpoch(value.expiresAt)||raw.generatedAt>value.observedAt||
    value.observedAt>now||value.expiresAt<=now||value.expiresAt>Math.min(raw.expiresAt,value.observedAt+1200)||
    !planAvailabilityReasons.has(value.reason)||!Array.isArray(value.planReadyWorkflowIds)||!Array.isArray(value.planReadyDetachIds))return null
 const adds=value.planReadyWorkflowIds,dels=value.planReadyDetachIds
 // Durable PLAN_AVAILABILITY is a bounded preflight catalog, never a mutation grant.
 if(adds.length+dels.length>256||!adds.every(workflowId)||!dels.every(revision)||new Set(adds).size!==adds.length||new Set(dels).size!==dels.length||
    !dels.every(id=>items.some(row=>row.id===id&&row.routeKind==='direct'&&row.managementAdmission==='not_admitted'&&validOwnedAlias(row.alias)&&!protectedAliases.has(row.alias.toLowerCase()))))return null
 if(value.status==='PLAN_READY'?(value.reason!=='PROOF_ON_DEMAND'||adds.length+dels.length===0):(value.reason==='PROOF_ON_DEMAND'||adds.length+dels.length!==0))return null
 return {...value,planReadyWorkflowIds:[...adds],planReadyDetachIds:[...dels]}
}

export function normalizeControlRoster(raw,nowSec){
 if(raw?.schema!==1||raw.source!==CONTROL_ROSTER_SOURCE||raw.complete!==true||
    !revision(raw.sourceRevision)||!validEpoch(nowSec)||!validEpoch(raw.generatedAt)||
    !validEpoch(raw.expiresAt)||raw.generatedAt>nowSec||raw.expiresAt<=nowSec||
    raw.expiresAt-raw.generatedAt!==controlRosterLifetime||
    typeof raw.canRegister!=='boolean'||typeof raw.canDetach!=='boolean'||!Array.isArray(raw.items)||raw.items.length>256)return null
 const c=raw.control
 if(!c||c.id!=='CONTROL'||c.alias!=='CONTROL'||c.registered!==true||c.managementAdmission!=='self'||
    c.reachability!=='unknown'||!validObservation(c,raw.generatedAt))return null
 const ids=new Set(),aliases=new Set(['control','github-kb']),items=[]
 for(const row of raw.items){
  if(!row||!revision(row.id)||ids.has(row.id)||!literalAlias(row.alias)||aliases.has(row.alias.toLowerCase())||
     !literalIp(row.address)||!Number.isInteger(row.port)||row.port<1||row.port>65535||
     row.registered!==true||!admissionKinds.has(row.managementAdmission)||!routeKinds.has(row.routeKind)||
     row.reachability!=='unknown'||!validObservation(row,raw.generatedAt)||typeof row.canDetach!=='boolean')return null
  ids.add(row.id);aliases.add(row.alias.toLowerCase())
  items.push({id:row.id,alias:row.alias,address:row.address,port:row.port,registered:true,
   managementAdmission:row.managementAdmission,routeKind:row.routeKind,reachability:'unknown',
   observedStatus:row.observedStatus,observedAt:row.observedAt,canDetach:row.canDetach,...normalizeAutomaticCountry(row)})
 }
 const registerIds=raw.registerableWorkflowIds,detach=items.filter(row=>row.canDetach)
 // Optional root capability overlay: source-bound at the signed BFF; fail closed
 // locally if any field, time, identity or global/per-row capability disagrees.
 const isolated=raw.registrationAuthority==='isolated'
  const capable=isolated&&revision(raw.capabilityProofRevision)&&validEpoch(raw.capabilityGeneratedAt)&&
  validEpoch(raw.capabilityExpiresAt)&&raw.generatedAt<=raw.capabilityGeneratedAt&&
  raw.capabilityGeneratedAt<=nowSec&&nowSec<raw.capabilityExpiresAt&&
  raw.capabilityExpiresAt<=raw.capabilityGeneratedAt+120&&raw.capabilityExpiresAt<=raw.expiresAt&&
  Array.isArray(registerIds)&&registerIds.every(workflowId)&&new Set(registerIds).size===registerIds.length&&
  registerIds.length+detach.length===1&&
  raw.canRegister===(registerIds.length>0)&&raw.canDetach===(detach.length>0)&&
  detach.every(row=>row.routeKind==='direct'&&row.managementAdmission==='not_admitted'&&validOwnedAlias(row.alias)&&!protectedAliases.has(row.alias.toLowerCase()))
 const availability=isolated&&!capable&&raw.canRegister===false&&raw.canDetach===false&&!detach.length&&
   ['capabilityProofRevision','capabilityGeneratedAt','capabilityExpiresAt','registerableWorkflowIds'].every(key=>raw[key]===undefined)
   ?normalizePlanAvailability(raw.registrationAvailability,raw,items,nowSec):null
 const overlay=capable?{capabilityProofRevision:raw.capabilityProofRevision,
  capabilityGeneratedAt:raw.capabilityGeneratedAt,capabilityExpiresAt:raw.capabilityExpiresAt,
  registerableWorkflowIds:[...registerIds]}:{}
 return {schema:1,source:CONTROL_ROSTER_SOURCE,sourceRevision:raw.sourceRevision,generatedAt:raw.generatedAt,
  expiresAt:raw.expiresAt,complete:true,control:{id:'CONTROL',alias:'CONTROL',registered:true,
   managementAdmission:'self',reachability:'unknown',observedStatus:c.observedStatus,observedAt:c.observedAt},
  items:items.map(row=>({...row,canDetach:!!capable&&row.canDetach})),
  canRegister:!!capable&&raw.canRegister,canDetach:!!capable&&raw.canDetach,...overlay,
   ...(capable||availability?{registrationAuthority:'isolated'}:{}),...(availability?{registrationAvailability:availability}:{})}
}
export function controlRosterProblem(raw,nowSec){
 if(raw?.schema===1&&raw.source===CONTROL_ROSTER_SOURCE){
  if(raw.complete===false)return raw.reason==='roster_unavailable'?'unavailable':'incomplete'
  if(validEpoch(raw.expiresAt)&&raw.expiresAt<=nowSec)return 'stale'
 }
 return 'invalid'
}
export function controlEndpoint(item){
 return (item.address.includes(':')?'['+item.address+']':item.address)+':'+item.port
}
export function controlObservation(row){
 if(row.observedAt===null)return {label:'Нет наблюдений',at:null}
 return {label:({ok:'Последняя проверка: OK',failed:'Последняя проверка: ошибка',unknown:'Последняя проверка: нет результата'})[row.observedStatus],at:row.observedAt}
}
export function controlServerPresentation(item){
 return {admission:({allowed:'Управление: допущен',not_admitted:'Управление: не допущен',unknown:'Допуск неизвестен'})[item.managementAdmission],
  route:item.routeKind==='proxy_declared'?'Прокси-маршрут':null,reachability:'Доступность не проверена',
  observation:controlObservation(item)}
}
export function controlArchiveRequest(snapshot,item,ready,nowSec,roster){
 // The root registry must be fresh as well as the separate 120-second exact
 // server-issued archive proof. Do not infer identity or eligibility by alias/IP.
 return normalizeControlRoster(roster,nowSec)?archiveRequest(snapshot,item,ready,nowSec):null
}

function sameIp(a,b){
 if(!literalIp(a)||!literalIp(b))return false
 if(a.includes(':')&&b.includes(':')){
  return new URL('http://['+a+']').hostname===new URL('http://['+b+']').hostname
 }
 return a===b
}
function sameTarget(a,b){return !!a&&!!b&&a.operation===b.operation&&a.serverId===b.serverId&&a.enrollmentId===b.enrollmentId&&
 a.rosterRevision===b.rosterRevision&&a.alias===b.alias&&sameIp(a.address,b.address)&&a.port===b.port}
export function controlRegisterTarget(snapshot,item,ready,nowSec,roster){
 const root=normalizeControlRoster(roster,nowSec)
 if(!ready||snapshot?.enabled!==true||!root?.canRegister||!Array.isArray(root.registerableWorkflowIds)||
    !item||item.archived===true||item.state!=='ready'||item.mode!=='safe'||!workflowId(item.id)||
    !root.registerableWorkflowIds.includes(item.id)||!Array.isArray(snapshot.items)||
    snapshot.items.filter(x=>x?.id===item.id).length!==1||snapshot.items.find(x=>x?.id===item.id)!==item)return null
 const port=item.port??item.newPort
 if(!literalIp(item.ip)||!Number.isInteger(port)||port<1||port>65535||
    root.items.some(row=>sameIp(row.address,item.ip)))return null
 return {operation:'add',enrollmentId:item.id,serverId:'',alias:'',address:item.ip,port,rosterRevision:root.sourceRevision}
}
// Display explanation only. Actual mutation always uses controlRegisterTarget.
export function controlRegisterAvailability(snapshot,item,ready,nowSec,roster){
 if(!item||item.archived===true||item.mode!=='safe'||item.state!=='ready')return 'not_ready'
 if(!ready)return 'stale'
 const root=normalizeControlRoster(roster,nowSec)
 if(!root)return 'roster_unavailable'
 if(literalIp(item.ip)&&root.items.some(row=>sameIp(row.address,item.ip)))return 'registered'
 if(!root.canRegister||!root.registerableWorkflowIds?.includes(item.id))return controlPreflightRegisterTarget(snapshot,item,ready,nowSec,root)?'plan_ready':'not_admitted'
 return controlRegisterTarget(snapshot,item,ready,nowSec,root)?'available':'mismatch'
}
export function controlDetachTarget(roster,serverId,nowSec){
 const root=normalizeControlRoster(roster,nowSec)
 if(!root?.canDetach||!revision(serverId))return null
 const item=root.items.find(x=>x.id===serverId)
 if(!item?.canDetach||item.routeKind!=='direct'||item.managementAdmission!=='not_admitted'||
    !validOwnedAlias(item.alias)||protectedAliases.has(item.alias.toLowerCase()))return null
 return {operation:'detach',enrollmentId:'',serverId:item.id,alias:item.alias,address:item.address,port:item.port,rosterRevision:root.sourceRevision}
}
// Read-only PLAN_AVAILABILITY authorizes only requesting a new signed Plan.
// It deliberately cannot be consumed by controlPlanRequest/controlCommitRequest.
export function controlPreflightRegisterTarget(snapshot,item,ready,nowSec,roster){
 const root=normalizeControlRoster(roster,nowSec),a=root?.registrationAvailability
 if(!ready||snapshot?.enabled!==true||a?.status!=='PLAN_READY'||!item||item.archived===true||item.state!=='ready'||item.mode!=='safe'||
    !workflowId(item.id)||!a.planReadyWorkflowIds.includes(item.id)||!Array.isArray(snapshot.items)||
    snapshot.items.filter(x=>x?.id===item.id).length!==1||snapshot.items.find(x=>x?.id===item.id)!==item)return null
 const port=item.port??item.newPort
 if(!literalIp(item.ip)||!Number.isInteger(port)||port<1||port>65535||root.items.some(row=>sameIp(row.address,item.ip)))return null
 return {operation:'add',enrollmentId:item.id,serverId:'',alias:'',address:item.ip,port,rosterRevision:root.sourceRevision,preflightOnly:true}
}
export function controlPreflightDetachTarget(roster,serverId,nowSec){
 const root=normalizeControlRoster(roster,nowSec),a=root?.registrationAvailability
 if(a?.status!=='PLAN_READY'||!revision(serverId)||!a.planReadyDetachIds.includes(serverId))return null
 const item=root.items.find(x=>x.id===serverId)
 if(!item||item.routeKind!=='direct'||item.managementAdmission!=='not_admitted'||!validOwnedAlias(item.alias)||protectedAliases.has(item.alias.toLowerCase()))return null
 return {operation:'detach',enrollmentId:'',serverId:item.id,alias:item.alias,address:item.address,port:item.port,rosterRevision:root.sourceRevision,preflightOnly:true}
}
export function controlOnDemandPlanRequest(target,alias,roster,nowSec){
 const root=normalizeControlRoster(roster,nowSec),a=root?.registrationAvailability
 if(target?.preflightOnly!==true||a?.status!=='PLAN_READY'||target.rosterRevision!==root.sourceRevision)return null
 if(target.operation==='add'){
  if(!a.planReadyWorkflowIds.includes(target.enrollmentId)||!workflowId(target.enrollmentId)||!literalIp(target.address)||
     !Number.isInteger(target.port)||target.port<1||target.port>65535||!validOwnedAlias(alias)||
     root.items.some(row=>row.alias.toLowerCase()===alias||sameIp(row.address,target.address)))return null
  return {op:'controlServerPlanAdd',body:{enrollmentId:target.enrollmentId,alias,expectedRosterRevision:root.sourceRevision}}
 }
 if(target.operation==='detach'&&sameTarget(target,controlPreflightDetachTarget(root,target.serverId,nowSec)))
  return {op:'controlServerPlanDetach',body:{serverId:target.serverId,expectedRosterRevision:root.sourceRevision}}
 return null
}

export function controlPlanRequest(target,alias,roster,nowSec){
 const root=normalizeControlRoster(roster,nowSec)
 if(!root||!target||target.preflightOnly===true||target.rosterRevision!==root.sourceRevision)return null
 if(target.operation==='add'){
  if(!root.canRegister||!root.registerableWorkflowIds?.includes(target.enrollmentId)||
     !workflowId(target.enrollmentId)||!literalIp(target.address)||!Number.isInteger(target.port)||
     !validOwnedAlias(alias)||root.items.some(row=>row.alias.toLowerCase()===alias||sameIp(row.address,target.address)))return null
  return {op:'controlServerPlanAdd',body:{enrollmentId:target.enrollmentId,alias,expectedRosterRevision:root.sourceRevision}}
 }
 if(target.operation==='detach'&&sameTarget(target,controlDetachTarget(root,target.serverId,nowSec)))
  return {op:'controlServerPlanDetach',body:{serverId:target.serverId,expectedRosterRevision:root.sourceRevision}}
 return null
}
const planFields=['schema','operation','confirmAction','alias','address','port','rosterRevision','dependencyRevision',
 'configPreimage','configAfterimage','issuedAt','expiresAt','providerDeletion','panelDeletion','remoteMutation','authorityExpansion','planHash']
const exactFields=(value,fields)=>!!value&&typeof value==='object'&&!Array.isArray(value)&&
 Object.keys(value).length===fields.length&&fields.every(k=>Object.prototype.hasOwnProperty.call(value,k))
export function normalizeControlPlan(reply,target,alias,nowSec){
 if(!exactFields(reply,['status','plan'])||reply.status!=='PREPARED'||!target||!validEpoch(nowSec))return null
 const p=reply.plan,operation=target.operation,want=operation==='add'?alias:target.alias
 if(!exactFields(p,planFields)||p.schema!==1||!nativeActions[operation]||p.operation!==operation||
    p.confirmAction!==nativeActions[operation]||p.alias!==want||
    !validOwnedAlias(p.alias)||
    !sameIp(p.address,target.address)||p.port!==target.port||
    p.rosterRevision!==target.rosterRevision||
    ![p.rosterRevision,p.dependencyRevision,p.configPreimage,p.configAfterimage,p.planHash].every(revision)||
    p.configPreimage===p.configAfterimage||!validEpoch(p.issuedAt)||!validEpoch(p.expiresAt)||
    p.issuedAt>nowSec||nowSec>=p.expiresAt||p.expiresAt-p.issuedAt>120||
    p.providerDeletion!==false||p.panelDeletion!==false||p.remoteMutation!==false||p.authorityExpansion!==false)return null
 return {...p}
}
const pendingFields=['schema','operation','confirmAction','planHash','nonce','alias','address','port',
 'rosterRevision','enrollmentId','serverId','outcome']
const pendingOutcomes=new Set(['UNKNOWN','HOLD','COMMITTED','ROLLED_BACK'])
export function normalizeControlPending(value){
 let v=value
 try{if(typeof value==='string')v=JSON.parse(value)}catch{return null}
 const sealed=v?.schema===2
 if(!exactFields(v,sealed?[...pendingFields,'neighbours','preparedAt']:pendingFields)||
    (sealed?(!revision(v.neighbours)||!validEpoch(v.preparedAt)):v.schema!==1)||
    !Object.prototype.hasOwnProperty.call(nativeActions,v.operation)||
    v.confirmAction!==nativeActions[v.operation]||!revision(v.planHash)||!workflowId(v.nonce)||
    !revision(v.rosterRevision)||!literalIp(v.address)||!Number.isInteger(v.port)||v.port<1||v.port>65535||
    !pendingOutcomes.has(v.outcome))return null
 if(v.operation==='add'){
  if(!validNewAlias(v.alias)||!workflowId(v.enrollmentId)||v.serverId!=='')return null
 }else if(!literalAlias(v.alias)||protectedAliases.has(v.alias.toLowerCase())||!revision(v.serverId)||v.enrollmentId!=='')return null
 return {...v}
}
export function makeControlPending(plan,target,nonce){
 if(!plan||!target||plan.operation!==target.operation||plan.rosterRevision!==target.rosterRevision||
    !sameIp(plan.address,target.address)||plan.port!==target.port)return null
 return normalizeControlPending({schema:1,operation:plan.operation,confirmAction:plan.confirmAction,
  planHash:plan.planHash,nonce,alias:plan.alias,address:plan.address,port:plan.port,
  rosterRevision:plan.rosterRevision,enrollmentId:target.enrollmentId,serverId:target.serverId,outcome:'UNKNOWN'})
}
// Preserve a single digest, never the addresses or names of other machines.
// Observations and short-lived permissions legitimately change between reads.
function neighbourDigest(rows,skip,hash){
 try{
  const stable=rows.filter(x=>x.id!==skip).map(x=>[x.id,x.alias,x.address,x.port,x.routeKind,x.managementAdmission])
  stable.sort((a,b)=>a[0]<b[0]?-1:a[0]===b[0]?0:1)
  const digest=hash(JSON.stringify(stable))
  return revision(digest)?digest:null
 }catch{return null}
}
export function controlCommitRequest(plan,target,roster,nowSec,nonce,hash){
 if(!plan||plan.planHash!==roster?.capabilityProofRevision||!controlPlanRequest(target,plan?.alias,roster,nowSec)||!normalizeControlPlan({status:'PREPARED',plan},target,plan?.alias,nowSec))return null
 const pending=makeControlPending(plan,target,nonce)
 const neighbours=pending&&neighbourDigest(roster.items,pending.serverId,hash)
 if(!neighbours)return null
 return {body:{planHash:pending.planHash,nonce:pending.nonce,confirmAction:pending.confirmAction},
  pending:{...pending,schema:2,neighbours,preparedAt:nowSec}}
}
export function normalizeControlOutcome(response){
 if(!response||!['COMMITTED','ROLLED_BACK','HOLD'].includes(response.status))return null
 if(!exactFields(response,['status'])&&!exactFields(response,['status','replayed']))return null
 if('replayed' in response&&typeof response.replayed!=='boolean')return null
 return response.status
}
export function controlStatusRequest(pending){
 const value=normalizeControlPending(pending)
 return value&&value.outcome!=='COMMITTED'&&value.outcome!=='ROLLED_BACK'?{planHash:value.planHash,nonce:value.nonce}:null
}
export function controlRosterReadback(pending,raw,nowSec,hash){
 const v=normalizeControlPending(pending),roster=normalizeControlRoster(raw,nowSec)
 if(!v||!roster||!['COMMITTED','ROLLED_BACK'].includes(v.outcome))return false
 const restored=v.outcome==='ROLLED_BACK'
 if((roster.sourceRevision===v.rosterRevision)!==restored)return false
 if(v.schema===2&&roster.generatedAt<=v.preparedAt)return false
 const match=row=>row.alias===v.alias&&sameIp(row.address,v.address)&&row.port===v.port&&row.registered===true
 const present=(v.operation==='add')!==restored
 let omit=''
 if(present){
  const found=roster.items.filter(match)
  if(found.length!==1||found[0].routeKind!=='direct'||found[0].managementAdmission!=='not_admitted'||
     (v.operation==='detach'&&found[0].id!==v.serverId))return false
  omit=found[0].id
 }else if(roster.items.some(row=>row.id===v.serverId||row.alias.toLowerCase()===v.alias.toLowerCase()||
          (v.operation==='add'&&sameIp(row.address,v.address))))return false
 // v1 was already persisted by older clients. Its original revision and exact
 // target remain verifiable but it predates the independent neighbour digest.
 return v.schema===1||neighbourDigest(roster.items,omit,hash)===v.neighbours
}

// The safe worker reports an owner-scoped pending repair ticket while access is
// being established. A reason is not by itself a failed operation.
export function safePreflightPendingDisposition(op,body,reply,route,item){
 if(!['vpsRetryWorkflow','vpsCheckAccess'].includes(op)||!workflowId(route)||
    !body||typeof body!=='object'||Array.isArray(body)||Object.keys(body).length!==1||body.workflowId!==route||
    item?.id!==route||item.mode!=='safe'||reply?.id!==route||reply.mode!=='safe'||
    reply.state!=='awaiting_access'||reply.stage!=='enroll'||reply.reason!=='safe_preflight_repair_pending')return null
 const accepted=typeof reply.bootstrapCommand==='string'&&!!reply.bootstrapCommand.trim()&&
   Number.isInteger(reply.bootstrapTtlSeconds)&&reply.bootstrapTtlSeconds>0&&reply.bootstrapTtlSeconds<=300
 return {scope:route,accepted}
}
export function clearScopedSafePendingBanner(pendingScope,requestedScope,currentRoute,snapshot,fresh){
 if(fresh!==true||!workflowId(pendingScope)||pendingScope!==requestedScope||pendingScope!==currentRoute||
    snapshot?.enabled!==true||!Array.isArray(snapshot.items))return false
 const rows=snapshot.items.filter(x=>x?.id===pendingScope)
 return rows.length===1&&rows[0].mode==='safe'&&rows[0].state==='ready'&&rows[0].reason===''&&!rows[0].node?.reason
}

// Native owner labels are optional explicit overrides. Automatic country is a separate
// signed BFF display field; no inference from aliases or client-side IP lookup.
export function normalizeControlCountryPrefs(raw){
 if(!raw||typeof raw!=='object'||Array.isArray(raw)||!Array.isArray(raw.countries)||
    raw.countries.length<1||raw.countries.length>300||
    raw.countries.some(x=>typeof x!=='string'||!/^[A-Z]{2}$/.test(x))||
    new Set(raw.countries).size!==raw.countries.length||
    !raw.tags||typeof raw.tags!=='object'||Array.isArray(raw.tags)||Object.keys(raw.tags).length>256)return null
 const countries=[...raw.countries],tags={}
 for(const [id,code] of Object.entries(raw.tags)){
  if(!revision(id)||typeof code!=='string'||!countries.includes(code))return null
  tags[id]=code
 }
 return {countries,tags}
}
export function controlCountryTagChange(value,id,code){
 const data=normalizeControlCountryPrefs(value)
 if(!data||!revision(id)||typeof code!=='string'||(code!==''&&!data.countries.includes(code)))return null
 const tags={...data.tags}
 if(code==='')delete tags[id]
 else{
  if(!Object.hasOwn(tags,id)&&Object.keys(tags).length>=256)return null
  tags[id]=code
 }
 return {countries:data.countries,tags}
}
export function controlCountryFlag(code){
 return typeof code==='string'&&/^[A-Z]{2}$/.test(code)?
  String.fromCodePoint(...[...code].map(c=>0x1f1e6+c.charCodeAt(0)-65)):''
}


// Read evidence only. A matching address alone never identifies the machine.
export function inspectRegistration(row,previous,answer,now){
 const prior=normalizeControlRoster(previous,now),fresh=normalizeControlRoster(answer,now)
 const known=prior?.items.find(x=>x.id===row?.id)
 if(!known||!fresh||fresh.generatedAt<prior.generatedAt)return {text:'Свежий реестр не подтверждён.'}
 const actual=fresh.items.find(x=>x.id===known.id)
 const same=actual&&['alias','address','port','routeKind','managementAdmission'].every(k=>actual[k]===known[k])
 if(!same||fresh.sourceRevision!==prior.sourceRevision)
   return {text:'Регистрация изменилась. Обновляем список.',mismatch:true}
 return {text:'Регистрация совпадает с реестром CONTROL.',at:fresh.generatedAt,revision:fresh.sourceRevision,
  expiresAt:Math.min(prior.expiresAt,fresh.expiresAt)}
}

// Measure both request and display time against the same starting point.
// A wall-clock correction must never prolong an observation.
export function passportElapsed(ticket,wall,monotonic){
 const elapsed=monotonic-ticket.tick,delta=wall-ticket.start
 return elapsed>=0&&delta>=0&&Math.abs(delta-elapsed)<=2000?Math.max(elapsed,delta):Infinity
}
export function passportRemaining(ticket,expiresAt,wall,monotonic){
 const elapsed=passportElapsed(ticket,wall,monotonic)
 return Math.max(0,expiresAt*1000-ticket.start-elapsed)
}

// Read-only facts. The roster remains the sole source of registration and permissions.
const passportRoles=['auxiliary','backup','control','gateway','monitor','panel','shop','vpn']
const passportServices=[...passportRoles,'agent','bot','database','dns','proxy','web']
const passportTime=n=>validEpoch(n)&&n<=253402300799
const measured=n=>Number.isSafeInteger(n)&&n>0
function passportShape(obj,keys){
 const fields=keys.split(' ')
 return obj!==null&&typeof obj==='object'&&!Array.isArray(obj)&&Object.keys(obj).length===fields.length&&
  fields.every(key=>Object.prototype.hasOwnProperty.call(obj,key))
}
function passportList(items,roles=false){
 if(!Array.isArray(items)||items.length>(roles?passportRoles:passportServices).length)return false
 let previous=''
 for(const entry of items){
  if(roles&&!passportShape(entry,'purpose activeVpn'))return false
  const code=roles?entry.purpose:entry
  if(!(roles?passportRoles:passportServices).includes(code)||code<=previous)return false
  if(roles&&entry.activeVpn!==null&&(code!=='vpn'||typeof entry.activeVpn!=='boolean'))return false
  previous=code
 }
 return true
}
function passportCompleteness(row,checked,expires){
 if(!passportShape(row,'rowId surveyedAt os version cpu cores ramBytes diskBytes diskFreeBytes services containers roles')||
    !passportList(row.roles,true))return null
 const {surveyedAt,os,version,cpu,cores,ramBytes,diskBytes,diskFreeBytes,services,containers}=row
 const facts=[os,version,cpu,cores,ramBytes,diskBytes,diskFreeBytes,services,containers]
 if(surveyedAt===null)return facts.every(x=>x===null)?false:null
 if(!row.roles.length||!passportTime(surveyedAt)||surveyedAt>checked||expires>surveyedAt+120||
    facts.every(x=>x===null))return null
 if(os!==null&&!['linux','debian','ubuntu','alpine','freebsd','windows','other'].includes(os))return null
 if(version!==null&&(os===null||typeof version!=='string'||!/^[0-9]{1,5}(?:\.[0-9]{1,5}){0,2}$/.test(version)))return null
 if(cpu!==null&&!['x86_64','aarch64','arm','other'].includes(cpu))return null
 if(![cores,ramBytes,diskBytes].every(x=>x===null||measured(x)))return null
 if(diskFreeBytes!==null&&(diskBytes===null||!Number.isSafeInteger(diskFreeBytes)||
    diskFreeBytes<0||diskFreeBytes>diskBytes))return null
 if(![services,containers].every(items=>items===null||passportList(items)))return null
 return facts.every(x=>x!==null)&&row.roles.every(r=>r.purpose!=='vpn'||r.activeVpn!==null)
}
export function inspectServerPassport(value,raw,rowId,now){
 const roster=normalizeControlRoster(raw,now)
 if(!roster||!passportTime(now)||!passportShape(value,'schema view status reason checkedAt expiresAt sourceRevision items')||
    value.schema!==1||value.view!=='serverPassports'||!Array.isArray(value.items))return null
 const {status,reason,checkedAt,expiresAt,sourceRevision,items}=value
 if(status==='unavailable'){
  if(!['unavailable','stale','conflict','invalid_data'].includes(reason)||items.length||
     checkedAt!==null||expiresAt!==null||sourceRevision!==null)return null
  return {status,reason,item:null}
 }
 if(!passportTime(checkedAt)||!passportTime(expiresAt)||checkedAt>now||now>=expiresAt||
    expiresAt>checkedAt+120||sourceRevision!==roster.sourceRevision||
    items.length>129||items.length!==roster.items.length+1)return null
 const ids=new Set([roster.control.id,...roster.items.map(x=>x.id)])
 if(!ids.has(rowId))return null
 let complete=true,item=null
 for(const row of items){
  const known=passportCompleteness(row,checkedAt,expiresAt)
  if(known===null||!ids.delete(row.rowId))return null
  if(!known)complete=false
  if(row.rowId===rowId)item=row
 }
 if(ids.size||!item||status!==(complete?'ok':'partial')||reason!==(complete?'ok':'incomplete'))return null
 return {status,reason,checkedAt,expiresAt:Math.min(expiresAt,roster.expiresAt),sourceRevision,item}
}

// This endpoint describes the sole current test incident. No repair reference,
// target or server message becomes a capability or an executable request.
// A refused read has no row ID. Never attribute a global alarm to this machine.
const generalCheck={
 no_incident:'Общая проверка не нашла подтверждённой тревоги.',
 multiple_incidents:'Общая проверка нашла несколько тревог.',
 checking:'Общая проверка ещё идёт.',
 second_observation:'Общая проверка ожидает повторного наблюдения.'
}
const incidentHash=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x)
export function inspectServiceStop(reply,view,roster,rowId,now){
 const current=normalizeControlRoster(roster,now)
 if(!current||!passportTime(now)||!incidentHash(rowId)||!current.items.some(row=>row.id===rowId&&
    row.managementAdmission==='allowed'&&row.routeKind==='direct')||
    view?.sourceRevision!==current.sourceRevision||view.item?.rowId!==rowId||
    !['ok','partial'].includes(view.status)||!passportTime(view.checkedAt)||!passportTime(view.expiresAt)||
    view.checkedAt>now||view.expiresAt<=now||view.expiresAt>view.checkedAt+120||
    view.item.roles?.length!==1||view.item.roles[0]?.purpose!=='vpn'||view.item.roles[0]?.activeVpn!==true||
    !passportShape(reply,'schema view scenario status reason sources rowId sourceRevision passportAt observedAt checkedAt expiresAt repairRef canPrepare execute requiresConfirmation')||
    reply.schema!==1||reply.view!=='serviceRepairAvailability'||reply.scenario!=='vpn.start.stopped'||
    reply.execute!==false||reply.requiresConfirmation!==true||
    !Array.isArray(reply.sources)||reply.sources.length>6||reply.sources.some((x,i,a)=>
      !['diag','incident','local','neighbour','observer','panel'].includes(x)||i>0&&x<=a[i-1])||
    !Array.isArray(reply.observedAt))return null
 const {checkedAt,expiresAt,observedAt,reason}=reply
 if(reply.status==='blocked'){
  if(reply.canPrepare!==false||[reply.repairRef,checkedAt,expiresAt,reply.rowId,reply.sourceRevision,reply.passportAt].some(x=>x!==null)||
     observedAt.length||typeof reason!=='string'||!/^[a-z_]{1,48}$/.test(reason)||reason==='ready')return null
  return {message:Object.hasOwn(generalCheck,reason)?generalCheck[reason]:'Нет адресного подтверждения для этой ноды.',
    expiresAt:Math.min(now+15,view.expiresAt,current.expiresAt)}
 }
 const [first,second]=observedAt
 if(reply.status!=='available'||reason!=='ready'||reply.canPrepare!==true||reply.sources.length||
    !incidentHash(reply.repairRef)||reply.rowId!==rowId||reply.sourceRevision!==current.sourceRevision||
    observedAt.length!==2||![first,second,checkedAt,expiresAt].every(passportTime)||
    reply.passportAt!==view.checkedAt||reply.passportAt>first||expiresAt>reply.passportAt+120||
    first>=second||second>checkedAt||checkedAt>now||expiresAt<=now||expiresAt>first+60||
    view.item.containers!==null&&!view.item.containers?.includes('vpn'))return null
 return {message:'Остановка подтверждена дважды. Запуск не выполнялся.',first,second,
   expiresAt:Math.min(expiresAt,view.expiresAt,current.expiresAt)}
}
