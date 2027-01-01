import test from 'node:test'
import assert from 'node:assert/strict'
import {normalizeAutomaticCountry,controlCountryPresentation,preparedCountryTagId,normalizeControlRoster,controlRegisterAvailability,controlPreflightRegisterTarget,controlPreflightDetachTarget,controlOnDemandPlanRequest,controlPlanRequest,controlCommitRequest} from '../src/serverInventory.mjs'
test('authoritative auto flags and explicit owner override; no alias inference',()=>{
 assert.deepEqual(normalizeAutomaticCountry({countryCode:'NL',countrySource:'panel_endpoint'}),{countryCode:'NL',countrySource:'panel_endpoint'})
 assert.deepEqual(controlCountryPresentation({countryCode:'DE',countrySource:'dbip_lite',countryDataVersion:'2026-12'}),{code:'DE',source:'dbip_lite',version:'2026-12'})
 assert.deepEqual(controlCountryPresentation({countryCode:'DE',countrySource:'panel_endpoint'},'PL'),{code:'PL',source:'owner',version:''})
 assert.equal(controlCountryPresentation({alias:'de-test',countryCode:'DE',countrySource:'guess'}).source,'unknown')
 assert.deepEqual(normalizeAutomaticCountry({countryCode:'NL',countrySource:'dbip_lite',countryDataVersion:'2026-13'}),{})
 assert.deepEqual(normalizeAutomaticCountry({countryCode:'ZZ',countrySource:'panel_endpoint'}),{})
})
test('prepared override identity is separate and validated',()=>{
 assert.equal(preparedCountryTagId({id:'1'.repeat(32),countryTagId:'2'.repeat(64)}),'2'.repeat(64))
 assert.equal(preparedCountryTagId({id:'1'.repeat(64),countryTagId:'2'.repeat(64)}),null)
 assert.equal(preparedCountryTagId({id:'1'.repeat(32),countryTagId:'bad'}),null)
})
test('valid optional country survives fresh roster normalization without modifying capability proof',()=>{
 const t=1800000000,row={id:'a'.repeat(64),alias:'registry-one',address:'192.0.2.1',port:6187,registered:true,managementAdmission:'not_admitted',routeKind:'direct',reachability:'unknown',observedStatus:'unknown',observedAt:null,canDetach:false,countryCode:'NL',countrySource:'panel_endpoint'}
 const roster={schema:1,source:'control-ssh-registry-v1',sourceRevision:'b'.repeat(64),generatedAt:t,expiresAt:t+1200,complete:true,canRegister:false,canDetach:false,control:{id:'CONTROL',alias:'CONTROL',registered:true,managementAdmission:'self',reachability:'unknown',observedStatus:'unknown',observedAt:null},items:[row]}
 const out=normalizeControlRoster(roster,t)
 assert.ok(out);assert.equal(out.sourceRevision,roster.sourceRevision);assert.equal(out.items[0].countryCode,'NL');assert.equal(out.canRegister,false)
 const bad=normalizeControlRoster({...roster,items:[{...row,countryCode:'NL',countrySource:'guess'}]},t)
 assert.ok(bad);assert.equal(bad.items[0].countryCode,undefined);assert.equal(bad.sourceRevision,out.sourceRevision)
})

test('registration CTA explanations do not manufacture a mutation grant',()=>{
 const t=1800000000,id='1'.repeat(32),item={id,mode:'safe',state:'ready',ip:'192.0.2.1',newPort:6187}
 const snap={enabled:true,items:[item]}
 const base={schema:1,registrationAuthority:'isolated',source:'control-ssh-registry-v1',sourceRevision:'b'.repeat(64),generatedAt:t,expiresAt:t+1200,complete:true,canRegister:false,canDetach:false,control:{id:'CONTROL',alias:'CONTROL',registered:true,managementAdmission:'self',reachability:'unknown',observedStatus:'unknown',observedAt:null},items:[]}
 assert.equal(controlRegisterAvailability(snap,item,false,t,base),'stale')
 assert.equal(controlRegisterAvailability(snap,item,true,t,null),'roster_unavailable')
 assert.equal(controlRegisterAvailability(snap,item,true,t,base),'not_admitted')
 const root={...base,canRegister:true,capabilityProofRevision:'c'.repeat(64),capabilityGeneratedAt:t,capabilityExpiresAt:t+60,registerableWorkflowIds:[id]}
 assert.equal(controlRegisterAvailability(snap,item,true,t,root),'available')
 assert.equal(controlRegisterAvailability(snap,item,true,t,{...root,registrationAuthority:undefined}),'not_admitted')
 assert.equal(controlRegisterAvailability({...snap,items:[{...item}]},item,true,t,root),'mismatch')
 const registered={...base,items:[{id:'a'.repeat(64),alias:'registry-one',address:item.ip,port:22,registered:true,managementAdmission:'not_admitted',routeKind:'direct',reachability:'unknown',observedStatus:'unknown',observedAt:null,canDetach:false}]}
 assert.equal(controlRegisterAvailability(snap,item,true,t,registered),'registered')
 assert.equal(controlRegisterAvailability(snap,item,true,t+61,root),'not_admitted')
})


test('plan-only availability permits exact PREPARE but never actual COMMIT',()=>{
 const now=1800000000,id='1'.repeat(32),row={id,mode:'safe',state:'ready',ip:'192.0.2.1',newPort:6187}
 const snap={enabled:true,items:[row]}
 const base={schema:1,registrationAuthority:'isolated',source:'control-ssh-registry-v1',sourceRevision:'b'.repeat(64),generatedAt:now,expiresAt:now+1200,complete:true,canRegister:false,canDetach:false,control:{id:'CONTROL',alias:'CONTROL',registered:true,managementAdmission:'self',reachability:'unknown',observedStatus:'unknown',observedAt:null},items:[]}
 const avail={schema:1,kind:'control-registry-plan-only-v1',status:'PLAN_READY',sourceRevision:base.sourceRevision,observedAt:now,expiresAt:now+40,planReadyWorkflowIds:[id],planReadyDetachIds:[],reason:'PROOF_ON_DEMAND'}
 const roster={...base,registrationAvailability:avail}
 const normalized=normalizeControlRoster(roster,now)
 assert.ok(normalized);assert.equal(normalized.canRegister,false)
 assert.equal(controlRegisterAvailability(snap,row,true,now,roster),'plan_ready')
 assert.equal(controlRegisterAvailability(snap,row,true,now,{...roster,registrationAuthority:undefined}),'not_admitted')
 const target=controlPreflightRegisterTarget(snap,row,true,now,roster)
 assert.ok(target?.preflightOnly)
 assert.deepEqual(controlOnDemandPlanRequest(target,'uprav-owned-new-vps',roster,now),{op:'controlServerPlanAdd',body:{enrollmentId:id,alias:'uprav-owned-new-vps',expectedRosterRevision:base.sourceRevision}})
 assert.equal(controlOnDemandPlanRequest(target,'new-vps',roster,now),null)
 assert.equal(controlPlanRequest(target,'uprav-owned-new-vps',roster,now),null)
 assert.equal(controlCommitRequest({},target,roster,now,'a'.repeat(32)),null)
 assert.equal(controlPreflightRegisterTarget(snap,row,true,now+41,roster),null)
 assert.equal(controlPreflightRegisterTarget(snap,{...row},true,now,roster),null)
 const wrong={...base,registrationAvailability:{...avail,sourceRevision:'c'.repeat(64)}}
 assert.equal(normalizeControlRoster(wrong,now).registrationAvailability,undefined)
 const hold={...base,registrationAvailability:{...avail,status:'HOLD',reason:'WORKER_BUSY',planReadyWorkflowIds:[]}}
 assert.equal(controlPreflightRegisterTarget(snap,row,true,now,hold),null)
 const bad={...base,registrationAvailability:{...avail,status:'HOLD',reason:'WORKER_BUSY'}}
 assert.equal(normalizeControlRoster(bad,now).registrationAvailability,undefined)
 const cap={...base,canRegister:true,capabilityProofRevision:'c'.repeat(64),capabilityGeneratedAt:now,capabilityExpiresAt:now+60,registerableWorkflowIds:[id]}
 assert.equal(controlRegisterAvailability(snap,row,true,now,cap),'available')
 assert.equal(controlPlanRequest(target,'uprav-owned-new-vps',cap,now),null) // stale preflight target not a commit grant
})
test('authorized detach preflight exact identity but no mutation permission',()=>{
 const now=1800000000,id='d'.repeat(64),server={id,alias:'uprav-owned-registered-vps',address:'192.0.2.1',port:6187,registered:true,managementAdmission:'not_admitted',routeKind:'direct',reachability:'unknown',observedStatus:'unknown',observedAt:null,canDetach:false}
 const base={schema:1,registrationAuthority:'isolated',source:'control-ssh-registry-v1',sourceRevision:'b'.repeat(64),generatedAt:now,expiresAt:now+1200,complete:true,canRegister:false,canDetach:false,control:{id:'CONTROL',alias:'CONTROL',registered:true,managementAdmission:'self',reachability:'unknown',observedStatus:'unknown',observedAt:null},items:[server]}
 const roster={...base,registrationAvailability:{schema:1,kind:'control-registry-plan-only-v1',status:'PLAN_READY',sourceRevision:base.sourceRevision,observedAt:now,expiresAt:now+40,planReadyWorkflowIds:[],planReadyDetachIds:[id],reason:'PROOF_ON_DEMAND'}}
 assert.equal(controlPreflightDetachTarget({...roster,registrationAuthority:undefined},id,now),null)
 assert.equal(controlPreflightDetachTarget({...roster,items:[{...server,alias:'registered-vps'}]},id,now),null)
 const target=controlPreflightDetachTarget(roster,id,now)
 assert.ok(target?.preflightOnly)
 assert.deepEqual(controlOnDemandPlanRequest(target,server.alias,roster,now),{op:'controlServerPlanDetach',body:{serverId:id,expectedRosterRevision:base.sourceRevision}})
 assert.equal(controlPlanRequest(target,server.alias,roster,now),null)
 assert.equal(controlPreflightDetachTarget({...roster,items:[{...server,managementAdmission:'allowed'}]},id,now),null)
})


test('durable plan-only catalog accepts 4/5/256 and rejects 257 without increasing actual capability cap',()=>{
 const now=1800000000,ids=n=>Array.from({length:n},(_,i)=>(i+1).toString(16).padStart(32,'0'))
 const base={schema:1,registrationAuthority:'isolated',source:'control-ssh-registry-v1',sourceRevision:'b'.repeat(64),generatedAt:now,expiresAt:now+1200,complete:true,canRegister:false,canDetach:false,control:{id:'CONTROL',alias:'CONTROL',registered:true,managementAdmission:'self',reachability:'unknown',observedStatus:'unknown',observedAt:null},items:[]}
 const avail=(add,detach=[])=>({schema:1,kind:'control-registry-plan-only-v1',status:'PLAN_READY',sourceRevision:base.sourceRevision,observedAt:now,expiresAt:now+40,planReadyWorkflowIds:add,planReadyDetachIds:detach,reason:'PROOF_ON_DEMAND'})
 for(const n of [4,5,256]){
  const add=ids(n),roster={...base,registrationAvailability:avail(add)}
  const out=normalizeControlRoster(roster,now)
  assert.equal(out.registrationAvailability.planReadyWorkflowIds.length,n)
  assert.equal(out.canRegister,false)
  const item={id:add[0],mode:'safe',state:'ready',ip:'192.0.2.2',newPort:6187},snap={enabled:true,items:[item]}
  const target=controlPreflightRegisterTarget(snap,item,true,now,roster)
  assert.equal(target.preflightOnly,true)
  assert.deepEqual(controlOnDemandPlanRequest(target,'uprav-owned-new-vps',roster,now),{op:'controlServerPlanAdd',body:{enrollmentId:item.id,alias:'uprav-owned-new-vps',expectedRosterRevision:base.sourceRevision}})
  assert.equal(controlPlanRequest(target,'uprav-owned-new-vps',roster,now),null)
  assert.equal(controlCommitRequest({},target,roster,now,'a'.repeat(32)),null)
 }
 assert.equal(normalizeControlRoster({...base,registrationAvailability:avail(ids(257))},now).registrationAvailability,undefined)
 const cap=n=>({...base,canRegister:true,capabilityProofRevision:'c'.repeat(64),capabilityGeneratedAt:now,capabilityExpiresAt:now+60,registerableWorkflowIds:ids(n)})
 assert.equal(normalizeControlRoster(cap(1),now).canRegister,true)
 assert.equal(normalizeControlRoster(cap(2),now).canRegister,false)
 assert.equal(normalizeControlRoster(cap(4),now).canRegister,false)
 assert.equal(normalizeControlRoster(cap(5),now).canRegister,false)
 const sid='d'.repeat(64),server={id:sid,alias:'uprav-owned-registered-vps',address:'192.0.2.1',port:6187,registered:true,managementAdmission:'not_admitted',routeKind:'direct',reachability:'unknown',observedStatus:'unknown',observedAt:null,canDetach:false}
 const mix=(add,detach=[sid],row=server)=>({...base,items:[row],registrationAvailability:avail(add,detach)})
 assert.equal(normalizeControlRoster(mix(ids(255)),now).registrationAvailability.planReadyDetachIds[0],sid)
 assert.equal(normalizeControlRoster(mix(ids(256)),now).registrationAvailability,undefined)
 assert.equal(normalizeControlRoster(mix(ids(1),[sid,sid]),now).registrationAvailability,undefined)
 assert.equal(normalizeControlRoster(mix(ids(1),[sid],{...server,alias:'remnawave'}),now).registrationAvailability,undefined)
 assert.equal(normalizeControlRoster({...base,registrationAvailability:avail([ids(1)[0],ids(1)[0]])},now).registrationAvailability,undefined)
 assert.equal(normalizeControlRoster({...base,registrationAvailability:avail(['x'.repeat(32)])},now).registrationAvailability,undefined)
 assert.equal(normalizeControlRoster({...base,registrationAvailability:{...avail(ids(5)),expiresAt:now}},now).registrationAvailability,undefined)
 assert.equal(normalizeControlRoster({...base,registrationAvailability:{...avail(ids(5)),unexpected:true}},now).registrationAvailability,undefined)
 assert.equal(normalizeControlRoster({...base,registrationAvailability:{...avail(ids(5)),sourceRevision:'e'.repeat(64)}},now).registrationAvailability,undefined)
})
