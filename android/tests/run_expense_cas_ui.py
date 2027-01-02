"""Focused actual bundled Expenses UI regression using a synthetic native bridge."""
import json
import sys
from datetime import datetime,timedelta,timezone
from pathlib import Path
from playwright.sync_api import sync_playwright,expect

assets,chrome,evidence=map(Path,sys.argv[1:4])
evidence.mkdir(parents=True,exist_ok=True)
today=datetime.now(timezone(timedelta(hours=3))).date()
sample=json.loads((Path(__file__).with_name('expense-forecast-fixture.json').read_text()
 .replace('@D09@',(today+timedelta(days=9)).isoformat())
 .replace('@D12@',(today+timedelta(days=12)).isoformat())
 .replace('@D21@',(today+timedelta(days=21)).isoformat())))
for group in ('nodes','services'):
    for row in sample['budget'][group]:row['expenseRevision']='10'
sample['budget']['slots']=[{'id':1,'name':'Fixture legacy slot','price':'700 ₽ / месяц',
    'due':(today+timedelta(days=11)).isoformat(),'dueEditable':True,'dueSource':'legacy_name',
    'url':'https://example.invalid','expenseRevision':'20'}]
uid=sample['budget']['nodes'][0]['id']
other_id=sample['budget']['nodes'][1]['id']

BRIDGE=r"""
data=>{
  const now=()=>Math.floor(Date.now()/1000)
  window.expenseFixture=data;window.calls=[]
  function row(op,body){
    const budget=window.expenseFixture.budget
    return (op==='expenseSlot'?budget.slots:body.kind==='node'?budget.nodes:budget.services)
     .find(x=>x.id===body.id)
  }
  function bump(r){r.expenseRevision=String(BigInt(r.expenseRevision)+1n)}
  window.Device={
    theme:()=>'tide',locked:()=>true,version:()=>JSON.stringify({name:'1.1.26',code:30}),
    paymentsEnabled:()=>false,paymentsStatus:()=>'{}',serviceEventState:()=>'{}',
    request(id,raw){
      const req=JSON.parse(raw),{op,method,body}=req
      window.calls.push({op,method,body})
      function reply(value){setTimeout(()=>window.answer(id,JSON.stringify(value)),0)}
      if(op==='login')return reply({authorized:true})
      if(op==='nodes')return reply({nodes:[],demo:true})
      if(op==='healthSummary')return reply({schema:1,at:now(),items:[]})
      if(op==='shop')return reply({at:now(),payments:[],clients:[]})
      if(op==='expenses'&&method==='GET')return reply(JSON.parse(JSON.stringify(window.expenseFixture)))
      if(['expenseRow','expenseSlot'].includes(op)&&method==='PUT'){
        const commit=()=>{
          const r=row(op,body)
          if(window.conflictNext){
            window.conflictNext=false
            r.price='99 ₽ / месяц'
            bump(r)
          }
          if(!r||body.expectedRevision!==r.expenseRevision)return reply({ok:false,code:'EXPENSE_CONFLICT'})
          for(const k of ['name','alias','price','due','url']){
            if(Object.hasOwn(body,k)){
              r[k]=k==='due'?(body[k]||null):body[k]
              if(k==='due')r.dueSource='manual'
            }
          }
          bump(r);reply({ok:true})
        }
        if(window.delayWrite){window.delayWrite=false;window.finishWrite=commit;return}
        return commit()
      }
      return reply({error:'Synthetic operation unavailable'})
    }
  }
}
"""
def writes(page):
    return page.evaluate("calls.filter(r=>r.method==='PUT'&&['expenseRow','expenseSlot'].includes(r.op))")
def button(scope,name):return scope.get_by_role('button',name=name,exact=True)
def opened(page,key):
    page.locator('#p'+key+' > button').first.click()
    form=page.locator('#p'+key+' form');expect(form).to_be_visible()
    return form
def background(page,script):
    page.evaluate(script)
    page.evaluate("document.dispatchEvent(new Event('visibilitychange'))")
def wait_writes(page,n):
    page.wait_for_function("n=>calls.filter(r=>r.method==='PUT'&&['expenseRow','expenseSlot'].includes(r.op)).length===n",arg=n)

with sync_playwright() as pw:
    browser=pw.chromium.launch(executable_path=str(chrome),headless=True,args=['--no-sandbox'])
    page=browser.new_page(viewport={'width':393,'height':852})
    page.set_default_timeout(8000)
    errors=[]
    page.on('pageerror',lambda error:errors.append(str(error)))
    page.route('**/*',lambda route:route.abort())
    try:
        page.set_content('<meta charset="utf-8"><div id="root"></div>')
        page.add_style_tag(path=assets/'app.css')
        page.evaluate(BRIDGE,sample)
        page.evaluate("location.hash='expenses'")
        page.add_script_tag(path=assets/'app.js')
        expect(page.get_by_role('heading',name='Расходы',exact=True)).to_be_visible()
        form=opened(page,uid)
        first_date=(today+timedelta(days=13)).isoformat()
        form.locator('input[type=date]').fill(first_date)
        # Exact periodic visibility reader, not editor reload. Two fields
        # changed by another writer; our draft must remain untouched, no PUT.
        background(page,"""()=>{
          const row=expenseFixture.budget.nodes[0];
          row.alias='External alias';row.price='14.25 $ / месяц';row.expenseRevision='11'
        }""")
        expect(form.get_by_text('Данные изменились. Черновик не сохранён.',exact=False)).to_be_visible()
        expect(form.locator('input[type=date]')).to_have_value(first_date)
        expect(form.locator('input[type=number]')).to_have_value('12.50')
        expect(button(form,'Сохранить')).to_be_disabled()
        assert writes(page)==[]
        page.screenshot(path=evidence/'expense-cas-stale-draft.png')
        button(form,'Открыть актуальные данные').click()
        expect(form.get_by_label('Название')).to_have_value('External alias')
        expect(form.locator('input[type=number]')).to_have_value('14.25')
        form.locator('input[type=date]').fill(first_date)
        button(form,'Сохранить').click()
        expect(form).to_have_count(0)
        assert writes(page)==[{'op':'expenseRow','method':'PUT','body':{'kind':'node','id':uid,'expectedRevision':'11','due':first_date}}]
        # Two intentional fields only; exact manual date is not overwritten.
        form=opened(page,uid)
        form.get_by_label('Название').fill('My alias')
        form.locator('input[type=number]').fill('15.25')
        page.evaluate("window.delayWrite=true")
        # Same-task double click exercises synchronous guard before React paint.
        button(form,'Сохранить').evaluate("el=>{el.click();el.click()}")
        page.wait_for_function("typeof window.finishWrite==='function'")
        wait_writes(page,2)
        assert writes(page)[-1]['body']=={'kind':'node','id':uid,'expectedRevision':'12','alias':'My alias','price':'15.25 $ / месяц'}
        page.evaluate("window.finishWrite()")
        expect(form).to_have_count(0)
        assert len(writes(page))==2
        # A concurrent commit happens after the fresh GET; server explicitly
        # refuses the stale revision, UI keeps the draft and never resends.
        form=opened(page,uid);form.get_by_label('Название').fill('Conflict attempt')
        page.evaluate("window.conflictNext=true")
        button(form,'Сохранить').click()
        expect(page.get_by_text('Данные изменились во время сохранения.',exact=False)).to_be_visible()
        expect(form.locator('input').first).to_have_value('Conflict attempt')
        expect(button(form,'Сохранить')).to_be_disabled()
        assert len(writes(page))==3
        assert writes(page)[-1]['body']=={'kind':'node','id':uid,'expectedRevision':'13','alias':'Conflict attempt'}
        assert page.evaluate("expenseFixture.budget.nodes[0].alias")=='My alias'
        page.screenshot(path=evidence/'expense-cas-server-conflict.png')
        # Slot price-only writes preserve other values and the legacy date;
        # deliberate manual clear is its own partial mutation.
        form=opened(page,'slot-1');form.locator('input[type=number]').fill('701')
        button(form,'Сохранить').click();expect(form).to_have_count(0)
        assert writes(page)[-1]=={'op':'expenseSlot','method':'PUT','body':{'id':1,'expectedRevision':'20','price':'701 ₽ / месяц'}}
        assert page.evaluate("expenseFixture.budget.slots[0].dueSource")=='legacy_name'
        form=opened(page,'slot-1');form.locator('input[type=date]').fill('')
        button(form,'Сохранить').click();expect(form).to_have_count(0)
        assert writes(page)[-1]['body']=={'id':1,'expectedRevision':'21','due':''}
        assert page.evaluate("expenseFixture.budget.slots[0].dueSource")=='manual'
        # Old/rolled-back BFF has no revision. The row still opens, but no
        # unprotected fallback write is allowed from this new client.
        background(page,"""()=>{
          const row=expenseFixture.budget.nodes[1];
          delete row.expenseRevision;row.name='Old backend row'
        }""")
        expect(page.locator('#p'+other_id)).to_contain_text('Old backend row')
        form=opened(page,other_id)
        expect(form.get_by_text('Сервер пока не подтвердил версию строки.',exact=False)).to_be_visible()
        expect(button(form,'Сохранить')).to_be_disabled()
        assert len(writes(page))==5 and not errors,errors
        print('EXPENSE_CAS_UI_PASS stale_refresh=1 preserved_draft=1 touched_only=2 duplicate_refused=1 server_conflict=1 slot_partial_clear=2 old_backend_readonly=1 writes=5',flush=True)
    finally:
        if sys.exc_info()[0]:
            page.screenshot(path=evidence/'expense-cas-failed.png')
            print('Page errors',errors,flush=True)
        page.close();browser.close()
