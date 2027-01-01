import {archiveRequest,archivedRows,archiveReadback} from './serverInventory.mjs'
const key=x=>typeof x==='string'&&/^[a-f0-9]{32}$/.test(x)
const revision=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x)
const conflictFree=row=>row?.archiveConflict===undefined||row.archiveConflict===false

// Hash only the immutable identity used by the enrollment list. Proofs,
// bootstrap commands, logs, detailed steps and temporary grants are excluded.
export function archiveIdentity(x){
 const fixed=['id','name','ip','currentPort','newPort','port','updatedAt','mode','state','stage',
  'reason','rebootRequired','fingerprint','candidateFingerprint','serverId','linked','linkedActive','nodeUuid']
 const pair=(o,k)=>o?.[k]===undefined?[]:[o[k]]
 const a=[...fixed.map(k=>pair(x,k)),...['uuid','state','reason'].map(k=>pair(x.node,k))]
 if(!key(x.id)||x.mode!=='safe'||x.state!=='ready'||a.some(([v])=>v!=null&&
   typeof v!=='boolean'&&typeof v!=='string'&&!Number.isSafeInteger(v)))throw Error('archive_identity')
 return JSON.stringify(a)
}

function parse(raw){
 const x=JSON.parse(raw)
 if(!x||Object.keys(x).length!==7||!key(x.id)||!key(x.tag)||!revision(x.identity)||
  !revision(x.expectedRevision)||!(x.receipt===''||revision(x.receipt))||
  !Number.isSafeInteger(x.attemptedAt)||!Number.isSafeInteger(x.expiresAt)||x.attemptedAt<=0||
  x.expiresAt<=x.attemptedAt||x.expiresAt-x.attemptedAt>120)throw Error('archive_record')
 return {id:x.id,tag:x.tag,row:null,attemptedAt:x.attemptedAt,expiresAt:x.expiresAt,
    expectedRevision:x.expectedRevision,settled:true,
    receipt:x.receipt?{workflowId:x.id,archiveRevision:x.receipt}:null}
}

export function loadArchive(device){
 if(!device?.archivePending)return new Map()
 try{
  const raw=device.archivePending()
  if(raw==='')return new Map()
  const item=parse(raw)
  return new Map([[item.id,item]])
 }catch{return null}
}
export function armArchive(device,row,request){
 const item=parse(device.armArchive(row.id,request.expectedRevision,request.proofHash,
     archiveIdentity(row),row.archiveProofExpiresAt))
 if(item.id!==request.workflowId||item.expectedRevision!==request.expectedRevision||item.receipt||
    item.expiresAt!==row.archiveProofExpiresAt)throw Error('archive_mismatch')
 return {...item,row,settled:false}
}

export function resolveArchive(device,status,pending,now,readStarted=null){
 if(!pending?.settled||!Number.isSafeInteger(now)||now<pending.attemptedAt||
    status?.enabled!==true||!Array.isArray(status.items))return ''
 const rows=archivedRows(status,now)
 if(!rows)return ''
 const id=pending.id
 const markers=status.archivedItems.filter(row=>row.id===id)
 const active=status.items.filter(row=>row.id===id)
 const same=row=>{
  try{return conflictFree(row)&&device.matchesArchive(pending.tag,archiveIdentity(row))===true}
  catch{return false}
 }
 if(!active.length&&markers.length===1){
  const m=markers[0]
  if(!same(m)||m.archivedAt<pending.attemptedAt||!rows.some(r=>r.id===id&&r.archiveRevision===m.archiveRevision))return ''
  if(pending.receipt&&!archiveReadback(status,pending.receipt,now))return ''
  return 'archived'
 }
 // A still-valid POST may arrive after an active-list read. Only an expired
 // grant and a new explicit action can be considered after a lost response.
 if(!pending.receipt&&Number.isSafeInteger(readStarted)&&readStarted>pending.expiresAt&&readStarted<=now&&
    markers.length===0&&active.length===1&&same(active[0])&&
    Number.isSafeInteger(active[0].archiveProofExpiresAt)&&active[0].archiveProofExpiresAt-120>pending.expiresAt){
  const req=archiveRequest(status,active[0],true,now)
  if(req?.expectedRevision===pending.expectedRevision&&req.workflowId===id)return 'active'
 }
 return ''
}
