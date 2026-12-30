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
 if(!receipt||!request||receipt.archived!==true||receipt.workflowId!==request.workflowId||
    !revision(receipt.archiveRevision)||receipt.recordRetained!==true||
    receipt.providerDeletion!==false||receipt.panelDeletion!==false||receipt.dnsChanged!==false)return null
 return {workflowId:receipt.workflowId,archiveRevision:receipt.archiveRevision}
}
export function archivedRows(snapshot,nowSec){
 if(snapshot?.enabled!==true||snapshot.canArchiveEnrollment!==true||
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
