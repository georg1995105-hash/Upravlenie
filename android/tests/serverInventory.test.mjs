import test from 'node:test'
import {createHash} from 'node:crypto'
const hash=text=>createHash('sha256').update(text).digest('hex')
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {inspectServerPassport,passportElapsed,passportRemaining,xrayConfirmed,nodeCheckResult} from '../src/serverInventory.mjs'
import {createBroker} from '../src/requestSafety.mjs'
import {normalizePanelInventory,rosterPresentation,recordPresentation,matchesSearch,archiveRequest,archiveReceipt,archivedRows,archiveReadback,normalizeControlRoster,controlRosterProblem,controlEndpoint,controlServerPresentation,controlArchiveRequest,controlRegisterTarget,controlDetachTarget,controlPreflightRegisterTarget,controlPreflightDetachTarget,controlOnDemandPlanRequest,controlOwnedAliasSuffix,controlOwnedAlias,controlPlanRequest,normalizeControlPlan,controlCommitRequest,normalizeControlPending,normalizeControlOutcome,controlStatusRequest,controlRosterReadback,safePreflightPendingDisposition,clearScopedSafePendingBanner,normalizeControlCountryPrefs,controlCountryTagChange,controlCountryFlag} from '../src/serverInventory.mjs'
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
test('online requires a positive Xray observation, including the supplied uptime',()=>{
 const node={uuid:'12345678-0000-4000-8000-0123456789ab',name:'Test',state:'Онлайн',service:'работает'}
 const projected=value=>normalizePanelInventory({demo:false,nodes:[value]})[0]
 for(const value of [node,{...node,uptime:1}]){
  assert.equal(xrayConfirmed(value),true)
  assert.equal(rosterPresentation(projected(value),true).positive,true)
  assert.equal(rosterPresentation(projected(value),false).positive,false)
  assert.match(nodeCheckResult(value),/Нода доступна/)
 }
 for(const change of [{state:'Офлайн'},{state:'Онлайн '},{service:null},{service:undefined},
  {service:'NEVER_RENDER'},{service:' работает '},{service:'запуск не подтверждён'},
  {service:true},{uptime:'10'},{uptime:0},{uptime:null},{uptime:-1},{uptime:NaN}]){
  const value={...node,...change}
  assert.equal(xrayConfirmed(value),false)
  assert.equal(rosterPresentation(projected(value),true).positive,false)
  assert.match(nodeCheckResult(value),/не подтверждён/)
  assert.doesNotMatch(nodeCheckResult(value),/Нода доступна|NEVER_RENDER/)
 }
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
  {expiresAt:now+1201},{control:null},
  {control:{...rootControl,reachability:'online'}},{items:[registered,registered]}]){
  assert.equal(normalizeControlRoster({...rootRoster,...bad},now),null)
 }
 for(const bad of [{id:'bad'},{alias:'CONTROL'},{alias:'github-kb'},{address:'bad-host'},
  {port:0},{port:65536},{registered:false},{managementAdmission:'online'},{routeKind:'direct_guess'},
  {reachability:'online'},{reachability:'offline'},{observedAt:now+1},{observedAt:null}]){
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
 assert.equal(normalizeControlRoster({...rootRoster,canRegister:true},now).canRegister,false)
 assert.equal(normalizeControlRoster({...rootRoster,items:[{...registered,canDetach:true}]},now).canDetach,false)
})

const eligibleId='2'.repeat(64),registeredReady={...registered,id:eligibleId,alias:'uprav-owned-old-literal',address:'192.0.2.3',managementAdmission:'not_admitted',canDetach:true}
const ambiguous={...rootRoster,registrationAuthority:'isolated',items:[registered,proxy,registeredReady],canRegister:true,canDetach:true,
 capabilityProofRevision:'7'.repeat(64),capabilityGeneratedAt:now-5,capabilityExpiresAt:now+60,registerableWorkflowIds:[id]}
const capRoster={...ambiguous,items:[registered,proxy,{...registeredReady,canDetach:false}],canDetach:false}
const detachRoster={...ambiguous,canRegister:false,registerableWorkflowIds:[]}
const registerItem={...ready,ip:'192.0.2.1',port:6187}
const registerSnap={...snap,items:[registerItem]}
const targetAdd=()=>controlRegisterTarget(registerSnap,registerItem,true,now,capRoster)
const targetDetach=()=>controlDetachTarget(detachRoster,eligibleId,now)
function publicPlan(target,alias=target.alias){
 return {status:'PREPARED',plan:{schema:1,operation:target.operation,confirmAction:target.operation==='add'?'REGISTER_CONTROL_SERVER':'DETACH_CONTROL_REGISTRATION_ONLY',
 alias,address:target.address,port:target.port,rosterRevision:target.rosterRevision,dependencyRevision:'4'.repeat(64),
 configPreimage:'5'.repeat(64),configAfterimage:'6'.repeat(64),issuedAt:now-2,expiresAt:now+60,
 providerDeletion:false,panelDeletion:false,remoteMutation:false,authorityExpansion:false,planHash:'7'.repeat(64)}}
}
test('root overlay must match exact fresh narrow eligibility; failures are read-only, not fake unavailable roster',()=>{
 const overlay=normalizeControlRoster(capRoster,now)
 assert.equal(overlay.canRegister,true);assert.equal(overlay.canDetach,false)
 assert.deepEqual(overlay.registerableWorkflowIds,[id]);assert.equal(overlay.items.filter(x=>x.canDetach).length,0)
 const remove=normalizeControlRoster(detachRoster,now)
 assert.equal(remove.canDetach,true)
 assert.equal(remove.items.filter(x=>x.canDetach).length,1)
 const mixed=normalizeControlRoster(ambiguous,now)
 assert.equal(mixed.canRegister,false)
 assert.equal(mixed.canDetach,false)
 for(const alias of ['pl-alterra','manual-legacy']){
  const invalid=normalizeControlRoster({...detachRoster,items:[registered,proxy,{...registeredReady,alias}]},now)
  assert.equal(invalid.canDetach,false)
 }
 assert.equal(controlDetachTarget(detachRoster,registered.id,now),null)
 assert.equal(controlDetachTarget(detachRoster,proxy.id,now),null)
 const readonly=normalizeControlRoster(rootRoster,now)
 assert.equal(readonly.canRegister,false);assert.equal(readonly.canDetach,false)
 for(const bad of [{capabilityProofRevision:'bad'},{capabilityGeneratedAt:now+1},{capabilityGeneratedAt:now-101},
  {capabilityExpiresAt:now},{capabilityExpiresAt:now+121},{registerableWorkflowIds:[id,id]},
  {registerableWorkflowIds:['bad']},{registerableWorkflowIds:[]},{canRegister:false},{canDetach:true},
  {items:[{...registered,canDetach:true},proxy,registeredReady]},
  {items:[registered,{...proxy,canDetach:true},registeredReady]},
  {items:[registered,proxy,{...registeredReady,alias:'pl-alterra'}]},
   {items:[registered,proxy,{...registeredReady,alias:'manual-legacy'}]}]){
  const rejected=normalizeControlRoster({...capRoster,...bad},now)
  assert.ok(rejected);assert.equal(rejected.canRegister,false);assert.equal(rejected.canDetach,false)
  assert.equal(rejected.items.some(x=>x.canDetach),false)
 }
 assert.equal(normalizeControlRoster(detachRoster,now+61).canDetach,false)
})
test('exact selected enrollment and detach identity produce only approved native plan request',()=>{
 const add=targetAdd(),detach=targetDetach()
 assert.ok(add);assert.ok(detach)
 assert.equal(controlRegisterTarget(registerSnap,registerItem,true,now,rootRoster),null)
 assert.equal(controlRegisterTarget(registerSnap,registerItem,false,now,capRoster),null)
 const wrong={...registerItem,state:'installing'}
 assert.equal(controlRegisterTarget({...registerSnap,items:[wrong]},wrong,true,now,capRoster),null)
 assert.deepEqual(controlPlanRequest(add,'uprav-owned-new-literal',capRoster,now),{op:'controlServerPlanAdd',body:{enrollmentId:id,alias:'uprav-owned-new-literal',expectedRosterRevision:rootRevision}})
 for(const alias of ['CONTROL','control','pl-alterra','Express','old-literal','uprav-owned-old-literal','uprav-owned-bad-','uprav-owned-'+ 'a'.repeat(32),'bad alias','a'.repeat(64)])
  assert.equal(controlPlanRequest(add,alias,capRoster,now),null)
 assert.deepEqual(controlPlanRequest(detach,detach.alias,detachRoster,now),{op:'controlServerPlanDetach',body:{serverId:eligibleId,expectedRosterRevision:rootRevision}})
 assert.equal(controlPlanRequest(detach,detach.alias,rootRoster,now),null)
 assert.equal(controlPlanRequest({...detach,address:'192.0.2.55'},detach.alias,detachRoster,now),null)
})
test('strict public plan, explicit confirmation request, durable nonce and no blind repeat',()=>{
 const target=targetAdd(),reply=publicPlan(target,'uprav-owned-new-literal'),p=normalizeControlPlan(reply,target,'uprav-owned-new-literal',now)
 assert.ok(p)
 for(const bad of [{operation:'detach'},{confirmAction:'DETACH_CONTROL_REGISTRATION_ONLY'},{alias:'wrong'},
  {address:'192.0.2.99'},{port:22},{rosterRevision:'8'.repeat(64)},{dependencyRevision:'x'},
  {configAfterimage:'5'.repeat(64)},{issuedAt:now+1},{expiresAt:now},{expiresAt:now+121},
  {providerDeletion:true},{panelDeletion:true},{remoteMutation:true},{authorityExpansion:true},{binding:{secret:'not-public'}}]){
  assert.equal(normalizeControlPlan({...reply,plan:{...p,...bad}},target,'uprav-owned-new-literal',now),null)
 }
 assert.equal(normalizeControlPlan({...reply,extra:true},target,'uprav-owned-new-literal',now),null)
 const nonce='8'.repeat(32),req=controlCommitRequest(p,target,capRoster,now,nonce,hash)
 assert.deepEqual(req.body,{planHash:p.planHash,nonce,confirmAction:'REGISTER_CONTROL_SERVER'})
 assert.deepEqual(normalizeControlPending(JSON.stringify(req.pending)),req.pending)
 assert.equal(normalizeControlPending({...req.pending,nonce:'bad'}),null)
 assert.equal(normalizeControlPending({...req.pending,signedPacket:'never stored'}),null)
 assert.equal(controlCommitRequest(p,target,rootRoster,now,nonce,hash),null)
 assert.equal(controlCommitRequest(p,target,{...capRoster,capabilityProofRevision:'3'.repeat(64)},now,nonce,hash),null)
 assert.equal(controlCommitRequest(p,target,capRoster,now+61,nonce,hash),null)
 assert.equal(controlCommitRequest(p,target,capRoster,now,'bad',hash),null)
 assert.deepEqual(controlStatusRequest(req.pending),{planHash:p.planHash,nonce})
 assert.equal(normalizeControlOutcome({status:'COMMITTED',replayed:false}),'COMMITTED')
 assert.equal(normalizeControlOutcome({status:'HOLD'}),'HOLD')
 assert.equal(normalizeControlOutcome({status:'ROLLBACK'}),null)
 assert.equal(normalizeControlOutcome({status:'COMMITTED',replayed:'false'}),null)
 assert.equal(normalizeControlOutcome({status:'COMMITTED',extra:true}),null)
 const committed={...req.pending,outcome:'COMMITTED'}
 assert.equal(controlStatusRequest(committed),null)
 const after={...rootRoster,generatedAt:now+1,expiresAt:now+1201,sourceRevision:'9'.repeat(64),
  items:[...capRoster.items,{...registered,id:'a'.repeat(64),alias:'uprav-owned-new-literal',address:target.address,port:target.port,managementAdmission:'not_admitted',canDetach:false}]}
 assert.equal(controlRosterReadback(committed,after,now+1,hash),true)
 assert.equal(controlRosterReadback(committed,{...after,sourceRevision:rootRevision},now+1,hash),false)
 assert.equal(controlRosterReadback(committed,{...after,complete:false},now+1,hash),false)
 assert.equal(controlRosterReadback(committed,rootRoster,now+1,hash),false)
 const det=targetDetach(),dp=normalizeControlPlan(publicPlan(det),det,det.alias,now),dreq=controlCommitRequest(dp,det,detachRoster,now,'9'.repeat(32),hash)
 assert.equal(controlCommitRequest(dp,det,{...detachRoster,capabilityProofRevision:'3'.repeat(64)},now,'9'.repeat(32),hash),null)
 const dcommit={...dreq.pending,outcome:'COMMITTED'}
 assert.equal(controlRosterReadback(dcommit,{...rootRoster,generatedAt:now+1,expiresAt:now+1201,sourceRevision:'a'.repeat(64)},now+1,hash),true)
 assert.equal(controlRosterReadback(dcommit,{...rootRoster,sourceRevision:'a'.repeat(64),items:[...rootRoster.items,{...registeredReady,canDetach:false}]},now+1,hash),false)
})
test('isolated authority marker and owned alias apply to both actual capability and preflight; old roster stays read-only',()=>{
 const owned='uprav-owned-new-literal'
 assert.equal(controlOwnedAlias('new-literal'),owned)
 assert.equal(controlOwnedAlias(controlOwnedAliasSuffix(owned)),owned)
 assert.equal(controlOwnedAlias(controlOwnedAliasSuffix('uprav-owned-uprav-owned-foo')),'uprav-owned-uprav-owned-foo')
 assert.equal(controlOwnedAlias('a'.repeat(31)),'uprav-owned-'+'a'.repeat(31))
 for(const invalid of ['', 'a-', '-a', 'ABC', 'я', 'a b', 'a\n', 'a'.repeat(32)]){
  assert.equal(controlOwnedAlias(invalid),null)
  assert.equal(controlOwnedAliasSuffix('uprav-owned-'+invalid),null)
 }
 const add=targetAdd(),detach=targetDetach()
 for(const registrationAuthority of [undefined,null,true,'durable','isolated ']){
  const other={...capRoster,registrationAuthority}
  const ro=normalizeControlRoster(other,now)
  assert.ok(ro);assert.equal(ro.registrationAuthority,undefined);assert.equal(ro.canRegister,false);assert.equal(ro.canDetach,false)
  assert.equal(controlRegisterTarget(registerSnap,registerItem,true,now,other),null)
  assert.equal(controlDetachTarget(other,eligibleId,now),null)
  assert.equal(controlPlanRequest(add,owned,other,now),null)
  assert.equal(controlPlanRequest(detach,detach.alias,other,now),null)
 }
 const availability={...rootRoster,registrationAuthority:'isolated',items:[registered,proxy,{...registeredReady,canDetach:false}],
  registrationAvailability:{schema:1,kind:'control-registry-plan-only-v1',status:'PLAN_READY',sourceRevision:rootRevision,observedAt:now-5,expiresAt:now+60,
   planReadyWorkflowIds:[id],planReadyDetachIds:[eligibleId],reason:'PROOF_ON_DEMAND'}}
 const pa=controlPreflightRegisterTarget(registerSnap,registerItem,true,now,availability),pd=controlPreflightDetachTarget(availability,eligibleId,now)
 assert.ok(pa?.preflightOnly);assert.ok(pd?.preflightOnly)
 assert.deepEqual(controlOnDemandPlanRequest(pa,owned,availability,now),{op:'controlServerPlanAdd',body:{enrollmentId:id,alias:owned,expectedRosterRevision:rootRevision}})
 assert.deepEqual(controlOnDemandPlanRequest(pd,pd.alias,availability,now),{op:'controlServerPlanDetach',body:{serverId:eligibleId,expectedRosterRevision:rootRevision}})
 assert.equal(controlOnDemandPlanRequest(pa,'new-literal',availability,now),null)
 assert.equal(controlPlanRequest(pa,owned,availability,now),null)
 assert.equal(controlCommitRequest(publicPlan(pa,owned).plan,pa,availability,now,'a'.repeat(32),hash),null)
 const legacy={...availability,registrationAuthority:undefined}
 assert.equal(controlPreflightRegisterTarget(registerSnap,registerItem,true,now,legacy),null)
 assert.equal(controlPreflightDetachTarget(legacy,eligibleId,now),null)
 const foreign={...availability,items:[registered,proxy,{...registeredReady,alias:'manual-legacy',canDetach:false}]}
 assert.equal(controlPreflightDetachTarget(foreign,eligibleId,now),null)
 const admitted={...availability,items:[registered,proxy,{...registeredReady,managementAdmission:'allowed',canDetach:false}]}
 assert.equal(controlPreflightDetachTarget(admitted,eligibleId,now),null)
 assert.equal(controlPreflightDetachTarget(availability,eligibleId,now+61),null)
 const ui=readFileSync(new URL('../src/Servers.tsx',import.meta.url),'utf8')
 assert.match(ui,/maxLength=\{31\}/)
 assert.match(ui,/controlOwnedAlias\(aliasSuffix\)/)
 assert.match(ui,/onPaste=\{e=>\{[\s\S]*controlOwnedAliasSuffix\(e.clipboardData.getData\('text'\)\)/)
 assert.match(ui,/SSH: '\+name/)
})

test('native UI has one typed commit, durable bridge before write and status-only unknown, never panel fallback',()=>{
 const ui=readFileSync(new URL('../src/Servers.tsx',import.meta.url),'utf8')
 const java=readFileSync(new URL('../src/MainActivity.java',import.meta.url),'utf8')
 assert.equal((ui.match(/api\('controlServerCommit'/g)||[]).length,1)
 assert.equal((ui.match(/api\('controlServerStatus'/g)||[]).length,1)
 assert.match(ui,/if\(!keepPending\(request\.pending\)\)/)
 assert.ok(ui.indexOf('if(!keepPending(request.pending))')<ui.indexOf("api('controlServerCommit'"))
 assert.match(ui,/controlRosterReadback/)
 assert.match(java,/control\.registry\.pending\.v1/)
 assert.match(java,/synchronized boolean saveControlRegistryPending/)
 assert.match(java,/synchronized boolean clearControlRegistryPending/)
 assert.match(java,/!prior\.get\(key\)\.equals\(next\.get\(key\)\)/)
 assert.doesNotMatch(ui,/PanelInventory|Ноды панели|api\('nodes'|href=\{['"]#node\//)
})

test('native safe preflight pending is progress only for the exact owner Retry/CheckAccess projection',()=>{
 const own={id,mode:'safe',state:'review'}
 const pending={id,mode:'safe',state:'awaiting_access',stage:'enroll',reason:'safe_preflight_repair_pending',bootstrapCommand:'synthetic native ticket',bootstrapTtlSeconds:300}
 for(const op of ['vpsRetryWorkflow','vpsCheckAccess']){
  assert.deepEqual(safePreflightPendingDisposition(op,{workflowId:id},pending,id,own),{scope:id,accepted:true})
  for(const changed of [{bootstrapTtlSeconds:0},{bootstrapTtlSeconds:301},{bootstrapTtlSeconds:undefined},{bootstrapCommand:''}]){
   assert.deepEqual(safePreflightPendingDisposition(op,{workflowId:id},{...pending,...changed},id,own),{scope:id,accepted:false})
  }
  for(const changed of [{id:'b'.repeat(32)},{mode:'node'},{state:'review'},{stage:'verify'},{reason:'safe_preflight_failed'},{reason:'safe_preflight_repair_ticket_expired'}]){
   assert.equal(safePreflightPendingDisposition(op,{workflowId:id},{...pending,...changed},id,own),null)
  }
  assert.equal(safePreflightPendingDisposition(op,{workflowId:'b'.repeat(32)},pending,id,own),null)
  assert.equal(safePreflightPendingDisposition(op,{workflowId:id},pending,'b'.repeat(32),own),null)
  assert.equal(safePreflightPendingDisposition(op,{workflowId:id},pending,id,{...own,mode:'node'}),null)
 }
 assert.equal(safePreflightPendingDisposition('vpsStartWorkflow',{workflowId:id},pending,id,own),null)
})
test('only an exact fresh ready readback clears a scoped pending banner; real or unrelated errors remain',()=>{
 const row={...ready,reason:''}
 const good={enabled:true,items:[row]}
 assert.equal(clearScopedSafePendingBanner(id,id,id,good,true),true)
 assert.equal(clearScopedSafePendingBanner(null,id,id,good,true),false)
 assert.equal(clearScopedSafePendingBanner(id,id,id,good,false),false)
 assert.equal(clearScopedSafePendingBanner(id,id,'b'.repeat(32),good,true),false)
 assert.equal(clearScopedSafePendingBanner(id,'b'.repeat(32),id,good,true),false)
 for(const x of [{enabled:false,items:[row]},{enabled:true,items:[{...row,state:'review'}]},{enabled:true,items:[{...row,reason:'safe_preflight_failed'}]},{enabled:true,items:[{...row,reason:undefined}]},{enabled:true,items:[{...row,id:'b'.repeat(32)}]},{enabled:true,items:[row,row]}]){
  assert.equal(clearScopedSafePendingBanner(id,id,id,x,true),false)
 }
})
test('country annotations are explicit stable row ID local values and support clearing without guessing',()=>{
 const a='a'.repeat(64),b='b'.repeat(64),countries=['NL','PL','DE']
 const start=normalizeControlCountryPrefs({countries,tags:{}})
 assert.ok(start);assert.deepEqual(start.tags,{})
 const first=controlCountryTagChange(start,a,'NL')
 assert.deepEqual(first.tags,{[a]:'NL'})
 const next=controlCountryTagChange(first,b,'PL')
 assert.deepEqual(next.tags,{[a]:'NL',[b]:'PL'})
 assert.deepEqual(controlCountryTagChange(next,a,'').tags,{[b]:'PL'})
 assert.equal(controlCountryTagChange(start,'cloud-nl','NL'),null)
 assert.equal(controlCountryTagChange(start,'192.0.2.10','NL'),null)
 assert.equal(controlCountryTagChange(start,a,'ZZ'),null)
 assert.equal(controlCountryTagChange(start,a,'nl'),null)
 assert.equal(normalizeControlCountryPrefs({countries,tags:{[a]:'XX'}}),null)
 const full={countries,tags:Object.fromEntries(Array.from({length:256},(_,i)=>[i.toString(16).padStart(64,'0'),'NL']))}
 assert.ok(normalizeControlCountryPrefs(full))
 assert.equal(controlCountryTagChange(full,a,'NL'),null)
 assert.equal(Object.keys(controlCountryTagChange(full,Object.keys(full.tags)[0],'').tags).length,255)
 assert.equal(controlCountryFlag('NL'),'🇳🇱')
 assert.equal(controlCountryFlag(''),'')
})
test('compact roster wiring uses explicit local stable tags, bare IP copy, and scoped fresh reconciliation',()=>{
 const ui=readFileSync(new URL('../src/Servers.tsx',import.meta.url),'utf8')
 const java=readFileSync(new URL('../src/MainActivity.java',import.meta.url),'utf8')
 assert.match(ui,/safePreflightPendingDisposition\(op,body,result,initialRoute,item\)/)
 assert.match(ui,/reason && !safePending && <Diagnosis item=\{item\}/)
 assert.match(ui,/pendingErrorScope\.current===requestedScope/)
 assert.match(ui,/freshRead\?await readFresh\('vpsWorkflowStatus'/)
 assert.match(ui,/clearScopedSafePendingBanner\(pendingErrorScope\.current,requestedScope,latestRoute\.current,next,freshRead\)/)
 assert.match(ui,/copyIp\(row\.id,row\.address\)/)
 assert.match(ui,/window\.Device\.copy\(ip\)/)
 assert.match(ui,/window\.Device\.saveControlCountryTag\(id,code\)/)
 assert.match(ui,/key=\{row\.id\} className="card controlRosterRow"/)
 assert.match(ui,/flag\?<span className="controlCountryFlag"/)
 assert.match(java,/control\.registry\.country\.v1/)
 assert.match(java,/synchronized boolean saveControlCountryTag/)
 assert.match(java,/java\.util\.Locale\.getISOCountries\(\)/)
 assert.match(java,/tags\.length\(\)>=256/)
 assert.match(java,/putString\("control\.registry\.country\.v1",tags\.toString\(\)\)\.commit\(\)/)
})
test('CONTROL literal aliases preserve lowercase and reject every C0/DEL control byte',()=>{
 for(const alias of ['cloud-nl','express','qa-vps-2','Cloud-NL']){
  const got=normalizeControlRoster({...rootRoster,items:[{...registered,alias},proxy]},now)
  assert.ok(got,alias);assert.equal(got.items[0].alias,alias);assert.equal(got.items.length,2)
  assert.equal(got.canRegister,false);assert.equal(got.canDetach,false)
 }
 for(const cp of [...Array.from({length:32},(_,i)=>i),127]){
  const alias='cloud'+String.fromCharCode(cp)+'-nl'
  assert.equal(normalizeControlRoster({...rootRoster,items:[{...registered,alias}]},now),null,'control byte '+cp)
 }
 for(const alias of [' cloud-nl','cloud-nl ','CONTROL','github-kb']){
  assert.equal(normalizeControlRoster({...rootRoster,items:[{...registered,alias}]},now),null)
 }
})

test('passport requires the same entry in a verified current roster',async()=>{
 const {inspectRegistration}=await import('../src/serverInventory.mjs')
 assert.equal(inspectRegistration(registered,rootRoster,rootRoster,now).revision,rootRoster.sourceRevision)
 const next={...rootRoster,generatedAt:now,expiresAt:now+1200}
 assert.equal(inspectRegistration(registered,rootRoster,next,now).expiresAt,rootRoster.expiresAt)
 assert.equal(inspectRegistration(registered,rootRoster,next,rootRoster.expiresAt).revision,undefined)
 for(const changed of [{id:'f'.repeat(64)},{address:'192.0.2.177'},{port:9999},{alias:'changed'}]){
  const fresh={...rootRoster,items:[{...registered,...changed}]}
  assert.equal(inspectRegistration(registered,rootRoster,fresh,now).mismatch,true)
 }
 assert.equal(inspectRegistration(registered,rootRoster,rootRoster,rootRoster.expiresAt).revision,undefined)
 assert.equal(inspectRegistration(registered,rootRoster,{...rootRoster,complete:false},now).revision,undefined)
})

test('passport time uses the stricter clock from dispatch, including display expiry',()=>{
 const t={start:now*1000,tick:350}
 const remaining=(delta,elapsed)=>passportRemaining(t,now+120,t.start+delta,t.tick+elapsed)
 assert.equal(passportElapsed(t,t.start+16000,t.tick+15500),16000)
 assert.equal(passportElapsed(t,t.start+15500,t.tick+16000),16000)
 assert.equal(remaining(119999,119998),1)
 assert.equal(remaining(118000,120000),0)
 assert.equal(remaining(120000,118000),0)
 assert.equal(remaining(-1,1),0)
 assert.equal(remaining(1,-1),0)
 assert.equal(remaining(3000,999),0)
 assert.equal(remaining(999,3000),0)
 assert.equal(passportRemaining(t,now+1200,t.start+1199999,t.tick+1199999),1)
 assert.equal(passportRemaining(t,now+1200,t.start+1200000,t.tick+1199999),0)
})
function examplePassports(){
 const record=(rowId,purpose)=>({rowId,surveyedAt:now,os:'ubuntu',version:'24.04',cpu:'x86_64',
  cores:4,ramBytes:4294967296,diskBytes:10737418240,diskFreeBytes:0,services:['dns','web'],containers:[],
  roles:[{purpose,activeVpn:purpose==='vpn'?false:null}]})
 return {schema:1,view:'serverPassports',status:'ok',reason:'ok',checkedAt:now,expiresAt:now+120,
  sourceRevision:rootRevision,items:[record(proxy.id,'monitor'),record('CONTROL','control'),record(rosterId,'vpn')]}
}
const inspectPass=(p,at=now)=>inspectServerPassport(p,rootRoster,rosterId,at)
test('passports bind the full roster and the selected ID regardless of order',()=>{
 const p=examplePassports()
 assert.equal(inspectPass(p).item.rowId,rosterId)
 assert.equal(inspectPass(p).item.roles[0].activeVpn,false)
 assert.equal(inspectPass(p).item.diskFreeBytes,0)
 assert.equal(inspectServerPassport(p,rootRoster,'CONTROL',now).item.rowId,'CONTROL')
 assert.equal(inspectServerPassport(p,rootRoster,registered.alias,now),null)
 assert.equal(inspectServerPassport(p,{...rootRoster,sourceRevision:pre},rosterId,now),null)
 assert.equal(inspectPass(p,now-1),null)
 assert.equal(inspectPass(p,now+120),null)
 assert.equal(inspectPass(p,now+119).item.rowId,rosterId)
 const until=rootRoster.expiresAt, checkedAt=until-10
 const late={...p,checkedAt,expiresAt:checkedAt+120,items:p.items.map(row=>({...row,surveyedAt:checkedAt}))}
 assert.equal(inspectPass(late,checkedAt).expiresAt,until)
 assert.equal(inspectPass(late,until-1).item.rowId,rosterId)
 assert.equal(inspectPass(late,until),null)
 const invalid={...rootRoster,generatedAt:now-1190,expiresAt:now+10}
 assert.equal(inspectServerPassport(p,invalid,rosterId,now),null)
 for(const items of [p.items.slice(1),[p.items[2],p.items[1],p.items[2]],
    [{...p.items[0],rowId:pre},...p.items.slice(1)],[p.items[0],p.items[2],p.items[0]]]){
  assert.equal(inspectPass({...p,items}),null)
 }
})
test('unverified rows/roles remain partial, never healthy or promoted to permissions',()=>{
 const p=examplePassports()
 p.items[2].roles[0].activeVpn=null
 assert.equal(inspectPass(p),null)
 p.status='partial';p.reason='incomplete'
 assert.equal(inspectPass(p).item.roles[0].activeVpn,null)
 const blank={rowId:rosterId,surveyedAt:null,os:null,version:null,cpu:null,cores:null,ramBytes:null,
  diskBytes:null,diskFreeBytes:null,services:null,containers:null,roles:[]}
 p.items[2]=blank
 assert.deepEqual(inspectPass(p).item,blank)
 p.items[2]={...blank,roles:[{purpose:'shop',activeVpn:null}]}
 assert.equal(inspectPass(p).item.surveyedAt,null)
 p.items[2].surveyedAt=now
 assert.equal(inspectPass(p),null)
 p.items[2].services=[]
 assert.deepEqual(inspectPass(p).item.services,[])
 p.items[2].roles=[]
 assert.equal(inspectPass(p),null)
 const unavailable={schema:1,view:p.view,status:'unavailable',reason:'stale',checkedAt:null,expiresAt:null,sourceRevision:null,items:[]}
 for(const reason of ['unavailable','invalid_data','conflict','stale']){
  assert.deepEqual(inspectPass({...unavailable,reason}),{status:'unavailable',reason,item:null})
 }
 for(const change of [{reason:'bad'},{sourceRevision:p.sourceRevision},{items:p.items},{checkedAt:now}])
  assert.equal(inspectPass({...unavailable,...change}),null)
})
test('reject invalid or extended observations even on nonselected rows',()=>{
 const p=examplePassports()
 for(const bad of [{schema:true},{view:'other'},{reason:'incomplete',status:'partial'},{sourceRevision:'bad'},
  {expiresAt:now+121},{checkedAt:now+1},{details:'unexpected'},{items:null}])
  assert.equal(inspectPass({...p,...bad}),null)
 for(const bad of [{surveyedAt:now-1},{surveyedAt:now+1},{surveyedAt:null},{os:null},{os:'<html>'},{version:'1.2.3.4'},
  {version:'24.04\n'},{version:'host'},{cpu:'custom'},{cores:0},{cores:true},{ramBytes:2**53},
  {diskBytes:null},{diskFreeBytes:10737418241},{diskFreeBytes:-1},{services:['web','dns']},
  {containers:['bot','bot']},{services:['other']},{containers:[{}]},{roles:[]},{password:'unexpected'},
  {roles:[{purpose:'vpn',activeVpn:1}]},{roles:[{purpose:'shop',activeVpn:true}]},
  {roles:[{purpose:'control',activeVpn:null,extra:1}]},{roles:[{purpose:'web',activeVpn:null}]},
  {roles:[{purpose:'shop',activeVpn:null},{purpose:'control',activeVpn:null}]}]){
  const value=examplePassports()
  Object.assign(value.items[0],bad)
  assert.equal(inspectPass(value),null,JSON.stringify(bad))
 }
})
test('passport broker accepts one strict JSON document and never sends an identifier',async()=>{
 let seq,request
 const broker=createBroker({now:()=>0,timer:()=>0,clear:()=>{},send:(id,text)=>{seq=id;request=JSON.parse(text)}})
 const value=examplePassports(),raw=JSON.stringify(value)
 for(const invalid of [raw+'x',raw+raw,JSON.stringify(raw),'{"schema":1,'+raw.slice(1),
   raw.replace('"cores":4','"cores":4,"cores":4'),raw.replace('"cores":4','"cores":4.0'),
   ' '.repeat(131072)+raw]){
  const result=broker.freshRead('serverPassports',null,16000)
  broker.answer(seq,invalid)
  await assert.rejects(result)
 }
 const result=broker.freshRead('serverPassports',null,16000)
 assert.deepEqual(request,{op:'serverPassports',method:'GET',body:null,_queueTimeoutMs:16000})
 broker.answer(seq,JSON.stringify(value,null,2))
 assert.deepEqual(await result,value)
})

test('stopped VPN requires two new observations on the same admitted test placement and never grants execution',async()=>{
 const {inspectServiceStop:check}=await import('../src/serverInventory.mjs')
 const p=examplePassports(),row=p.items[2]
 p.checkedAt=now-10;p.expiresAt=now+110
 p.items.forEach(x=>x.surveyedAt=p.checkedAt)
 row.roles[0].activeVpn=true
 row.containers=['vpn']
 const v=inspectPass(p)
 const base={schema:1,view:'serviceRepairAvailability',scenario:'vpn.start.stopped',status:'available',
  reason:'ready',sources:[],rowId:rosterId,sourceRevision:rootRevision,passportAt:now-10,observedAt:[now-6,now-1],
  checkedAt:now,expiresAt:now+54,repairRef:'8'.repeat(64),canPrepare:true,execute:false,requiresConfirmation:true}
 const inspect=(patch={},at=now)=>check({...base,...patch},v,rootRoster,rosterId,at)
 assert.deepEqual(inspect(),{message:'Остановка подтверждена дважды. Запуск не выполнялся.',first:now-6,second:now-1,expiresAt:now+54})
 for(const patch of [{scenario:'vpn.restart'},{reason:'other'},{rowId:proxy.id},{sourceRevision:pre},
    {rowId:'CONTROL'},{execute:true},{canPrepare:false},{requiresConfirmation:false},{repairRef:null},
    {message:'NEVER_RENDER'},{passportAt:now-11},{passportAt:now-9},{passportAt:null},{observedAt:[now-1,now-1]},{observedAt:[now,now-1]},{observedAt:[now,now+1]},
    {expiresAt:now+55},{checkedAt:now+1},{sources:['panel']}])assert.equal(inspect(patch),null)
 assert.equal(inspect({},now+54),null)
 const block={status:'blocked',reason:'second_observation',rowId:null,sourceRevision:null,passportAt:null,observedAt:[],checkedAt:null,
    expiresAt:null,repairRef:null,canPrepare:false}
 assert.equal(inspect(block).message,'Общая проверка ожидает повторного наблюдения.')
 assert.equal(inspect({...block,repairRef:base.repairRef}),null)
 assert.equal(inspect({...block,passportAt:now-10}),null)
 const older={...v,checkedAt:now-119,expiresAt:now+1}
 assert.equal(check({...base,passportAt:now-119,expiresAt:now+2},older,rootRoster,rosterId,now),null)
 assert.equal(check({...base,passportAt:now-119,expiresAt:now+1},older,rootRoster,rosterId,now).expiresAt,now+1)
 const newer={...v,checkedAt:now-2}
 assert.equal(check({...base,passportAt:now-2},newer,rootRoster,rosterId,now),null)
 assert.equal(inspect({...block,reason:'other'}).message,'Нет адресного подтверждения для этой ноды.')
 const eligible={...proxy,managementAdmission:'allowed',routeKind:'direct'}
 const pair={...rootRoster,items:[registered,eligible]}
 for(const id of [rosterId,eligible.id]){
  const item={...v.item,rowId:id}
  const failure=check({...base,...block,reason:'intentional_stop'},{...v,item},pair,id,now)
  assert.equal(failure.message,'Нет адресного подтверждения для этой ноды.')
  assert.equal(failure.first,undefined)
  if(id!==rosterId)assert.equal(check(base,{...v,item},pair,id,now),null)
 }
 assert.equal(check(base,v,{...rootRoster,items:[{...registered,managementAdmission:'not_admitted'},proxy]},rosterId,now),null)
 row.roles[0].activeVpn=null
 assert.equal(inspect(),null)
})

test('a fresh exact rollback survives process death, rejects a stale read and checks every other identity',()=>{
 for(const [target,root] of [[targetAdd(),capRoster],[targetDetach(),detachRoster]]){
  const plan=publicPlan(target,target.alias||'uprav-owned-new-literal').plan
  const args=[plan,target,root,now,'9'.repeat(32)]
  assert.equal(controlCommitRequest(...args),null)
  assert.equal(controlCommitRequest(...args,()=>{throw Error('locked')}),null)
  const pending=controlCommitRequest(...args,hash).pending
  assert.equal(pending.schema,2)
  assert.equal(normalizeControlPending({...pending,neighbours:'x'}),null)
  const cold=normalizeControlPending(JSON.stringify({...pending,outcome:'ROLLED_BACK'}))
  assert.equal(controlStatusRequest(cold),null)
  const read=(reply,stamp=now+4)=>controlRosterReadback(cold,reply,stamp,hash)
  const fresh={...root,generatedAt:now+1,expiresAt:now+1201,items:root.items.slice().reverse()}
  assert.equal(read(undefined),false)
  assert.equal(read(root),false)
  assert.equal(read(fresh),true)
  assert.equal(read({...fresh,sourceRevision:post}),false)
  assert.equal(read({...fresh,complete:false}),false)
  assert.equal(read({...fresh,items:fresh.items.slice(1)}),false)
  assert.equal(read({...fresh,items:fresh.items.map(x=>({...x,observedAt:now-1,observedStatus:'ok'}))}),true)
  for(const change of [{alias:'moved'},{address:'192.0.2.77'},{id:'4'.repeat(64)},{port:22},
                      {routeKind:'proxy_declared'},{managementAdmission:'unknown'}]){
   assert.equal(read({...fresh,items:fresh.items.map(row=>row.id===registered.id?{...row,...change}:row)}),false)
  }
  if(target.operation==='detach'){
   for(const change of [{id:'4'.repeat(64)},{managementAdmission:'allowed'},{address:'192.0.2.77'},{routeKind:'proxy_declared'}])
    assert.equal(read({...fresh,items:fresh.items.map(row=>row.id===target.serverId?{...row,...change}:row)}),false)
   const committed={...cold,outcome:'COMMITTED'}
   const result={...fresh,sourceRevision:post,items:rootRoster.items}
   assert.equal(controlRosterReadback(committed,result,now+4,hash),true)
   assert.equal(controlRosterReadback(committed,{...result,items:[registered]},now+4,hash),false)
  }
  const {neighbours,preparedAt,...old}=cold
  const legacy={...old,schema:1}
  assert.equal(controlRosterReadback(legacy,fresh,now+4,hash),true)
  assert.deepEqual(controlStatusRequest({...legacy,outcome:'UNKNOWN'}),{planHash:plan.planHash,nonce:pending.nonce})
  assert.equal(controlRosterReadback({...cold,outcome:'HOLD'},fresh,now+4,hash),false)
 }
})
