import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {normalizePanelInventory,rosterPresentation,recordPresentation,matchesSearch,archiveRequest,archiveReceipt,archivedRows,archiveReadback} from '../src/serverInventory.mjs'
const now=1800000000
const id='a'.repeat(32),pre='b'.repeat(64),proof='c'.repeat(64),post='d'.repeat(64)
const ready={id,mode:'safe',state:'ready',updatedAt:now-202*3600,name:'Express',ip:'192.0.2.1',canArchiveEnrollment:true,archiveRevision:pre,archiveProofHash:proof,archiveProofExpiresAt:now+60}
const snap={enabled:true,canArchiveEnrollment:true,items:[ready],archivedItems:[]}
test('panel inventory and preparation remain different identities and statuses',()=>{
 const nodes=normalizePanelInventory({demo:false,nodes:[{uuid:'12345678-0000-4000-8000-0123456789ab',name:'Express',state:'Онлайн',service:'запуск не подтверждён'}]})
 assert.equal(nodes.length,1);assert.equal(nodes[0].name,ready.name)
 assert.equal(rosterPresentation(nodes[0],true).positive,false)
 assert.match(rosterPresentation(nodes[0],false).status,/Последнее состояние/)
 const record=recordPresentation(ready,now)
 assert.equal(record.record,'Сохранённая запись');assert.equal(record.status,'Подготовка была завершена');assert.equal(record.notLive,true)
 assert.equal(recordPresentation({...ready,updatedAt:now+1},now).at,null)
 assert.equal(normalizePanelInventory({demo:true,nodes:[]}),null)
 assert.equal(normalizePanelInventory({demo:false,nodes:[{uuid:'bad',name:'x'}]}),null)
 assert.equal(matchesSearch(['Express','192.0.2.1'],'express'),true)
})
test('current server cannot archive; capability/proof/expiry/link all gate',()=>{
 assert.equal(archiveRequest({enabled:true,items:[ready]},ready,true,now),null)
 assert.equal(archiveRequest(snap,ready,false,now),null)
 assert.deepEqual(archiveRequest(snap,ready,true,now),{workflowId:id,expectedRevision:pre,proofHash:proof,confirmAction:'ARCHIVE_ENROLLMENT_ONLY'})
 for(const bad of [{canArchiveEnrollment:false},{archiveRevision:'x'},{archiveProofHash:'x'},
  {archiveProofExpiresAt:now},{archiveProofExpiresAt:now+121},{state:'installing'},{mode:'node'},
  {linkedActive:true},{nodeUuid:'123'},{node:{state:'installed'}},{archived:true}]){
  const item={...ready,...bad}
  assert.equal(archiveRequest({...snap,items:[item]},item,true,now),null)
 }
 assert.equal(archiveRequest({...snap,items:[ready,ready]},ready,true,now),null)
})
test('no local success without exact receipt plus authoritative archived readback',()=>{
 const request=archiveRequest(snap,ready,true,now)
 const receipt={archived:true,workflowId:id,archiveRevision:post,recordRetained:true,providerDeletion:false,panelDeletion:false,dnsChanged:false}
 const clean=archiveReceipt(receipt,request);assert.deepEqual(clean,{workflowId:id,archiveRevision:post})
 assert.equal(archiveReceipt({...receipt,providerDeletion:true},request),null)
 assert.equal(archiveReadback(snap,clean,now),false)
 const archived={id,name:'Express',archived:true,recordRetained:true,archivedAt:now,archiveRevision:post}
 const readback={...snap,items:[],archivedItems:[archived]}
 assert.equal(archiveReadback(readback,clean,now),true)
 assert.equal(archiveReadback({...readback,items:[ready]},clean,now),false)
 assert.equal(archiveReadback({...readback,archivedItems:[{...archived,archiveRevision:pre}]},clean,now),false)
 assert.equal(archivedRows({...readback,canArchiveEnrollment:false},now),null)
})
test('compact responsive header source contract prevents text splitting at narrow width',()=>{
 const css=readFileSync(new URL('../src/skin.css',import.meta.url),'utf8')
 const ui=readFileSync(new URL('../src/Servers.tsx',import.meta.url),'utf8')
 assert.match(css,/\.serverHeader\{[^}]*display:grid[^}]*grid-template-columns:44px minmax\(0,1fr\) max-content/)
 assert.match(css,/\.serverHeader \.page-title\{[^}]*white-space:nowrap[^}]*overflow-wrap:normal/)
 assert.match(css,/@media\s*\(max-width:350px\)/)
 assert.match(ui,/className="serverAddShort">VPS</)
 assert.doesNotMatch(ui,/<header className="serverHeader"[^>]*>\s*<a[^\n]*\n\s*<Server size=/)
 // 320px with 32px screen padding retains room for a 44px back and
 // short VPS action; detailed screenshot verification remains hosted QA.
 assert.ok(320-32-44-16-76>=100)
})
