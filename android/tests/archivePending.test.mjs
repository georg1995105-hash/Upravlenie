import test from 'node:test'
import assert from 'node:assert/strict'
import {archiveIdentity,loadArchive,armArchive,resolveArchive} from '../src/archivePending.mjs'
import {archiveRequest} from '../src/serverInventory.mjs'

const row={id:'a'.repeat(32),mode:'safe',state:'ready',updatedAt:80,ip:'192.0.2.77',
 name:'QA',canArchiveEnrollment:true,archiveRevision:'b'.repeat(64),archiveProofHash:'3'.repeat(64),archiveProofExpiresAt:210}
const full={enabled:true,canArchiveEnrollment:true,items:[row],archivedItems:[]}
const req=archiveRequest(full,row,true,100)
const marker={...row,archived:true,recordRetained:true,archivedAt:102,archiveRevision:'d'.repeat(64)}
const done={...full,items:[],archivedItems:[marker]}
const record={tag:'9'.repeat(32),id:row.id,attemptedAt:100,expiresAt:210,identity:'0'.repeat(64),expectedRevision:req.expectedRevision,receipt:''}
const mock={archivePending:()=>JSON.stringify(record),armArchive:()=>JSON.stringify(record),matchesArchive:(t,v)=>t===record.tag&&v===archiveIdentity(row)}
const saved=loadArchive(mock).get(row.id)
test('a process restart loads a reconciliation obligation only',()=>{
 assert.equal(saved.settled,true)
 assert.equal(saved.row,null)
 assert.equal(JSON.stringify(saved).includes(row.archiveProofHash),false)
 assert.equal(resolveArchive(mock,done,armArchive(mock,row,req),103),'')
 assert.equal(resolveArchive(mock,done,saved,103),'archived')
})
test('receipt is not sufficient and cannot be contradicted by an active row',()=>{
 const p={...saved,receipt:{workflowId:row.id,archiveRevision:marker.archiveRevision}}
 assert.equal(resolveArchive(mock,done,p,103),'archived')
 assert.equal(resolveArchive(mock,full,p,103),'')
 assert.equal(resolveArchive(mock,{...done,archivedItems:[{...marker,archiveRevision:'c'.repeat(64)}]},p,104),'')
 assert.equal(resolveArchive(mock,{...full,items:[{...row,archiveProofExpiresAt:310}]},p,230),'')
})
test('lost response requires an exact retained record, no conflicts, no id reuse',()=>{
 for(const delta of [{ip:'192.0.2.78'},{newPort:22},{updatedAt:81},{nodeUuid:'other'},
  {name:'new'},{mode:'other'},{archiveConflict:true},{archivedAt:99},{archivedAt:111},{recordRetained:false}]){
  assert.equal(resolveArchive(mock,{...done,archivedItems:[{...marker,...delta}]},saved,110),'')
 }
 for(const bad of [{...done,items:[row]},{...done,archivedItems:[marker,marker]},{...full,items:[]},{enabled:false}]){
  assert.equal(resolveArchive(mock,bad,saved,110),'')
 }
})
test('no active proof before expiry and only a new manual decision afterwards',()=>{
 const active={...full,items:[{...row,archiveProofExpiresAt:331}]}
 assert.equal(resolveArchive(mock,active,saved,210),'')
 for(const start of [undefined,209,210,210.5,212,null])assert.equal(resolveArchive(mock,active,saved,211,start),'')
 assert.equal(resolveArchive(mock,active,saved,211,211),'active')
 assert.equal(resolveArchive(mock,{...full,items:[{...row,archiveProofExpiresAt:330}]},saved,211,211),'')
 assert.equal(resolveArchive(mock,{...active,items:[{...active.items[0],archiveRevision:'c'.repeat(64)}]},saved,211,211),'')
})
test('corrupt journals never authorize a new archive',()=>{
 for(const raw of ['!',null,'[]','{}',JSON.stringify({...record,extra:1}),JSON.stringify({...record,expiresAt:400})]){
  assert.equal(loadArchive({archivePending:()=>raw}),null)
 }
 assert.throws(()=>armArchive({armArchive:()=>''},row,req))
 assert.equal(resolveArchive({matchesArchive:()=>false},done,saved,110),'')
})
