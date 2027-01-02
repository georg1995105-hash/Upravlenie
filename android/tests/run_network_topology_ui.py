#!/usr/bin/env python3
"""Actual bundled diagnostics UI, synthetic Device bridge, no network/production.
Intended for GitHub-hosted Chrome/Playwright only. No native/APK conclusions.
"""
import argparse
import os
import shutil
from pathlib import Path

from playwright.sync_api import sync_playwright, expect


BRIDGE = r"""() => {
  const calls = [], pending = new Map(), intervals = new Map()
  // Keep the genuine callbacks and lifetime; invoke the known 30s UI-age
  // callback once on demand rather than spending another hosted 30s.
  const realInterval=window.setInterval.bind(window), realClear=window.clearInterval.bind(window)
  window.setInterval=(callback,delay,...args)=>{
    const handle=realInterval(callback,delay,...args)
    if(delay===30000&&typeof callback==='function') intervals.set(handle,()=>callback(...args))
    return handle
  }
  window.clearInterval=(handle)=>{intervals.delete(handle);return realClear(handle)}
  const now = () => Math.floor(Date.now()/1000)
  const roles = ['FI','NL','PL','DE','RU','CDN']
  const services = ['vpn','control','panel','shop','bot','dns','tls','app']
  const fixture = (kind) => {
    const at = now()
    const value = {
      schema:1, at, complete:false, trafficState:'not_verified', trafficEdges:[], actionsAllowed:false,
      management:{state:'configured',source:'control-roster-cache',observedAt:at,items:[
        {id:'a'.repeat(64),alias:'fixture-direct',declaredSshRoute:'direct',monitorObservation:'ok',observedAt:at,routeVerified:false},
        {id:'b'.repeat(64),alias:'fixture-proxy',declaredSshRoute:'proxy_declared',monitorObservation:'unknown',observedAt:null,routeVerified:false},
      ]},
      dns:{state:'partial',source:'cloud_inventory',providerAt:at,resolverAt:at,
        complete:false,listed:kind==='fresh'?7:6,total:21,nlPhase:'primary',
        roles:roles.map(id=>({id,purpose:id==='CDN'?'cdn_alias':'ingress',provider:'partial',
          resolver:id==='CDN'?'unknown':'match',visibleCount:1,visibleTarget:'match',proxied:false,
          evidenceConflict:false,sites:id==='CDN'?{PANEL:'unknown',BEGET:'unknown'}:{PANEL:'match',BEGET:'match'}}))},
      services:services.map(id=>({id,state:'ok',observedAt:at}))
    }
    if (kind==='malformed') value.trafficEdges.push({from:'FI',to:'CDN',verified:true})
    if (kind==='fresh') Object.assign(value.dns.roles[0],{provider:'partial',visibleTarget:'diff',
      resolver:'match',evidenceConflict:true})
    return value
  }
  window.__networkQA = {
    calls, ids:()=>Array.from(pending.keys()),
    tickAge(){const callbacks=Array.from(intervals.values());for(const callback of callbacks) callback();return callbacks.length},
    respond(id,kind){
      if (!pending.delete(id)) throw Error('unknown fixture request '+id)
      window.answer(id,JSON.stringify(fixture(kind)))
    },
    setOnline(value){
      Object.defineProperty(navigator,'onLine',{configurable:true,get:()=>value})
      window.dispatchEvent(new Event(value?'online':'offline'))
    },
    setHidden(value){
      Object.defineProperty(document,'hidden',{configurable:true,get:()=>value})
      Object.defineProperty(document,'visibilityState',{configurable:true,get:()=>value?'hidden':'visible'})
      document.dispatchEvent(new Event('visibilitychange'))
    }
  }
  window.Device = {
    theme:()=> 'tide',
    locked:()=> true,
    version:()=>JSON.stringify({name:'1.1.27',code:31}),
    paymentsEnabled:()=>false, paymentsStatus:()=> '{}', serviceEventState:()=> '{}',
    request(id,raw){
      const {op,method,body}=JSON.parse(raw)
      calls.push({id,op,method,body:body===undefined?'[missing]':body})
      if(op==='networkTopology'){
        if(pending.has(id)) throw Error('duplicate fixture request')
        pending.set(id,true); return
      }
      const result = (
        op==='login'?{authorized:true}:
        op==='nodes'?{nodes:[],demo:true}:
        op==='healthSummary'?{schema:1,at:now(),items:[]}:
        {error:'fixture: operation unavailable'}
      )
      setTimeout(()=>window.answer(id,JSON.stringify(result)),0)
    },
  }
}"""


OPEN = 'Сеть и DNS'
CLOSE = 'Свернуть сведения о сети'
ROUTES = 'Публичные маршруты не подтверждены'
EMPTY = 'Данные топологии пока недоступны.'
PARTIAL = 'Состав зоны проверен частично'


def button(page, title):
    return page.get_by_role('button', name=title, exact=True)


def topology(page):
    return page.locator('.networkTopology')


def count(page):
    return page.evaluate("window.__networkQA.calls.filter(c=>c.op==='networkTopology').length")


def verify_count(page, expected):
    calls = page.evaluate("window.__networkQA.calls.filter(c=>c.op==='networkTopology')")
    assert len(calls) == expected, calls
    assert all(c['method'] == 'GET' and c['body'] is None for c in calls), calls


def verify_no_write(page):
    # login/nodes/background legacy reads are not topology writes; none of
    # these synthetic UI interactions may dispatch a mutating topology op.
    assert page.evaluate("""() => window.__networkQA.calls.every(c=>
      c.op==='networkTopology'?c.method==='GET'&&c.body===null:
      !/topology/i.test(c.op||''))"""), 'unexpected topology operation'
    # Existing app may authenticate by a normal login operation; no new
    # native write is expected from this diagnostics-only interaction.
    writes = page.evaluate("""() => window.__networkQA.calls.filter(c=>
      ['POST','PUT','PATCH','DELETE'].includes(c.method)&&c.op!=='login')""")
    assert not writes, writes


def request(page, trigger):
    before = count(page)
    trigger.click()
    page.wait_for_function(
        """expected=>window.__networkQA.calls.filter(c=>c.op==='networkTopology').length>=expected""",
        arg=before+1,
    )
    verify_count(page, before+1)
    pending = page.evaluate('window.__networkQA.ids()')
    assert pending, 'expected pending networkTopology read'
    return pending[-1]


def reply(page, request_id, kind):
    page.evaluate("([id,kind])=>window.__networkQA.respond(id,kind)", [request_id,kind])


def no_read(page, expected):
    # Let queued native answer/React effect/visibility callbacks finish.
    page.wait_for_timeout(200)
    verify_count(page, expected)


def assert_partial(page, fresh=False):
    section = topology(page)
    expect(section).to_be_visible()
    expect(section.get_by_text(ROUTES,exact=True)).to_be_visible()
    expect(section.get_by_text(PARTIAL,exact=True)).to_be_visible()
    expect(section.get_by_text(f'Получено {7 if fresh else 6} из 21 записей',exact=True)).to_be_visible()
    evidence=section.get_by_role('list',name='Подтверждения DNS по ролям')
    expect(evidence.get_by_role('listitem')).to_have_count(6)
    expect(evidence.get_by_text('Видимое значение совпадает',exact=True)).to_have_count(5 if fresh else 6)
    expect(evidence.get_by_text('Противоречие',exact=True)).to_have_count(1 if fresh else 0)
    expect(section.get_by_text('Видимое значение отличается',exact=True)).to_have_count(1 if fresh else 0)
    expect(section.get_by_text('Связь CONTROL (SSH)',exact=True)).to_be_visible()
    expect(section.get_by_text('fixture-direct',exact=True)).not_to_be_visible()
    section.locator('summary').click()
    expect(section.get_by_text('fixture-direct',exact=True)).to_be_visible()
    expect(section.get_by_text('Прямой SSH (настройка)',exact=True)).to_be_visible()
    expect(section.get_by_text('Особый маршрут SSH указан',exact=True)).to_be_visible()
    expect(section.get_by_text('Из текущей конфигурации SSH, не маршрут VPN. Прокси-цепочка не проверена.',exact=True)).to_be_visible()
    # Return details to initial collapsed state so next fixture uses same UI.
    section.locator('summary').click()


def open_page(browser, js, css):
    page=browser.new_page(viewport={'width':393,'height':852},device_scale_factor=1)
    errors=[]
    page.on('pageerror',lambda error:errors.append(str(error)))
    page.route('**/*',lambda route:route.abort())
    page.set_content('<meta charset="utf-8"><div id="root"></div>')
    page.add_style_tag(path=str(css))
    page.evaluate(BRIDGE)
    page.evaluate("location.hash='diagnostics'")
    page.add_script_tag(path=str(js))
    expect(button(page,OPEN)).to_be_visible()
    expect(topology(page)).to_have_count(0)
    no_read(page,0)
    return page,errors


def close_page(page, errors):
    verify_no_write(page)
    assert not errors, errors
    page.close()


def main_flow(browser, js, css, screenshot):
    page,errors=open_page(browser,js,css)
    try:
        # First deliberate open exactly one read. Ordinary mount is quiet.
        id1=request(page,button(page,OPEN))
        reply(page,id1,'partial')
        assert_partial(page)
        assert page.evaluate('window.__networkQA.tickAge()')>0,'expected installed UI-age timer'
        no_read(page,1)

        # Manual refresh returns invalid authority. No old positive data and
        # no guessed route/graph survive the invalid DTO.
        id2=request(page,topology(page).get_by_role('button',name='Обновить',exact=True))
        reply(page,id2,'malformed')
        expect(topology(page).get_by_text(EMPTY,exact=True)).to_be_visible()
        expect(topology(page).get_by_text(ROUTES,exact=True)).to_be_visible()
        expect(topology(page).get_by_text(PARTIAL,exact=True)).to_have_count(0)
        expect(topology(page).get_by_role('list',name='Подтверждения DNS по ролям')).to_have_count(0)
        no_read(page,2)

        id3=request(page,topology(page).get_by_role('button',name='Обновить',exact=True))
        reply(page,id3,'fresh')
        assert_partial(page,fresh=True)
        no_read(page,3)
        if screenshot:
            screenshot.parent.mkdir(parents=True,exist_ok=True)
            page.screenshot(path=str(screenshot),full_page=True)

        # Close during a delayed manual refresh. Its native answer may
        # still arrive; it cannot re-open or populate a new section.
        id4=request(page,topology(page).get_by_role('button',name='Обновить',exact=True))
        button(page,CLOSE).click()
        expect(topology(page)).to_have_count(0)
        expect(button(page,OPEN)).to_be_visible()
        reply(page,id4,'fresh')
        no_read(page,4)
        expect(topology(page)).to_have_count(0)
        id5=request(page,button(page,OPEN))
        expect(topology(page).get_by_text(PARTIAL,exact=True)).to_have_count(0)
        reply(page,id5,'partial')
        assert_partial(page)
        button(page,CLOSE).click()
        expect(topology(page)).to_have_count(0)
        no_read(page,5)
    finally:
        close_page(page,errors)


def invalidation_flow(browser, js, css, event):
    page,errors=open_page(browser,js,css)
    try:
        id1=request(page,button(page,OPEN))
        reply(page,id1,'partial')
        assert_partial(page)
        id2=request(page,topology(page).get_by_role('button',name='Обновить',exact=True))
        if event=='offline':
            page.evaluate("window.__networkQA.setOnline(false)")
        elif event=='hidden':
            page.evaluate("window.__networkQA.setHidden(true)")
        elif event=='unmount':
            # Real React navigation, not a component-only mock.
            page.evaluate("location.hash='home'")
        else:
            page.evaluate("(event)=>window.dispatchEvent(new Event(event))",event)
        expect(topology(page)).to_have_count(0)
        reply(page,id2,'fresh')
        no_read(page,2)
        expect(topology(page)).to_have_count(0)
        # Becoming connected/visible again is not a request. For lock/loss
        # the existing app can hide all diagnostics; no re-auth simulated.
        if event=='offline':
            page.evaluate("window.__networkQA.setOnline(true)")
        elif event=='hidden':
            page.evaluate("window.__networkQA.setHidden(false)")
        elif event=='unmount':
            page.evaluate("location.hash='diagnostics'")
        no_read(page,2)
        expect(topology(page)).to_have_count(0)
        if event in ('offline','hidden','unmount'):
            expect(button(page,OPEN)).to_be_visible()
            id3=request(page,button(page,OPEN))
            expect(topology(page).get_by_text(PARTIAL,exact=True)).to_have_count(0)
            reply(page,id3,'partial')
            assert_partial(page)
            no_read(page,3)
    finally:
        close_page(page,errors)


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--js',type=Path,required=True,help='actual bundled app.js')
    parser.add_argument('--css',type=Path,required=True,help='actual bundled app.css')
    parser.add_argument('--chrome',default=os.getenv('CHROME_BIN') or shutil.which('google-chrome') or shutil.which('chromium'))
    parser.add_argument('--screenshot',type=Path)
    args=parser.parse_args()
    assert args.js.is_file() and args.css.is_file(), 'actual bundle files required'
    assert args.chrome, 'GitHub-hosted Chrome binary required'
    with sync_playwright() as p:
        browser=p.chromium.launch(executable_path=args.chrome,headless=True,args=['--no-sandbox'])
        try:
            main_flow(browser,args.js,args.css,args.screenshot)
            print('PASS manual open, refresh, malformed-authority refusal, fresh read, close/late answer')
            for event in ('offline','hidden','pagehide','entryLockChanged','serviceAccessLost','hashchange','unmount'):
                invalidation_flow(browser,args.js,args.css,event)
                print(f'PASS {event}: clear/collapse, ignore late answer, no automatic read')
        finally:
            browser.close()


if __name__=='__main__':
    main()
