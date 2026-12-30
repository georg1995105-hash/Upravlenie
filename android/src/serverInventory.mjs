const uuidPattern=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/
const workflowPattern=/^[0-9a-f]{32}$/
const shaPattern=/^[0-9a-f]{64}$/
const workflowId=v=>typeof v==='string'&&workflowPattern.test(v)
const revision=v=>typeof v==='string'&&shaPattern.test(v)
const text=(value,max=160)=>typeof value==='string'?value.trim().slice(0,max):''
export function normalizePanelInventory(raw){
 if(raw?.demo!==false||!Array.isArray(raw.nodes)||raw.nodes.length>256)return null
 const seen=new Set(),rows=[]
 for(const n of raw.nodes){
  if(!n||typeof n.uuid!=='string'||!uuidPattern.test(n.uuid)||seen.has(n.uuid)||!text(n.name))return null
  seen.add(n.uuid)
  rows.push({uuid:n.uuid,name:text(n.alias)||text(n.name),place:text(n.place),provider:text(n.provider),state:text(n.state,80),service:text(n.service,80)})
 }
 return rows
}
export function rosterPresentation(node,fresh){
 // Panel's node status is its own observation, not proof of VPS health.
 const state=node.state||'Нет данных'
 const service=node.state==='Онлайн'&&node.service==='запуск не подтверждён'?' · Xray не подтверждён':''
 return {status:(fresh?'Панель: ':'Последнее состояние: ')+state+service,positive:fresh&&node.state==='Онлайн'&&!service}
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
 * Current source has no endpoint-bound reachability proof or native mutation
 * capability: reject unsupported online/offline or action claims rather than
 * upgrading alias observations into live status. */
export const CONTROL_ROSTER_SOURCE='control-ssh-registry-v1'
const controlRosterLifetime=1200
const validEpoch=v=>Number.isSafeInteger(v)&&v>0
const observationKinds=new Set(['ok','failed','unknown'])
const admissionKinds=new Set(['allowed','not_admitted','unknown'])
const routeKinds=new Set(['direct','proxy_declared'])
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
export function normalizeControlRoster(raw,nowSec){
 if(raw?.schema!==1||raw.source!==CONTROL_ROSTER_SOURCE||raw.complete!==true||
    !revision(raw.sourceRevision)||!validEpoch(nowSec)||!validEpoch(raw.generatedAt)||
    !validEpoch(raw.expiresAt)||raw.generatedAt>nowSec||raw.expiresAt<=nowSec||
    raw.expiresAt-raw.generatedAt!==controlRosterLifetime||
    raw.canRegister!==false||raw.canDetach!==false||!Array.isArray(raw.items)||raw.items.length>256)return null
 const c=raw.control
 if(!c||c.id!=='CONTROL'||c.alias!=='CONTROL'||c.registered!==true||c.managementAdmission!=='self'||
    c.reachability!=='unknown'||!validObservation(c,raw.generatedAt))return null
 const ids=new Set(),aliases=new Set(['control','github-kb']),items=[]
 for(const row of raw.items){
  if(!row||!revision(row.id)||ids.has(row.id)||!literalAlias(row.alias)||aliases.has(row.alias.toLowerCase())||
     !literalIp(row.address)||!Number.isInteger(row.port)||row.port<1||row.port>65535||
     row.registered!==true||!admissionKinds.has(row.managementAdmission)||!routeKinds.has(row.routeKind)||
     row.reachability!=='unknown'||!validObservation(row,raw.generatedAt)||row.canDetach!==false)return null
  ids.add(row.id);aliases.add(row.alias.toLowerCase())
  items.push({id:row.id,alias:row.alias,address:row.address,port:row.port,registered:true,
   managementAdmission:row.managementAdmission,routeKind:row.routeKind,reachability:'unknown',
   observedStatus:row.observedStatus,observedAt:row.observedAt,canDetach:false})
 }
 return {schema:1,source:CONTROL_ROSTER_SOURCE,sourceRevision:raw.sourceRevision,generatedAt:raw.generatedAt,
  expiresAt:raw.expiresAt,complete:true,control:{id:'CONTROL',alias:'CONTROL',registered:true,
   managementAdmission:'self',reachability:'unknown',observedStatus:c.observedStatus,observedAt:c.observedAt},
  items,canRegister:false,canDetach:false}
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
