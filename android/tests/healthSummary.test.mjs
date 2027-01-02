import test from 'node:test'
import assert from 'node:assert/strict'
import {sources,measurements} from '../src/healthLabels.mjs'
import {functions,sections,versionName,nodeFacts} from '../src/helpGuide.mjs'
import {classify,draft,mergeSummary,parseSummary,present,states} from '../src/healthSummary.mjs'

const now = 1800000000
function sample(key='vpn',state='ok',at=now) {
  const [source,expected,evidence] = sources[key], [observed,reason] = measurements[state]
  return {key,state,source,attemptAt:at,successAt:state==='ok'?at:at-300,period:30,maxAge:120,
    observed,expected,reason,confidence:'confirmed',evidence}
}
const data = (items,at=now) => ({schema:1,at,items})
const all = () => Object.keys(functions).map(key=>sample(key))
const find = (snapshot,key='vpn',at=now,saved=false) => present(snapshot,at,saved).find(row=>row.key===key)

test('each of the eleven functions has independent evidence and all six result variants',()=>{
  assert.equal(Object.keys(functions).length,11)
  for(const key in functions) for(const state in states) {
    const item = sample(key,state)
    const result = mergeSummary(null,data([item]),now)
    assert.equal(find(result,key).state,state)
    assert.equal(find(result,key).item.evidence,item.evidence)
    assert.equal(present(result,now).length,11)
  }
  assert.ok(present(mergeSummary(null,data(all()),now),now).every(row=>row.state==='ok'))
  for (const items of [[],[sample()]]) {
    const first = present(mergeSummary(null,data(items),now),now)[0]
    assert.equal(first.state,'unknown')
  }
})

test('old, empty, unsupported and malformed replies cannot establish health',()=>{
  for(const bad of [null,{},[],{schema:2,at:now,items:[]},{...data([]),error:'incompatible'},
    data([null]),data([sample(),sample()]),data([sample()],now+61),data([],0),data(all().concat(sample()))]) {
    assert.throws(()=>parseSummary(bad,now))
  }
  for(const change of [{key:'constructor'},{key:'new'},{state:'toString'},{confidence:false},
    {period:0},{period:172801},{maxAge:-1},{maxAge:172801},{maxAge:1.2},{attemptAt:'1800000000'},
    {attemptAt:now+1},{successAt:now+1},{source:''},{reason:' '.repeat(2)},{observed:[]},
    {evidence:'x'.repeat(151)},{expected:null},{extra:true}]) {
    assert.throws(()=>parseSummary(data([{...sample(),...change}]),now))
  }
  const old = mergeSummary(null,data([sample('vpn','ok',now-121)]),now)
  assert.equal(find(old).state,'stale')
  assert.equal(find(old,'vpn',now-1).state,'ok')
  assert.equal(classify(sample(),now-1)[0],'partial')
  assert.equal(classify({...sample(),attemptAt:null,successAt:null},now)[0],'unknown')
  assert.equal(classify({...sample(),successAt:null},now)[0],'partial')
  assert.equal(classify({...sample(),successAt:now-1},now)[0],'partial')
  assert.equal(classify({...sample('vpn','failed'),successAt:now},now)[0],'partial')
  for(const confidence of ['none','partial']) assert.equal(classify({...sample(),confidence},now)[0],'partial')
})

test('a failed bot stays separate from a healthy API, an unverified VPN and an offline snapshot',()=>{
  const rows = all().filter(x=>x.key!=='bot'&&x.key!=='vpn')
  const result = mergeSummary(null,data([...rows,sample('bot','failed'),sample('vpn','partial')]),now)
  assert.equal(present(result,now)[0].key,'bot')
  assert.equal(find(result,'app').state,'ok')
  assert.equal(find(result,'vpn').state,'partial')
  assert.equal(find(result,'bot',now,true).open.state,'failed')
  assert.ok(present(result,now,true).every(x=>x.state!=='ok'))
})

test('stale or conflicting data and a newer envelope cannot resolve an incident',()=>{
  const failed = mergeSummary(null,data([sample('vpn','failed')]),now)
  for(const items of [[],[sample()],[sample('vpn','ok',now-1)],[sample('vpn','stale')],
    [sample('vpn','partial',now+1)],[sample('vpn','ok',now+1)]]) {
    const next = mergeSummary(failed,data(items,now+180),now+180)
    assert.equal(find(next,'vpn',now+180).open.attemptAt,now)
    assert.notEqual(find(next,'vpn',now+180).state,'ok')
  }
  const conflict = mergeSummary(failed,data([sample()]),now)
  assert.equal(find(conflict).state,'partial')
  assert.equal(find(conflict).history.length,1)
  const fixed = mergeSummary(conflict,data([sample('vpn','ok',now+1)],now+1),now+1)
  assert.equal(find(fixed,'vpn',now+1).state,'ok')
  assert.equal(find(fixed,'vpn',now+1).open,null)
  assert.throws(()=>mergeSummary(fixed,data([]),now+1))
  let next = fixed
  for (let i=2;i<=10;i++) next = mergeSummary(next,data([sample('vpn','ok',now+i)],now+i),now+i)
  assert.equal(find(next,'vpn',now+10).history.length,5)
})

test('unexpected diagnostics are discarded and never enter a local draft',()=>{
  for (const field of ['reason','source','observed','expected','evidence']) {
    for(const text of ['<b>вставка</b>','UNKNOWN_TEXT','Неизвестный ответ','Сигнал и службы']) {
      const row = find(mergeSummary(null,data([{...sample(),[field]:text}]),now))
      assert.equal(row.state,'partial')
      assert.ok(!JSON.stringify(row).includes(text))
    }
  }
  const row = find(mergeSummary(null,data([sample()]),now))
  const preview = draft('node',{...row,reason:'UNKNOWN_TEXT',item:{...row.item,evidence:'UNKNOWN_TEXT'}},'1.2.3',now+60)
  assert.ok(preview.includes('1 мин назад') && preview.includes('1.2.3'))
  assert.ok(!preview.includes('UNKNOWN_TEXT'))
  assert.ok(!nodeFacts({state:'UNKNOWN_TEXT',service:'UNKNOWN_TEXT',load:Infinity}).includes('UNKNOWN_TEXT'))
  assert.equal(versionName('1.2.3++'),'не определена')
  for (const [name,[title,key,step,stop]] of Object.entries(sections)) {
    assert.ok(title && functions[key] && step && stop,name)
  }
})

test('fast and slow observations have distinct cadence, expiry is never extended',()=>{
 const measurement={...sample('vpn','ok'),period:120,maxAge:1}
 const snap=mergeSummary(null,data([measurement]),now)
 assert.equal(find(snap).state,'ok')
 assert.equal(find(snap,'vpn',now+2).state,'stale')
 assert.equal(find(mergeSummary(null,data([{...measurement,confidence:'partial'}]),now)).state,'partial')
})

test('same-time contradiction cannot be erased by replay, missing data or a newer envelope',()=>{
  const healthy=mergeSummary(null,data(all()),now)
  const conflict=mergeSummary(healthy,data(all().map(r=>r.key==='vpn'?sample('vpn','failed'):r),now+1),now+1)
  assert.equal(find(conflict,'vpn',now+1).state,'partial')
  assert.equal(find(conflict,'bot',now+1).state,'ok')
  // An envelope stamped later still contains the original contradictory measurement.
  let next=mergeSummary(conflict,data(all(),now+2),now+2)
  assert.equal(find(next,'vpn',now+2).state,'partial')
  assert.ok(!present(next,now+2).every(row=>row.state==='ok'))
  next=mergeSummary(next,data(all().filter(r=>r.key!=='vpn'),now+3),now+3)
  assert.equal(find(next,'vpn',now+3).state,'unknown')
  next=mergeSummary(next,data([sample('vpn','ok',now-1)],now+4),now+4)
  assert.equal(find(next,'vpn',now+4).state,'partial')
  next=mergeSummary(next,data([sample('vpn','stale',now)],now+5),now+5)
  assert.equal(find(next,'vpn',now+5).state,'stale')
  next=mergeSummary(next,data([sample()],now+6),now+6)
  assert.equal(find(next,'vpn',now+6).state,'partial')
  next=mergeSummary(next,data([sample('vpn','partial',now+7)],now+7),now+7)
  assert.equal(find(next,'vpn',now+7).state,'partial')
  next=mergeSummary(next,data([sample('vpn','ok',now+8)],now+8),now+8)
  assert.equal(find(next,'vpn',now+8).state,'ok')
  // Normal repeated, uncontradicted measurements remain usable.
  const repeated=mergeSummary(healthy,data(all(),now+1),now+1)
  assert.ok(present(repeated,now+1).every(row=>row.state==='ok'))
})
