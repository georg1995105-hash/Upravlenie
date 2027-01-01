import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'

const read=f=>readFileSync(new URL('../src/'+f,import.meta.url),'utf8')
const native=read('MainActivity.java')
const bridge=native.slice(native.indexOf('public final class Bridge{'))
const flow=native.slice(native.indexOf('private final class RepairFlow'),native.indexOf('public final class Bridge{'))
test('server repair has one native dispatch after durable storage and a bound Android grant',()=>{
  assert.equal((flow.match(/post\(ServiceRepair\.EXECUTE,/g)||[]).length,1)
  assert.ok(flow.indexOf('if(!link.save(prefs(),true))')>0)
  assert.ok(flow.indexOf('if(!link.save(prefs(),true))')<flow.indexOf('post(ServiceRepair.EXECUTE,'))
  assert.match(flow,/challengePlan==null\|\|credentialCode!=code/)
  assert.match(flow,/outcome==RESULT_OK&&plan.fresh\(\)&&hasCredential\(\)/)
  assert.match(flow,/EntryVisibilityPolicy\.freshGrant\(true,approvalTime/)
  assert.match(bridge,/ServiceRepair\.reserved\(operation\)/)
  assert.doesNotMatch(bridge,/repair\.resumedOwner|repair\.authenticate|repair\.result|repair\.post|ServiceRepair\.EXECUTE/)
  assert.doesNotMatch(read('Operations.tsx')+read('Servers.tsx'),/serviceRepair(Prepare|Execute|Recover|Status)|START_ONE_STOPPED_TEST_SERVICE/)
  assert.match(native,/if\(ServiceRepair\.EXECUTE\.equals\(msg\.optString\("op"\)\)&&repairDispatch\.get\(\)==null\)/)
})
test('restoring the registry always does a fresh read and keeps the pending identity on failure',()=>{
  const ui=read('Servers.tsx')
  const check=ui.slice(ui.indexOf('async function verifyNativeReadback'),ui.indexOf('async function finishNativeOutcome'))
  assert.match(check,/await readFresh\('controlServerRoster'/)
  assert.match(check,/controlRosterReadback\(pending,checked,/)
  assert.equal((ui.match(/clearPending\(pending\)/g)||[]).length,1)
  assert.ok(check.indexOf('clearPending(pending)')>check.indexOf('controlRosterReadback('))
  assert.doesNotMatch(check,/control\.raw/)
})
