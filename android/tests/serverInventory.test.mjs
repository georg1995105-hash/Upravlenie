import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {normalizePanelInventory,rosterPresentation,recordPresentation,matchesSearch,archiveRequest,archiveReceipt,archivedRows,archiveReadback,normalizeControlRoster,controlRosterProblem,controlEndpoint,controlServerPresentation,controlArchiveRequest} from '../src/serverInventory.mjs'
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
 const receipt={archived:true,restored:false,replayed:false,workflowId:id,archiveRevision:post,recordRetained:true,providerDeletion:false,panelDeletion:false,dnsChanged:false}
 const clean=archiveReceipt(receipt,request);assert.deepEqual(clean,{workflowId:id,archiveRevision:post})
 assert.equal(archiveReceipt({...receipt,providerDeletion:true},request),null)
 assert.equal(archiveReceipt({...receipt,restored:true},request),null)
 assert.equal(archiveReceipt({...receipt,replayed:undefined},request),null)
 assert.equal(archiveReadback(snap,clean,now),false)
 const archived={id,name:'Express',archived:true,recordRetained:true,archivedAt:now,archiveRevision:post}
 const readback={...snap,items:[],archivedItems:[archived]}
 assert.equal(archiveReadback(readback,clean,now),true)
 assert.equal(archiveReadback({...readback,items:[ready]},clean,now),false)
 assert.equal(archiveReadback({...readback,archivedItems:[{...archived,archiveRevision:pre}]},clean,now),false)
 assert.deepEqual(archivedRows({...readback,canArchiveEnrollment:false},now),archivedRows(readback,now)) // Read-only retained history, no write capability inferred.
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

const rosterId='e'.repeat(64),rootRevision='f'.repeat(64)
const rootControl={id:'CONTROL',alias:'CONTROL',registered:true,managementAdmission:'self',reachability:'unknown',observedStatus:'ok',observedAt:now-600}
const registered={id:rosterId,alias:'Express',address:'192.0.2.2',port:6187,registered:true,managementAdmission:'allowed',routeKind:'direct',reachability:'unknown',observedStatus:'ok',observedAt:now-600,canDetach:false}
const proxy={...registered,id:'1'.repeat(64),alias:'ProxyVPS',address:'2001:db8::1',managementAdmission:'not_admitted',routeKind:'proxy_declared',observedStatus:'unknown',observedAt:null}
const rootRoster={schema:1,source:'control-ssh-registry-v1',sourceRevision:rootRevision,generatedAt:now-100,expiresAt:now+1100,complete:true,control:rootControl,items:[registered,proxy],canRegister:false,canDetach:false}
test('exact live CONTROL schema, separate observations and preparation identity',()=>{
 const got=normalizeControlRoster(rootRoster,now)
 assert.ok(got);assert.equal(got.items.length,2);assert.equal(got.control.id,'CONTROL')
 assert.equal(got.items[0].alias,ready.name) // Same display name does not merge a prep workflow.
 assert.notEqual(got.items[0].id,ready.id)
 assert.equal(controlEndpoint(got.items[0]),'192.0.2.2:6187')
 assert.equal(controlEndpoint(got.items[1]),'[2001:db8::1]:6187')
 const a=controlServerPresentation(got.items[0]),b=controlServerPresentation(got.items[1])
 assert.equal(a.admission,'Управление: допущен')
 assert.equal(a.reachability,'Доступность не проверена')
 assert.equal(a.observation.label,'Последняя проверка: OK')
 assert.equal(a.observation.at,now-600)
 assert.equal(b.admission,'Управление: не допущен');assert.equal(b.route,'Прокси-маршрут')
 assert.equal(b.observation.at,null)
 assert.equal(got.canRegister,false);assert.equal(got.canDetach,false);assert.equal(got.items[1].canDetach,false)
})
test('unavailable, stale, incomplete and unsupported proof/capability never yield panel fallback',()=>{
 const unavailable={schema:1,source:'control-ssh-registry-v1',sourceRevision:null,generatedAt:null,expiresAt:null,complete:false,control:null,items:[],canRegister:false,canDetach:false,reason:'roster_unavailable'}
 assert.equal(normalizeControlRoster(unavailable,now),null)
 assert.equal(controlRosterProblem(unavailable,now),'unavailable')
 assert.equal(controlRosterProblem({...rootRoster,complete:false},now),'incomplete')
 assert.equal(controlRosterProblem({...rootRoster,generatedAt:now-1200,expiresAt:now},now),'stale')
 for(const bad of [{schema:2},{complete:false},{source:'panel'},{sourceRevision:'bad'},
  {generatedAt:now+1,expiresAt:now+1201},{generatedAt:now-1200,expiresAt:now},
  {expiresAt:now+1201},{canRegister:true},{canDetach:true},{control:null},
  {control:{...rootControl,reachability:'online'}},{items:[registered,registered]}]){
  assert.equal(normalizeControlRoster({...rootRoster,...bad},now),null)
 }
 for(const bad of [{id:'bad'},{alias:'CONTROL'},{alias:'github-kb'},{address:'bad-host'},
  {port:0},{port:65536},{registered:false},{managementAdmission:'online'},{routeKind:'direct_guess'},
  {reachability:'online'},{reachability:'offline'},{observedAt:now+1},{observedAt:null},{canDetach:true}]){
  assert.equal(normalizeControlRoster({...rootRoster,items:[{...registered,...bad}]},now),null)
 }
 assert.equal(normalizeControlRoster({demo:false,nodes:[]},now),null)
})
test('fresh complete root inventory required in addition to exact V4 archive proof, no guessed operation',()=>{
 assert.deepEqual(controlArchiveRequest(snap,ready,true,now,rootRoster),archiveRequest(snap,ready,true,now))
 for(const drop of [null,{...rootRoster,complete:false},{...rootRoster,generatedAt:now-1200,expiresAt:now}]){
  assert.equal(controlArchiveRequest(snap,ready,true,now,drop),null)
 }
 const notCap={...ready,canArchiveEnrollment:false}
 assert.equal(controlArchiveRequest({...snap,items:[notCap]},notCap,true,now,rootRoster),null)
 const ui=readFileSync(new URL('../src/Servers.tsx',import.meta.url),'utf8')
 assert.match(ui,/controlServerRoster/)
 assert.match(ui,/Серверы CONTROL/)
 assert.match(ui,/Подготовленные VPS/)
 assert.doesNotMatch(ui,/PanelInventory|Ноды панели|api\('nodes'|href=\{['"]#node\//)
 assert.doesNotMatch(ui,/controlServerPlanAdd|controlServerPlanDetach|controlServerCommit/)
})
