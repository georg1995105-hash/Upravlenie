import test from 'node:test'
import assert from 'node:assert/strict'
import {parseNetworkTopology,evidenceAge,advanceTopologyDisplayClock,displayClockSeconds} from '../src/networkTopology.mjs'

const AT=1_800_000_000
const ROLES=['FI','NL','PL','DE','RU','CDN']
const SERVICES=['vpn','control','panel','shop','bot','dns','tls','app']
const clone=x=>JSON.parse(JSON.stringify(x))
function fixture({complete=false}={}){
  return {
    schema:1,at:AT,complete:false,trafficState:'not_verified',trafficEdges:[],actionsAllowed:false,
    management:{state:'configured',source:'control-roster-cache',observedAt:AT,items:[
      {id:'a'.repeat(64),alias:'fixture-direct',declaredSshRoute:'direct',monitorObservation:'ok',observedAt:AT,routeVerified:false},
      {id:'b'.repeat(64),alias:'fixture-proxy',declaredSshRoute:'proxy_declared',monitorObservation:'unknown',observedAt:null,routeVerified:false},
    ]},
    dns:{state:complete?'available':'partial',source:'cloud_inventory',providerAt:AT,resolverAt:AT,
      complete,listed:6,total:6,nlPhase:'primary',roles:ROLES.map(id=>({
        id,purpose:id==='CDN'?'cdn_alias':'ingress',provider:complete?'match':'partial',
        resolver:id==='CDN'?'unknown':'match',visibleCount:1,visibleTarget:'match',proxied:false,
        evidenceConflict:false,sites:id==='CDN'?{PANEL:'unknown',BEGET:'unknown'}:{PANEL:'match',BEGET:'match'}
      }))},
    services:SERVICES.map(id=>({id,state:'ok',observedAt:AT}))
  }
}

test('pinned-only visible matches including CDN never promote completeness or a traffic graph',()=>{
  const input=fixture()
  const view=parseNetworkTopology(input,AT)
  assert.ok(view)
  assert.equal(view.dns.complete,false)
  assert.equal(view.dns.state,'partial')
  assert.equal(view.dns.listed,view.dns.total)
  assert.equal(view.dns.roles[0].visibleTarget,'match')
  assert.equal(view.dns.roles[0].provider,'partial')
  assert.equal(view.dns.roles[5].purpose,'cdn_alias')
  assert.deepEqual(view.trafficEdges,[])
  assert.equal(view.trafficState,'not_verified')
  assert.equal(view.actionsAllowed,false)
  assert.deepEqual(view.management.items.map(x=>[x.declaredSshRoute,x.routeVerified]),[['direct',false],['proxy_declared',false]])
  assert.equal('services' in view,false,'existing health list must not be duplicated')
})

test('complete DNS inventory and healthy service checks still do not establish public traffic',()=>{
  const view=parseNetworkTopology(fixture({complete:true}),AT)
  assert.equal(view.dns.complete,true)
  assert.equal(view.complete,false)
  assert.deepEqual(view.trafficEdges,[])
  assert.equal(view.actionsAllowed,false)
})

test('local ageing never refreshes cache timestamps and treats three source windows independently',()=>{
  const input=fixture({complete:true})
  const original=clone(input)
  const p=parseNetworkTopology(input,AT+601)
  assert.equal(p.dns.state,'stale')
  assert.equal(p.dns.complete,false)
  assert.equal(p.dns.providerAt,AT)
  assert.equal(p.dns.listed,null)
  assert.equal(p.dns.nlPhase,null)
  assert.equal(p.dns.roles[0].provider,'stale')
  assert.equal(p.dns.roles[0].visibleTarget,'unknown')
  assert.equal(p.dns.roles[0].resolver,'match')
  assert.equal(p.management.state,'configured')
  const later=parseNetworkTopology(input,AT+1501)
  assert.equal(later.dns.roles[0].resolver,'stale')
  assert.deepEqual(later.dns.roles[0].sites,{PANEL:'unknown',BEGET:'unknown'})
  assert.equal(later.management.state,'unknown')
  assert.deepEqual(later.management.items,[])
  assert.deepEqual(input,original)
})

test('already stale provider and current resolver are separately represented',()=>{
  const input=fixture()
  input.dns.state='stale';input.dns.complete=false;input.dns.providerAt=AT-601
  input.dns.listed=null;input.dns.total=null;input.dns.nlPhase=null
  for(const r of input.dns.roles) Object.assign(r,{provider:'stale',visibleCount:null,visibleTarget:'unknown',proxied:null,evidenceConflict:false})
  const view=parseNetworkTopology(input,AT)
  assert.ok(view)
  assert.equal(view.dns.roles[0].provider,'stale')
  assert.equal(view.dns.roles[0].resolver,'match')
  assert.equal(view.dns.complete,false)
})

test('visible conflicts and proxy non-comparability survive without guessed links',()=>{
  const partial=fixture()
  partial.dns.listed=7;partial.dns.total=21
  Object.assign(partial.dns.roles[0],{provider:'conflict',visibleCount:2,visibleTarget:'conflict',proxied:null,evidenceConflict:true})
  Object.assign(partial.dns.roles[1],{proxied:true,resolver:'not_comparable',sites:{PANEL:'unknown',BEGET:'unknown'}})
  const view=parseNetworkTopology(partial,AT)
  assert.ok(view)
  assert.equal(view.dns.roles[0].evidenceConflict,true)
  assert.equal(view.dns.roles[1].resolver,'not_comparable')
  assert.deepEqual(view.trafficEdges,[])
  const full=fixture({complete:true})
  Object.assign(full.dns.roles[0],{provider:'diff',visibleTarget:'diff',evidenceConflict:true})
  const disagreed=parseNetworkTopology(full,AT)
  assert.equal(disagreed.dns.roles[0].evidenceConflict,true)
  assert.equal(parseNetworkTopology(full,AT+601).dns.roles[0].evidenceConflict,false)
})

test('malformed or unsupported future authority cannot promote an invented cascade or action',()=>{
  const mutations=[
    v=>v.trafficEdges.push({from:'FI',to:'CDN',verified:true}),
    v=>v.complete=true,
    v=>v.actionsAllowed=true,
    v=>v.trafficState='verified',
    v=>v.dns.roles[0].address='192.0.2.1',
    v=>v.dns.roles[0].provider='match',
    v=>v.dns.roles[0].visibleCount=99,
    v=>v.dns.roles[1].id='FI',
    v=>v.dns.roles[0].sites.PANEL='diff',
    v=>Object.assign(v.dns.roles[0],{resolver:'diff',sites:{PANEL:'diff',BEGET:'match'},evidenceConflict:false}),
    v=>v.dns.roles[0].source='untrusted',
    v=>v.dns.source='guessed',
    v=>v.management.items[0].routeVerified=true,
    v=>v.management.items[0].declaredSshRoute='cascade',
    v=>v.management.items[1].alias='FIXTURE-DIRECT',
    v=>v.management.items[0].address='192.0.2.2',
    v=>v.services[0].state='healthy',
    v=>v.dns.providerAt=AT+1,
    v=>v.at=AT+241
  ]
  for(const mutate of mutations){const input=fixture();mutate(input);assert.equal(parseNetworkTopology(input,AT),null)}
  assert.equal(parseNetworkTopology(null,AT),null)
})

test('missing evidence is unknown, not zero healthy routes or stale positive data',()=>{
  const input=fixture()
  input.management={state:'unknown',source:'control-roster-cache',observedAt:null,items:[]}
  Object.assign(input.dns,{state:'unknown',complete:false,providerAt:null,resolverAt:null,listed:null,total:null,nlPhase:null})
  for(const r of input.dns.roles) Object.assign(r,{provider:'unknown',resolver:'unknown',visibleCount:null,
    visibleTarget:'unknown',proxied:null,evidenceConflict:false,sites:{PANEL:'unknown',BEGET:'unknown'}})
  const view=parseNetworkTopology(input,AT)
  assert.ok(view)
  assert.equal(view.dns.state,'unknown')
  assert.equal(view.management.state,'unknown')
  assert.deepEqual(view.trafficEdges,[])
})

test('bounded local clock skew never makes evidence younger than authenticated response',()=>{
  const view=parseNetworkTopology(fixture(),AT-60)
  assert.ok(view)
  assert.equal(view.dns.providerAt,AT)
  assert.equal(view.dns.state,'partial')
  assert.equal(parseNetworkTopology(fixture(),AT-241),null)
  assert.equal(evidenceAge(AT,AT-60),'Менее минуты назад')
  assert.equal(evidenceAge(AT,AT+120),'2 мин назад')
  assert.equal(evidenceAge(null,AT),'Нет времени проверки')
})

test('wall rollback and reopen retain elapsed monotonic age; newer evidence alone may be fresh',()=>{
  const origin=AT*1000-1000
  let clock=advanceTopologyDisplayClock(null,AT*1000,1000,origin)
  clock=advanceTopologyDisplayClock(clock,(AT+601)*1000,602000,origin)
  assert.equal(parseNetworkTopology(fixture(),displayClockSeconds(clock)).dns.state,'stale')
  // Owner clock moves backwards, then the section is hidden without ticks.
  clock=advanceTopologyDisplayClock(clock,(AT-300)*1000,603000,origin)
  const staleAt=displayClockSeconds(clock)
  assert.ok(staleAt>=AT+602)
  clock=advanceTopologyDisplayClock(clock,(AT-299)*1000,903000,origin)
  assert.ok(displayClockSeconds(clock)>=staleAt+300)
  assert.equal(parseNetworkTopology(fixture(),displayClockSeconds(clock)).dns.state,'stale')
  // An ordinary remount uses the same WebView origin; the component also
  // retains the page time floor to cover a prior forward wall jump.
  const remount=advanceTopologyDisplayClock(null,(AT-299)*1000,903000,origin)
  assert.equal(parseNetworkTopology(fixture(),displayClockSeconds(remount)).dns.state,'stale')
  const later=displayClockSeconds(clock)
  const next=fixture()
  next.at=later;next.dns.providerAt=later;next.dns.resolverAt=later;next.management.observedAt=later
  for(const item of next.management.items)if(item.observedAt!==null)item.observedAt=later
  for(const item of next.services)item.observedAt=later
  const anchored=advanceTopologyDisplayClock(clock,(AT-299)*1000,903000,origin,next.at)
  assert.ok(displayClockSeconds(anchored)>=later)
  assert.equal(parseNetworkTopology(next,displayClockSeconds(anchored)).dns.state,'partial')
  assert.equal(parseNetworkTopology(fixture(),displayClockSeconds(anchored)).dns.state,'stale')
})

test('page floor also survives forward-wall jump then rollback on section remount',()=>{
  const origin=AT*1000
  const before=advanceTopologyDisplayClock(null,AT*1000,0,origin)
  const forward=advanceTopologyDisplayClock(before,(AT+700)*1000,1000,origin)
  const pageRetained=advanceTopologyDisplayClock(forward,(AT+2)*1000,2000,origin)
  assert.ok(displayClockSeconds(pageRetained)>=AT+701)
  assert.equal(parseNetworkTopology(fixture(),displayClockSeconds(pageRetained)).dns.state,'stale')
})

test('legitimate empty partial page and exclusive configured roster expiry are accepted honestly',()=>{
  const input=fixture()
  input.dns.listed=0;input.dns.total=0
  for(const row of input.dns.roles)Object.assign(row,{visibleCount:0,visibleTarget:'unknown',proxied:null,evidenceConflict:false})
  const partial=parseNetworkTopology(input,AT)
  assert.ok(partial)
  assert.equal(partial.dns.state,'partial')
  assert.equal(partial.dns.roles[0].visibleCount,0)
  assert.equal(partial.dns.roles[0].provider,'partial')
  const unclassified=clone(input);unclassified.dns.listed=21;unclassified.dns.total=21
  assert.equal(parseNetworkTopology(unclassified,AT).dns.state,'partial')
  assert.equal(parseNetworkTopology(input,AT+1199).management.state,'configured')
  assert.equal(parseNetworkTopology(input,AT+1200).management.state,'unknown')
})
