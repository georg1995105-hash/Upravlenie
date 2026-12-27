"""Exercise the shipped React UI with a fake native bridge. No CONTROL/VPS endpoints."""
import os
import sys
from pathlib import Path
from playwright.sync_api import sync_playwright

assets = Path(sys.argv[1])
shim = r"""
window.reads = []; window.writes = []; window.holdRead = false;
window.row = {id:'lab',name:'Lab',ip:'192.0.2.1',currentPort:22,newPort:6187,
 state:'review',stage:'node',retryAvailable:true};
window.Device = {
 theme: () => 'tide', locked: () => false, copy: () => {}, shareDiagnosis: () => {},
 request(id, raw) {
  const {op, body, method} = JSON.parse(raw);
  if (op === 'vpsWorkflowStatus') {
   reads.push({id,scope:body?.workflowId ?? null});
   if (holdRead) { holdRead = false; window.held = id; return; }
   setTimeout(() => answer(id,JSON.stringify({enabled:true,canEnroll:true,items:[{...row}]})),0);
  } else if (method === 'POST' && op.startsWith('vps')) {
   writes.push({id,op,body}); window.writeId=id;
  } else {
   const result = op==='login'?{authorized:true}: op==='nodes'?{nodes:[],demo:null}:{};
   setTimeout(() => answer(id,JSON.stringify(result)),0);
  }
 }
};
window.setHidden = hidden => {
 Object.defineProperty(document,'hidden',{configurable:true,get:()=>hidden});
 document.dispatchEvent(new Event('visibilitychange'));
};
"""
with sync_playwright() as pw:
    chrome=os.environ.get('CHROME_BIN')
    browser=pw.chromium.launch(**({'executable_path':chrome} if chrome else {}), args=['--no-sandbox'])
    ctx=browser.new_context()
    page=ctx.new_page()
    page.set_default_timeout(6500)
    page.set_content('<meta charset="utf-8"><div id="root"></div>')
    page.evaluate(shim)
    page.evaluate("location.hash='#servers/lab'")
    page.add_style_tag(path=assets/'app.css')
    page.add_script_tag(path=assets/'app.js')
    page.wait_for_function("window.reads.length>0 && !!document.querySelector('.serverIdentity')")
    refresh=page.locator('.serverIdentity button')
    page.wait_for_function("!document.querySelector('.serverIdentity button').disabled")
    count=lambda: page.evaluate('reads.length')
    writes=lambda: page.evaluate('writes.length')
    assert count()==1 and page.evaluate("reads[0].scope")== 'lab'
    page.evaluate('holdRead=true'); refresh.click()
    page.wait_for_function('window.held!==undefined')
    held_count=count()
    ctx.set_offline(True)
    page.get_by_text('Нет связи с CONTROL.',exact=False).wait_for()
    assert refresh.is_disabled()
    assert page.get_by_text('Показаны последние данные.',exact=False).count()==1
    page.evaluate("answer(held,JSON.stringify({enabled:true,canEnroll:true,items:[]}))")
    # Two periods elapse with no status requests and the previous selection remains.
    page.wait_for_timeout(20500)
    assert count()==held_count and page.evaluate("location.hash")== '#servers/lab'
    assert page.get_by_text('Нет связи с CONTROL.',exact=False).is_visible()
    page.evaluate('setHidden(true)')
    ctx.set_offline(False); page.wait_for_timeout(120)
    assert count()==held_count
    page.evaluate('setHidden(false)')
    page.wait_for_function("!document.querySelector('.serverIdentity button').disabled")
    assert count()==held_count+1 and not page.get_by_text('Нет связи с CONTROL.',exact=False).count()
    page.evaluate("window.dispatchEvent(new Event('online'));setHidden(false)")
    assert count()==held_count+1
    # Link flaps; callback from an earlier network may not overwrite a newer reply.
    page.evaluate('holdRead=true'); refresh.click(); page.wait_for_function('holdRead===false')
    count_before=count()
    ctx.set_offline(True); page.get_by_text('Нет связи',exact=False).wait_for()
    ctx.set_offline(False); page.wait_for_function("!document.querySelector('.serverIdentity button').disabled")
    page.evaluate("answer(held,JSON.stringify({enabled:true,canEnroll:true,items:[]}))")
    page.wait_for_timeout(120)
    assert count()==count_before+1 and not page.get_by_text('Сервер пока отсутствует',exact=False).count()
    assert writes()==0
    print('PASS: actual Servers UI; mount dedup, offline status/cache, two poll periods silent, hidden reconnect, duplicate events, late response; zero writes')
    # A specific command may already have reached the server when connectivity drops.
    # Invoke only the in-process fake bridge through the normal editor. Never replay it.
    page.evaluate("location.hash='#servers/new'")
    page.get_by_label('Название в CONTROL').fill('offline test')
    page.get_by_label('IP-адрес').fill('192.0.2.77')
    page.get_by_label('Текущий SSH-порт').fill('22')
    page.get_by_role('button',name='Добавить VPS').click()
    page.wait_for_function('writes.length===1')
    ctx.set_offline(True)
    page.get_by_text('Нет связи с CONTROL.',exact=False).wait_for()
    before=count()
    ctx.set_offline(False)
    page.wait_for_function('n=>reads.length===n+1',arg=before)
    assert writes()==1
    page.evaluate("answer(writeId,JSON.stringify({error:'offline'}))")
    page.wait_for_function("!document.querySelector('.serverIdentity button').disabled")
    assert writes()==1 and page.evaluate("writes[0].op==='vpsStartWorkflow'")
    print('PASS: interrupted operation is reconciled via GET; exactly one fixture POST, no real devices')
    browser.close()
