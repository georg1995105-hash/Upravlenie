import test from 'node:test'
import assert from 'node:assert/strict'
import {expenseDraft,sameExpenseDraft,expenseEditBody,expenseRowFor,EXPENSE_CONFLICT} from '../src/financeProjection.mjs'
const node={id:'12345678-0000-4000-8000-000000000001',name:'Fixture',alias:'',price:'12,50 $ / месяц',due:'2027-02-10',dueSource:'manual',dueEditable:true,payment:'active',expenseRevision:'1'}
const slot={id:1,name:'Fixture 10.02.2027',price:'800 ₽ / месяц',due:'2027-02-10',dueSource:'legacy_name',dueEditable:true,url:'https://example.invalid',expenseRevision:'3'}

test('one edited date must not become alias/price overwrite after background refresh',()=>{
 const d=expenseDraft('node',node)
 d.due='2027-02-12';d.dueTouched=true
 assert.deepEqual(expenseEditBody(d,'node',node),{kind:'node',id:node.id,expectedRevision:'1',due:'2027-02-12'})
 const changed={...node,alias:'Other writer',price:'8 $ / месяц',expenseRevision:'2'}
 assert.equal(sameExpenseDraft(d,'node',changed),false)
 assert.throws(()=>expenseEditBody(d,'node',changed),{code:EXPENSE_CONFLICT})
 // Changed and restored exact fields still carry a new durable revision.
 assert.throws(()=>expenseEditBody(d,'node',{...node,expenseRevision:'3'}),{code:EXPENSE_CONFLICT})
 // Remote provider observation changed without a local SQLite mutation.
 assert.throws(()=>expenseEditBody(d,'node',{...node,due:'2027-02-14'}),{code:EXPENSE_CONFLICT})
})
test('newly reopened row writes only intended changes and preserves manual date',()=>{
 const d=expenseDraft('node',{...node,alias:'New',expenseRevision:'2'})
 d.alias='Renamed';d.price='13.25'
 assert.deepEqual(expenseEditBody(d,'node',{...node,alias:'New',expenseRevision:'2'}),
  {kind:'node',id:node.id,expectedRevision:'2',alias:'Renamed',price:'13.25 $ / месяц'})
 assert.equal(expenseEditBody(expenseDraft('node',node),'node',node),null)
 const clear=expenseDraft('node',node);clear.due='';clear.dueTouched=true
 assert.equal(expenseEditBody(clear,'node',node).due,'')
})
test('slot partial write, explicit clear, reset all use revision; no automatic legacy promotion',()=>{
 const d=expenseDraft('slot',slot);d.price='801'
 assert.deepEqual(expenseEditBody(d,'slot',slot),{id:1,expectedRevision:'3',price:'801 ₽ / месяц'})
 d.due='';d.dueTouched=true
 assert.deepEqual(expenseEditBody(d,'slot',slot),{id:1,expectedRevision:'3',price:'801 ₽ / месяц',due:''})
 assert.deepEqual(expenseEditBody(d,'slot',slot,true),{id:1,expectedRevision:'3',reset:true})
 assert.throws(()=>expenseEditBody(d,'slot',{...slot,expenseRevision:'4'},true),{code:EXPENSE_CONFLICT})
})
test('older/malformed revision or row identity cannot generate a write',()=>{
 for(const expenseRevision of [undefined,null,12,'01','-1','a','123456789012345678901']){
  const row={...node,expenseRevision},d=expenseDraft('node',row);d.alias='Changed'
  assert.throws(()=>expenseEditBody(d,'node',row),{code:EXPENSE_CONFLICT})
 }
 const d=expenseDraft('node',node);d.due='2027-02-13'
 assert.throws(()=>expenseEditBody(d,'node',{...node,id:'other'}),{code:EXPENSE_CONFLICT})
 const paused={...node,payment:'paused',dueEditable:false}
 const p=expenseDraft('node',paused);p.due='2027-02-20'
 assert.equal(expenseEditBody(p,'node',paused),null)
 assert.equal(expenseRowFor({nodes:[node,node],services:[],slots:[]},node.id),null)
})

test('legacy node and service dates remain inferred on no change or alias-only edit',()=>{
 for(const kind of ['node','service']){
  const row={...node,id:kind==='node'?node.id:'control',dueSource:'legacy_name'}
  const draft=expenseDraft(kind,row)
  assert.equal(expenseEditBody(draft,kind,row),null)
  draft.alias='New label'
  assert.deepEqual(expenseEditBody(draft,kind,row),{kind,id:row.id,expectedRevision:'1',alias:'New label'})
  // Explicitly selecting or pinning the same civil date is intentional.
  draft.dueTouched=true
  assert.deepEqual(expenseEditBody(draft,kind,row),{kind,id:row.id,expectedRevision:'1',alias:'New label',due:'2027-02-10'})
 }
})
