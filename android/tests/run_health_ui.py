"""GitHub-hosted synthetic bridge checks for the actual packaged UI assets."""
import sys
import json
import re
from datetime import datetime, timedelta, timezone
from pathlib import Path
from playwright.sync_api import sync_playwright, expect

assets, chrome, evidence = map(Path, sys.argv[1:4])
assert sys.argv[4:] in ([], ['--pending-help-only'], ['--repair-return-only'])
evidence.mkdir(parents=True, exist_ok=True)
def forecast_sample():
    today=datetime.now(timezone(timedelta(hours=3))).date()
    raw=Path(__file__).with_name('expense-forecast-fixture.json').read_text(encoding='utf-8')
    for day in (9,12,21):
        raw=raw.replace(f'@D{day:02d}@',(today+timedelta(days=day)).isoformat())
    assert '@D' not in raw
    return json.loads(raw)

BRIDGE = r"""
() => {
  const now = Math.floor(Date.now()/1000)
  const bot = {key:'bot', state:'failed', source:'Монитор бота', attemptAt:now,successAt:now-300,
    period:30, maxAge:120, observed:'Обнаружен сбой', expected:'Обработчик отвечает',
    reason:'Проверка выявила ошибку', confidence:'confirmed', evidence:'Контейнер и обработчик'}
  const nodes = ['aa','bb'].map((uuid,i)=>({uuid, name:'Демо '+uuid, alias:'', cc:'', place:'',
    state:i?'Офлайн':'Онлайн',load:12,memory:30,service:'запуск не подтверждён', custom:'', url:''}))
  nodes.push({...nodes[0],uuid:'cc',name:'Демо cc',source:true,due:'2020-04-03T00:00:00Z',service:'NEVER_RENDER',uptime:10},
    {...nodes[0],uuid:'dd',name:'Демо dd',service:'работает',uptime:10})
  window.calls = []
  window.reply = {schema:1,at:now,items:[bot]}
  window.Device = {
    theme:()=> 'tide', locked:()=>true, version:()=>JSON.stringify({name:'1.1.26',code:30}),
    inspectRepair(row,revision,passport){
      if(window.offered)throw Error('unexpected extra plan request')
      window.offered={row,revision,passport}
    },
    serviceRepairView:()=>JSON.stringify(window.repairView||{busy:false,notice:''}),
    localOperationHistory:()=>JSON.stringify(window.localHistory||[]),
    paymentsEnabled:()=>false, paymentsStatus:()=>'{}',
    request(id, raw) {
      const {op,method,body} = JSON.parse(raw)
      window.calls.push({op,method,body})
      let value = {error:'Тестовый ответ отсутствует'}
      if (op==='login') value={authorized:true}
      if (op==='nodes') value={nodes:nodes.map(n=>n.uuid==='dd'&&window.lostNode?{...n,state:'Офлайн',uptime:0}:n),demo:true}
      if (op==='healthSummary') value=window.reply
      if (op==='controlServerRoster') {
        const sample={registered:true,reachability:'unknown',observedStatus:'unknown',observedAt:null}
        value={schema:1,source:'control-ssh-registry-v1',sourceRevision:'c'.repeat(64),generatedAt:now,expiresAt:now+1200,
          complete:true,canRegister:false,canDetach:false,control:{...sample,id:'CONTROL',alias:'CONTROL',managementAdmission:'self'},
          items:[{...sample,id:'b'.repeat(64),address:'192.0.2.33',alias:'sample-test',port:22,
          managementAdmission:window.noServiceGrant?'not_admitted':'allowed',routeKind:'direct',canDetach:false}]}
      }
      if(op==='controlServerRoster'&&window.delayRegistration){
        window.delayRegistration=false
        window.finishRegistration=()=>window.answer(id,JSON.stringify(value))
        return
      }
      if(op==='serviceRepairAvailability'){
        const at=Math.floor(Date.now()/1000)
        value={schema:1,view:op,scenario:'vpn.start.stopped',status:'available',reason:'ready',sources:[],
          rowId:'b'.repeat(64),sourceRevision:'c'.repeat(64),passportAt:window.roleSurveyAt,observedAt:[at-4,at-2],checkedAt:at,
          expiresAt:at+3,repairRef:'a'.repeat(64),canPrepare:true,execute:false,requiresConfirmation:true}
        if(window.stopCase==='blocked')Object.assign(value,{status:'blocked',reason:'intentional_stop',canPrepare:false,
          rowId:null,sourceRevision:null,passportAt:null,observedAt:[],checkedAt:null,expiresAt:null,repairRef:null})
        if(window.stopCase==='delay'){
          window.finishService=()=>window.answer(id,JSON.stringify(value))
          return
        }
      }
      if(op==='serverPassports'){
        const at=Math.floor(Date.now()/1000)
        value={"schema":1,"view":"serverPassports","status":"partial","reason":"incomplete","checkedAt":1800000000,"expiresAt":1800000120,"sourceRevision":"cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc","items":[{"rowId":"CONTROL","surveyedAt":1800000000,"os":"debian","version":"12","cpu":"aarch64","cores":4,"ramBytes":4294967296,"diskBytes":10737418240,"diskFreeBytes":7516192768,"services":[],"containers":["agent"],"roles":[{"purpose":"control","activeVpn":null}]},{"rowId":"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb","surveyedAt":1800000000,"os":"ubuntu","version":"24.04","cpu":"x86_64","cores":4,"ramBytes":4294967296,"diskBytes":10737418240,"diskFreeBytes":7516192768,"services":["dns","web"],"containers":[],"roles":[{"purpose":"vpn","activeVpn":null}]}]}
        value.checkedAt=at
        value.expiresAt=at+(window.passportCase==='short'?2:120)
        value.items.forEach(row=>row.surveyedAt=at)
        if(window.passportCase==='active'){
          value.status='ok';value.reason='ok'
          value.checkedAt=window.roleSurveyAt=at-10;value.expiresAt=at+110
          value.items.forEach(row=>row.surveyedAt=at-10)
          value.items[1].roles[0].activeVpn=true;value.items[1].containers=['vpn']
        }
        if(window.passportCase==='foreign')value.sourceRevision='a'.repeat(64)
        if(window.passportCase==='wrongRow')value.items[1].rowId='e'.repeat(64)
        if(window.passportCase==='extra')value.items[0].note='NEVER_RENDER'
        if(window.passportCase==='old')value={error:'UNKNOWN_OPERATION'}
        if(window.passportCase==='delay'){
          window.finishSurvey=()=>window.answer(id,JSON.stringify(value))
          return
        }
      }
      if(op==='paymentReview') value=window.sampleReview||{...{"schema":1,"windowDays":7,"complete":false,"panelChecked":true,"providerChecked":false,"methodAvailable":null,"total":5,"counts":{"withoutAccess":1,"period":1,"tariff":1,"uncertain":1,"historical":1,"other":0,"resolved":1}},checkedAt:now,validUntil:now+2100}
      if(op==='recoveryCatalog') value={
        schema:1,at:now,independent:false,restoreAllowed:false,
        sources:['control','db','standby','nodes','restored','panel-restored','heartbeat'].map(key=>
          {
           const copy=['control','db','standby','nodes'].includes(key)
           const n=key==='db'?3:copy?1:0
           return {key,at:now-50,maxAge:({db:4500,standby:97200,control:86400,nodes:96000,heartbeat:210})[key]||691200,
             freshness:'fresh',stage:copy?'verified':key==='heartbeat'?'probe':'partial',
             history:Array.from({length:n},(_,i)=>({at:now-50-3600*i,current:i===0})),
             count:n||null,gaps:key==='heartbeat'?['observation']:[]}
          }),
        offsite:['nl','pl'].map(key=>({key,at:now-50,maxAge:86400,state:'verified',count:1})),
        roles:['control','monitor','panel','shop','vpn','shadow','owner'].map(key=>({key,state:'blocked',gaps:['full_trial']}))
      }
      if (op==='teams') value={internal:[],external:[]}
      if (op==='subscriptions'||op==='history') value=[]
      if (op==='vpsWorkflowStatus') value={enabled:true,canEnroll:true,items:[
        {id:'sample',name:'Демо',ip:'',state:'review',mode:'safe',updatedAt:now}]}
      if (op==='shop') value={at:now,payments:[],clients:[]}
      if (op==='expenses'&&window.expenseSample&&method==='GET'&&body===null) value=window.expenseSample
      setTimeout(()=>window.answer(id,JSON.stringify(value)),0)
    }
  }
}
"""

def button(scope, name):
    return scope.get_by_role('button', name=name, exact=True)

def exercise(browser, width):
    page = browser.new_page(viewport={'width': width, 'height': 850})
    page.set_default_timeout(6000)
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.route('**/*', lambda route: route.abort())
    page.set_content('<meta charset="utf-8"><div id="root"></div>')
    page.add_style_tag(path=assets/'app.css')
    page.evaluate(BRIDGE)
    page.add_script_tag(path=assets/'app.js')
    sheet = page.get_by_role('dialog', name='Помощник')
    def help_panel():
        button(page,'Помощник').click()
        expect(sheet).to_be_visible()
    def close():
        button(sheet,'Закрыть помощника').click()
        expect(sheet).to_have_count(0)
    def navigate(route):
        page.evaluate('route=>{location.hash=route}',route)
    try:
        summary = page.get_by_role('region',name='Сводка')
        expect(summary).to_contain_text('Бот · Неисправно')
        assert page.evaluate("calls.filter(x=>x.op==='healthSummary')") == [
            {'op':'healthSummary','method':'GET','body':None}]
        shortcuts=page.get_by_role('region',name='Быстрые действия')
        expect(shortcuts.locator('a')).to_have_count(3)
        assert shortcuts.locator('a').evaluate_all("aa=>aa.map(a=>a.hash)") == ['#create','#search','#servers']
        expect(page.locator('.nodeSlot')).to_have_count(4)
        expect(page.locator('.healthRow,.healthIssue,.serviceEvents,.meters,.cpuStamp,.statLine,.eventItem')).to_have_count(0)
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth+1')
        assert page.locator('.nodeSlot').first.bounding_box()['y'] < 500
        page.screenshot(path=evidence/f'web-home-{width}.png')
        for mode in ('stone','taiga','iris'):
            page.evaluate("theme=>document.documentElement.dataset.color=theme",mode)
            assert page.evaluate('document.documentElement.scrollWidth <= innerWidth+1')
            page.screenshot(path=evidence/f'web-home-{mode}-{width}.png')
        page.evaluate("document.documentElement.dataset.color='tide'")
        summary.locator('.healthToggle').click()
        expect(summary.locator('.healthRow')).to_have_count(11)
        expect(page.locator('.nodeSlot,.shortcuts')).to_have_count(0)
        expect(page.locator('.diagPages a[aria-current=page]')).to_have_text('Сервисы')
        page.screenshot(path=evidence/f'web-diagnostics-{width}.png')
        page.locator('a[href="#diagnostics/history"]').click()
        expect(page.locator('.diagPages a[aria-current=page]')).to_have_text('История')
        expect(page.get_by_text('Подписки и устройства',exact=True)).to_be_visible()
        expect(sheet).to_have_count(0)
        assert page.evaluate("window.goBack()")
        expect(page.locator('.summaryBar')).to_be_visible()
        page.evaluate("""() => {
          const time = Math.floor(Date.now()/1000)
          const state = window.eventFixture={permission:'denied',at:time,saving:true,events:[
            {seq:10,key:'bot',kind:'open',confirmedAt:time-2000,receivedAt:time,delivery:'history'},
            {seq:11,key:'bot',kind:'change',confirmedAt:time-15,receivedAt:time,delivery:'suppressed'},
            {seq:12,key:'bot',kind:'resolved',confirmedAt:time-4,receivedAt:time,delivery:'posted',postedAt:time,background:true}
          ]}
          Device.serviceEventState=()=>JSON.stringify(state)
          Device.readServiceEvent=seq=>{
            if(seq!=='12')throw Error('wrong event')
            state.events[2].read=true
            return true
          }
          Device.serviceEventSettings=()=>window.promptRequested=true
          window.dispatchEvent(new Event('entryLockChanged'))
        }""")
        expect(summary.locator('.summaryBell')).to_have_attribute('aria-label','События сервисов · 3')
        summary.locator('.summaryBell').click()
        expect(page.locator('.diagPages a[aria-current=page]')).to_have_text('События')
        eventPage=page.get_by_role('region',name='События')
        events=eventPage.locator('.serviceEvents')
        expect(events).to_contain_text('Доступно при открытии')
        expect(events.locator('.eventToggle')).to_have_attribute('aria-expanded','true')
        events.locator('.eventToggle').click()
        expect(events.locator('.eventItem')).to_have_count(0)
        events.locator('.eventToggle').click()
        expect(events).to_contain_text('Только история')
        expect(events).to_contain_text('Оповещение подавлено источником')
        expect(events).to_contain_text('Доставлено в Android · через 4 с')
        button(events,'Настроить уведомления').click()
        assert page.evaluate('window.promptRequested===true')
        events.locator('.eventItem').first.get_by_role('button').click()
        expect(events.locator('.eventItem').first).to_contain_text('Прочитано')
        expect(events.locator('.eventToggle')).to_contain_text('События сервисов · 2')
        page.evaluate("""() => {
          Object.assign(eventFixture,{permission:'allowed',problem:'lost',gapAt:eventFixture.at})
          window.dispatchEvent(new Event('entryLockChanged'))
        }""")
        expect(events).to_contain_text('Позиция чтения сохранена')
        expect(events).to_contain_text('Экономия заряда')
        expect(events).to_contain_text('Часть истории пропущена')
        assert events.evaluate('e=>e.scrollWidth<=e.clientWidth+1')
        events.scroll_into_view_if_needed()
        page.screenshot(path=evidence/f'web-events-{width}.png')
        page.evaluate("""() => {
          eventFixture.problem='denied'
          window.dispatchEvent(new Event('serviceAccessLost'))
        }""")
        expect(eventPage).to_contain_text('Доступ к событиям закрыт')
        expect(eventPage.locator('.eventItem')).to_have_count(0)
        page.evaluate("""() => {
          window.dispatchEvent(new Event('entryLockChanged'))
        }""")
        expect(eventPage).to_contain_text('Доступ к событиям закрыт')
        expect(eventPage.locator('.eventToggle')).to_have_count(0)
        page.evaluate("""() => {
          delete Device.serviceEventState
          window.dispatchEvent(new Event('entryLockChanged'))
        }""")
        expect(eventPage).not_to_contain_text('Доступ к событиям закрыт')
        page.locator('.diagPages a[href="#diagnostics"]').click()
        expect(summary.locator('.healthRow')).to_have_count(11)
        page.get_by_role('link',name='На главную').click()
        expect(page.locator('.summaryBar')).to_be_visible()
        unknown=page.locator('[data-node-id="cc"]')
        confirmed=page.locator('[data-node-id="dd"]')
        expect(unknown.locator('.signal')).to_have_text('Проверить')
        expect(confirmed.get_by_role('img',name='Нода доступна')).to_have_count(1)
        expect(unknown.locator('.billing')).to_contain_text('Дата из названия')
        expect(unknown.locator('.billing')).to_contain_text('03.04.2020')
        expect(unknown).not_to_contain_text('Срок истёк')
        button(unknown,'Проверить').click()
        expect(unknown.locator('.result')).to_contain_text('Запуск Xray не подтверждён')
        expect(unknown).not_to_contain_text('NEVER_RENDER')
        page.evaluate("window.lostNode=true")
        button(confirmed,'Проверить').click()
        expect(confirmed.locator('.signal')).to_have_text('Офлайн')
        expect(confirmed.get_by_role('img',name='Нода доступна')).to_have_count(0)
        page.evaluate("window.lostNode=false")
        button(confirmed,'Проверить').click()
        expect(confirmed.get_by_role('img',name='Нода доступна')).to_have_count(1)
        button(page,'Список').click()
        expect(page.locator('.nodePerf,.meters,.cpuStamp,.statLine')).to_have_count(0)
        expect(unknown.locator('.nodeTerm')).to_have_text('Дата из названия · 03.04.2020')
        expect(unknown).not_to_contain_text('Срок истёк')
        expect(unknown.locator('.nodeState')).to_have_text('Проверить')
        expect(unknown.locator('.nodeState')).to_have_attribute('aria-label','Проверить')
        expect(confirmed.locator('.nodeState')).to_have_text('В сети')
        button(page,'Карточки').click()
        unknown.locator('.panelTop').click()
        expect(page.locator('.meters')).to_contain_text('CPU')
        expect(page.locator('.cpuStamp')).to_be_visible()
        expect(page.locator('.statLine')).to_contain_text('Xray')
        page.screenshot(path=evidence/f'web-server-{width}.png')
        assert page.evaluate('window.goBack()')
        expect(page.locator('.nodeDeck.cards')).to_be_visible()
        summary.locator('.healthToggle').click()
        expect(summary.locator('.healthRow')).to_have_count(11)
        summary.locator('.healthRow').filter(has_text='Бот').click()
        expect(sheet).to_contain_text('Монитор бота')
        expect(sheet).to_contain_text('Контейнер и обработчик')
        button(sheet,'Поручить Codex').click()
        draft=sheet.get_by_label('Текст черновика')
        assert 'Монитор бота' not in draft.input_value() and '1.1.26' in draft.input_value()
        draft.fill('Сверить результат')
        button(sheet,'Предпросмотр').click()
        expect(sheet).to_contain_text('Сверить результат')
        expect(sheet).to_contain_text('Отправка недоступна')
        button(sheet,'Изменить черновик').click()
        expect(draft).to_have_value('Сверить результат')
        close()
        # A compact visible viewport and large text previously allowed the whole
        # modal, including the heading, to scroll out of reach.
        page.set_viewport_size({'width':width,'height':405})
        page.add_style_tag(content='dialog.healthSheet h2{font-size:25px} dialog.healthSheet .healthScroll{font-size:19px}')
        summary.locator('.healthRow').filter(has_text='Оплаты').click()
        button(sheet,'Сверка оплат').click()
        expect(sheet).to_contain_text('Нет подтверждения от платёжного сервиса')
        expect(sheet).to_contain_text('Оплата без выдачи доступа')
        expect(sheet).to_contain_text('Не совпал срок')
        expect(sheet).to_contain_text('Давняя выдача без подтверждения')
        page.screenshot(path=evidence/f'web-billing-{width}.png')
        page.evaluate("window.sampleReview={invalid:'DO_NOT_SHOW'}")
        button(sheet,'Обновить сверку').click()
        expect(sheet).to_contain_text('Отчёт недоступен')
        expect(sheet).not_to_contain_text('DO_NOT_SHOW')
        expect(sheet).not_to_contain_text('Оплата без выдачи доступа')
        page.evaluate("delete window.sampleReview")
        button(sheet,'Обновить сверку').click()
        expect(sheet).to_contain_text('Отчёт неполный')
        assert page.evaluate("calls.filter(r=>r.op==='paymentReview').length===3 && calls.filter(r=>r.op==='paymentReview').every(r=>r.method==='GET' && r.body===null)")
        close()
        summary.locator('.healthRow').filter(has_text='Резервные копии').click()
        expect(sheet).to_be_visible()
        def visible_header():
            assert sheet.evaluate('''d=>{
              const a=d.querySelector("h2").getBoundingClientRect()
              const b=d.querySelector("button").getBoundingClientRect()
              const y=window.visualViewport.offsetTop
              return Math.min(a.top,b.top)>=y&&Math.max(a.bottom,b.bottom)<=y+window.visualViewport.height &&
                d.scrollWidth<=d.clientWidth+1
            }''')
        visible_header()
        button(sheet,'Проверить копии').click()
        expect(sheet).to_contain_text('NL-CDN')
        expect(sheet).to_contain_text('Наблюдение не подтверждает восстановление')
        expect(sheet).to_contain_text('Нет полного испытания')
        assert page.evaluate("calls.filter(x=>x.op==='recoveryCatalog').length") == 1
        sheet.locator('.healthScroll').evaluate('el=>el.scrollTop=el.scrollHeight')
        visible_header()
        page.screenshot(path=evidence/f'web-catalog-compact-{width}.png')
        button(sheet,'Обновить каталог').click()
        page.wait_for_function("calls.filter(x=>x.op==='recoveryCatalog').length===2")
        visible_header()
        close()
        page.set_viewport_size({'width':width,'height':850})
        page.context.set_offline(True)
        expect(summary).to_contain_text('Сохранено')
        help_panel()
        button(sheet,'Выполнить').click()
        expect(button(sheet,'Обновить сводку')).to_be_disabled()
        button(sheet,'Что делать?').click()
        expect(sheet).to_contain_text('Когда остановиться')
        close()
        page.evaluate("reply.items[0].reason='<script>UNKNOWN_TEXT</script>'")
        page.context.set_offline(False)
        expect(summary).to_contain_text('Проверено частично')
        help_panel()
        expect(sheet).not_to_contain_text('UNKNOWN_TEXT')
        close()
        page.evaluate("window.reply={error:'UNKNOWN_TEXT'}")
        button(summary,'Обновить сводку').click()
        expect(summary).to_contain_text('Сводка недоступна')
        expect(summary).not_to_contain_text('UNKNOWN_TEXT')
        navigate('node/cc')
        expect(page.locator('.page-title')).to_have_text('Демо cc')
        button(page.locator('.node-actions'),'Проверить').click()
        expect(page.locator('p.result[aria-live="polite"]')).to_contain_text('Запуск Xray не подтверждён')
        expect(page.locator('body')).not_to_contain_text('NEVER_RENDER')
        navigate('node/aa')
        expect(page.locator('.page-title')).to_have_text('Демо aa')
        help_panel()
        expect(sheet).to_contain_text('Панель видит ноду')
        navigate('node/bb')
        expect(sheet).to_have_count(0)
        expect(page.locator('.page-title')).to_have_text('Демо bb')
        help_panel()
        expect(sheet).to_contain_text('По данным панели нода недоступна')
        button(sheet,'Выполнить').click()
        count = page.evaluate("calls.filter(x=>x.op==='nodes').length")
        button(sheet,'Проверить ноду').click()
        page.wait_for_function("n=>calls.filter(x=>x.op==='nodes').length>n",arg=count)
        expect(sheet).to_have_count(0)
        # Keep the existing app usable if the optional operation is unavailable.
        for route,heading,guide_title in [
            ('servers','Серверы','Серверы'),
            ('servers/new','Подготовка VPS','Подготовка сервера'),
            ('servers/sample','Серверы','Серверы'),
            ('settings','Настройки','Настройки'),
            ('history','История действий','История действий'),
            ('create','Создать подписку','Создание подписки'),
            ('edit/1','Изменить или продлить','Изменение подписки'),
            ('search','Подписки','Подписки'),
            ('shop','Магазин','Магазин'),
            ('expenses','Расходы','Расходы')
        ]:
            navigate(route)
            print('Checking',route,heading,guide_title,flush=True)
            expect(page.locator('h1.page-title')).to_have_text(heading)
            if route=='servers':
                passport=page.locator('.controlRosterRow .serverPassport')
                passport.locator('summary').click()
                expect(passport).to_contain_text('Есть допуск к управлению.')
                expect(passport).to_contain_text('Сначала требуется отдельный отзыв')
                button(passport,'Сверить с CONTROL').click()
                expect(passport).to_contain_text('Регистрация совпадает')
                expect(page.get_by_text('Отвязать от CONTROL',exact=True)).to_have_count(0)
                page.screenshot(path=evidence/f'web-passport-{width}.png')
                assert not page.evaluate("calls.some(x=>x.op==='serverPassports')")
                read=button(passport,'Сверить характеристики')
                read.click()
                expect(passport).to_contain_text('Ubuntu 24.04')
                expect(passport).to_contain_text('Активность VPN · неизвестна')
                expect(passport).to_contain_text('Контейнеры · Не обнаружены')
                expect(passport).not_to_contain_text('Debian 12')
                expect(passport).to_contain_text('Сведения неполные.')
                passport.scroll_into_view_if_needed()
                assert passport.evaluate("e=>e.scrollWidth<=e.clientWidth+1")
                page.screenshot(path=evidence/f'web-survey-{width}.png')
                for case in ('foreign','wrongRow','extra','old'):
                    page.evaluate('mode=>window.passportCase=mode',case)
                    read.click()
                    expected='Характеристики пока недоступны.' if case=='old' else 'Сведения о сервере не подтверждены.'
                    expect(passport).to_contain_text(expected)
                    expect(passport).not_to_contain_text('Ubuntu')
                    expect(passport).not_to_contain_text('NEVER_RENDER')
                    expect(passport).to_contain_text('Регистрация совпадает')
                page.evaluate("window.passportCase='short'")
                read.click()
                expect(passport).to_contain_text('Ubuntu 24.04')
                expect(passport).to_contain_text('Срок проверки истёк.')
                expect(passport).not_to_contain_text('Ubuntu')
                page.evaluate("window.passportCase='delay'")
                read.click()
                page.wait_for_function("typeof window.finishSurvey==='function'")
                central=page.locator('.serverControl .serverPassport')
                central.locator('summary').click()
                button(central,'Сверить характеристики').click()
                expect(central).to_contain_text('Другая сверка характеристик ещё выполняется.')
                central.locator('summary').click()
                page.evaluate("window.dispatchEvent(new Event('entryLockChanged'));window.finishSurvey();window.passportCase=''")
                expect(passport).not_to_contain_text('Регистрация совпадает')
                assert page.evaluate("calls.filter(x=>x.op==='serverPassports').length") == 7
                page.evaluate('window.delayRegistration=true')
                button(passport,'Сверить с CONTROL').click()
                page.wait_for_function("typeof window.finishRegistration==='function'")
                page.evaluate("window.dispatchEvent(new Event('entryLockChanged'));window.finishRegistration()")
                expect(passport).not_to_contain_text('Регистрация совпадает')
                button(passport,'Сверить с CONTROL').click()
                expect(passport).to_contain_text('Регистрация совпадает')
                page.evaluate('window.originalWall=Date.now;Date.now=()=>window.originalWall()+5000')
                expect(passport).to_contain_text('Срок сверки регистрации истёк.')
                page.evaluate('Date.now=window.originalWall')
                expect(passport).not_to_contain_text('Регистрация совпадает')
                expect(read).to_be_enabled()
                expect(passport).not_to_contain_text('Ubuntu')
                read.click()
                expect(passport).to_contain_text('Ubuntu 24.04')
                passport.locator('summary').click()
                expect(passport).not_to_contain_text('Ubuntu')
                central.locator('summary').click()
                button(central,'Сверить характеристики').click()
                expect(central).to_contain_text('Debian 12')
                expect(central).not_to_contain_text('Ubuntu')
                assert central.evaluate("e=>e.scrollWidth<=e.clientWidth+1")
                assert page.evaluate("calls.filter(x=>x.op==='serverPassports').every(x=>x.method==='GET'&&x.body===null)")
                assert page.evaluate("calls.filter(x=>x.op==='serverPassports').length") == 9
                central.locator('summary').click()
                # A second manual survey returns an independently verified role.
                page.evaluate("window.passportCase='active'")
                passport.locator('summary').click()
                read.click()
                stop=button(passport,'Проверить остановку VPN')
                expect(stop).to_be_visible()
                assert not page.evaluate("calls.some(x=>x.op==='serviceRepairAvailability')")
                baseline=page.evaluate("calls.length")
                stop.click()
                expect(passport).to_contain_text('Остановка подтверждена дважды.')
                expect(passport).to_contain_text('Наблюдения ·')
                assert not page.evaluate('window.offered')
                button(passport,'Восстановить службу').click()
                assert page.evaluate("offered.row==='b'.repeat(64)&&offered.revision==='c'.repeat(64)&&offered.passport===roleSurveyAt")
                assert not page.evaluate("calls.some(x=>x.op==='serviceRepairExecute'||x.op==='serviceRepairPrepare')")
                page.screenshot(path=evidence/f'web-service-action-{width}.png')
                expect(passport).to_contain_text('Проверка устарела.',timeout=6000)
                expect(passport).not_to_contain_text('Остановка подтверждена дважды.')
                expect(passport).not_to_contain_text('Наблюдения ·')
                expect(button(passport,'Восстановить службу')).to_have_count(0)
                page.evaluate("window.stopCase='blocked'")
                stop.click()
                expect(passport).to_contain_text('Нет адресного подтверждения для этой ноды.')
                expect(passport).not_to_contain_text('Служба остановлена намеренно')
                page.evaluate("window.stopCase='delay'")
                stop.click()
                page.wait_for_function("typeof window.finishService==='function'")
                page.evaluate("window.dispatchEvent(new Event('entryLockChanged'));window.finishService()")
                expect(passport).not_to_contain_text('Остановка подтверждена дважды.')
                expect(passport).not_to_contain_text('Проверить остановку VPN')
                assert page.evaluate("n=>calls.slice(n).filter(x=>x.op==='serviceRepairAvailability').length===3 && calls.slice(n).every(x=>x.method==='GET'&&(x.op!=='serviceRepairAvailability'||x.body===null))",baseline)
                passport.locator('summary').click()
                print('SERVICE_WINDOW_PASS width',width,'reads=3 expiry=1 late=1',flush=True)
            if route=='servers/sample':
                expect(page.locator('.preparedDetailIdentity')).to_be_visible()
            elif route=='create':
                expect(page.locator('fieldset')).to_be_visible()
            elif route=='edit/1':
                expect(page.locator('.error').first).to_be_visible()
            elif route=='shop':
                expect(page.locator('.revenue')).to_be_visible()
            elif route=='search':
                expect(page.get_by_text('Нет подписок по этому фильтру')).to_be_visible()
            elif route=='history':
                expect(page.get_by_text('Пока нет действий')).to_be_visible()
                page.evaluate("""() => {
                    window.localHistory=[
                      {kind:'add',ref:'e'.repeat(12),status:'ROLLED_BACK',at:1700000000},
                      {kind:'vpn',ref:'1'.repeat(12),status:'COMMITTED',at:1700000001}]
                    window.dispatchEvent(new Event('repairStateChanged'))
                }""")
                region=page.get_by_role('region',name='Операции с серверами')
                expect(region).to_contain_text('Запуск службы VPN')
                expect(region).to_contain_text('Откат подтверждён')
                expect(region.locator('a')).to_have_count(0)
                assert region.evaluate('el=>el.scrollWidth<=el.clientWidth+1')
                page.screenshot(path=evidence/f'web-server-history-{width}.png')
            elif route=='expenses':
                expect(page.get_by_text('Тестовый ответ отсутствует').first).to_be_visible()
            help_panel()
            expect(sheet.locator('h2')).to_have_text(guide_title)
            if route=='servers/sample':
                expect(sheet).to_contain_text('Требуется проверка')
                page.screenshot(path=evidence/f'web-server-{width}.png')
            button(sheet,'Что делать?').click()
            expect(sheet).to_contain_text('Локальная справка')
            expect(sheet).to_contain_text('приложение 1.1.26')
            expect(sheet).to_contain_text('Когда остановиться')
            assert sheet.evaluate('el=>el.scrollWidth<=el.clientWidth+1')
            close()
        # The previous route checked a missing expense response. Retry in place.
        expect(page.get_by_text('Тестовый ответ отсутствует').first).to_be_visible()
        expect(page.get_by_text('Прогноз на 30 дней',exact=True)).to_have_count(0)
        sample=forecast_sample()
        before=page.evaluate("calls.filter(r=>r.op==='expenses').length")
        page.evaluate('data=>window.expenseSample=data',sample)
        button(page,'Повторить').click()
        title=page.get_by_text('Прогноз на 30 дней',exact=True)
        expect(title).to_be_visible()
        expect(page.get_by_text('Тестовый ответ отсутствует')).to_have_count(0)
        assert page.evaluate("calls.filter(r=>r.op==='expenses').length")>before
        details=page.locator('details').filter(has=page.locator('summary').filter(has_text='Показать сроки'))
        expect(details).to_have_count(1)
        toggle=details.locator('summary').filter(has_text='Показать сроки')
        toggle.click()
        expect(details).to_have_attribute('open','')
        expect(page.get_by_text('Нужна сверка у поставщика',exact=False).first).to_be_visible()
        for state in ('Без даты','Дата очищена','Без цены'):
            expect(details).to_contain_text(state)
        chosen=details.locator('button').filter(has_text='Норд-12')
        expect(chosen).to_have_count(1)
        expect(chosen).to_be_visible()
        # No exchange rate. Both currencies and their original amounts must be readable.
        text=details.inner_text()
        assert re.search(r'12[.,]50?',text) and ('$' in text or 'USD' in text)
        assert re.search(r'(?<!\d)8(?:[.,]00?)?(?!\d)',text) and ('€' in text or 'EUR' in text)
        assert details.evaluate('el=>el.scrollWidth<=el.clientWidth+1')
        assert chosen.evaluate('el=>el.scrollWidth<=el.clientWidth+1')
        title.evaluate('el=>el.scrollIntoView({block:"start"})')
        page.screenshot(path=evidence/f'web-forecast-{width}.png')
        chosen.click()
        target=sample['budget']['nodes'][0]
        form=page.locator('#p'+target['id']+' form')
        expect(form).to_be_visible()
        expect(form.locator('input[type=date]')).to_have_value(target['due'])
        expect(form.locator('input[type=number]')).to_have_value('12.50')
        expect(form.get_by_role('button',name='Сохранить',exact=True)).to_be_visible()
        expect(page.locator('#pservice-panel form')).to_have_count(0)
        assert form.evaluate('el=>el.scrollWidth<=el.clientWidth+1')
        assert not page.evaluate("calls.some(x=>x.op==='expenseRow'||x.op==='expenseSlot')")
        page.screenshot(path=evidence/f'web-forecast-editor-{width}.png')
        print('FORECAST_EDITOR_PASS width',width,'missing_retry=1 currencies=2 exact_id=1 writes=0',flush=True)
        # Reopen the same test server after management admission is revoked.
        page.evaluate('window.noServiceGrant=true')
        navigate('servers')
        expect(page.locator('h1.page-title')).to_have_text('Серверы')
        passport=page.locator('.controlRosterRow .serverPassport')
        passport.locator('summary').click()
        expect(passport).to_contain_text('Нет проверенного разрешения')
        button(passport,'Сверить характеристики').click()
        expect(passport).to_contain_text('Ubuntu 24.04')
        expect(passport.get_by_text('Проверить остановку VPN',exact=True)).to_have_count(0)
        expect(button(passport,'Восстановить службу')).to_have_count(0)
        expect(page.get_by_text('Отвязать от CONTROL',exact=True)).to_have_count(0)
        assert not page.evaluate("calls.some(x=>x.method!=='GET' && x.op!=='login')")
        assert not errors, errors
    finally:
        if sys.exc_info()[0]:
            page.screenshot(path=evidence/f'web-failed-{width}.png')
            print('Page errors',errors)
        page.close()


def pending_exercise(browser):
    page = browser.new_page(viewport={'width': 360, 'height': 850})
    page.set_default_timeout(10000)
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.route('**/*', lambda route: route.abort())
    page.set_content('<meta charset="utf-8"><div id="root"></div>')
    page.add_style_tag(path=assets/'app.css')
    page.evaluate(BRIDGE)
    page.evaluate(r"""
() => {
  const pending = {schema:1, operation:'detach', confirmAction:'DETACH_CONTROL_REGISTRATION_ONLY',
    planHash:'a'.repeat(64), nonce:'d'.repeat(32), alias:'sample-test', address:'192.0.2.33', port:22,
    rosterRevision:'c'.repeat(64), enrollmentId:'', serverId:'b'.repeat(64), outcome:'UNKNOWN'}
  let saved=JSON.stringify(pending)
  window.Device.controlRegistryPending=()=>saved
  window.Device.saveControlRegistryPending=v=>{saved=v;return true}
  window.Device.clearControlRegistryPending=()=>{throw Error('unexpected clear of an unresolved receipt')}
  const original=window.Device.request
  window.Device.request=function(id,raw){
    const value=JSON.parse(raw)
    if(value.op!=='controlServerStatus'){
      if(value.op==='controlServerCommit')throw Error('unexpected repeat of registration')
      return original.call(this,id,raw)
    }
    window.calls.push({op:value.op,method:value.method,body:value.body})
    setTimeout(()=>window.answer(id,JSON.stringify({status:'HOLD'})),0)
  }
  location.hash='servers'
}
""")
    page.add_script_tag(path=assets/'app.js')
    sheet = page.get_by_role('dialog', name='Помощник')
    pending = page.get_by_role('region',name='Незавершённая проверка операции CONTROL')
    status_calls = lambda: page.evaluate("calls.filter(r=>r.op==='controlServerStatus')")
    expected={'op':'controlServerStatus','method':'POST','body':{'planHash':'a'*64,'nonce':'d'*32}}
    def open_help():
        button(page,'Помощник').click()
        expect(sheet).to_be_visible()
        button(sheet,'Выполнить').click()
    def close_help():
        button(sheet,'Закрыть помощника').click()
        expect(sheet).to_have_count(0)
    try:
        # Wait for the existing one-time mount reconciliation. It stays HOLD.
        expect(pending).to_contain_text('CONTROL остановил операцию')
        expect(button(pending,'Проверить состояние')).to_be_enabled()
        assert status_calls()==[expected],status_calls()
        open_help()
        button(sheet,'Сверить сохранённую операцию').click()
        expect(sheet).to_have_count(0)
        page.wait_for_function("calls.filter(r=>r.op==='controlServerStatus').length===2")
        expect(button(pending,'Проверить состояние')).to_be_enabled()
        expect(pending).to_contain_text('Повтор записи не выполняется')
        assert status_calls()==[expected,expected],status_calls()
        # The same operation must not be inferred for a different server.
        open_help()
        page.evaluate("location.hash='servers/sample'")
        expect(sheet).to_have_count(0)
        expect(page.get_by_text('Демо',exact=False).first).to_be_visible()
        open_help()
        expect(button(sheet,'Сверить сохранённую операцию')).to_have_count(0)
        expect(button(sheet,'Обновить статус')).to_be_visible()
        close_help()
        # Offline, no action is deferred, even when the saved receipt is selected.
        before_offline=status_calls()
        page.context.set_offline(True)
        page.evaluate("location.hash='servers'")
        open_help()
        expect(sheet).to_contain_text('Нет сети. Действие не будет отложено.')
        expect(button(sheet,'Сверить сохранённую операцию')).to_be_disabled()
        close_help()
        assert status_calls()==before_offline,status_calls()
        assert not page.evaluate("calls.some(x=>x.op==='controlServerCommit')")
        assert not errors, errors
    finally:
        if sys.exc_info()[0]:
            page.screenshot(path=evidence/'web-helper-pending-failed.png')
            print('Page errors',errors)
        page.close()
    print('Contextual helper: exact saved status, HOLD receipt, no commit, route and offline fencing passed')


def repair_return_exercise(browser):
    page = browser.new_page(viewport={'width': 360, 'height': 850})
    page.set_default_timeout(10000)
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.route('**/*', lambda route: route.abort())
    page.set_content('<meta charset="utf-8"><div id="root"></div>')
    page.add_style_tag(path=assets/'app.css')
    page.evaluate(BRIDGE)
    page.evaluate(r"""
() => {
  const view={busy:true,notice:'Проверяем результат…',ref:'a'.repeat(12),status:'UNKNOWN',
    at:Math.floor(Date.now()/1000)}
  window.repairEnv={hidden:false,online:true,bridge:true}
  window.repairView=view
  window.repairQueries=[]
  Object.defineProperty(document,'hidden',{configurable:true,get:()=>repairEnv.hidden})
  Object.defineProperty(navigator,'onLine',{configurable:true,get:()=>repairEnv.online})
  Device.serviceRepairView=()=>repairEnv.bridge?JSON.stringify(repairView):'!'
  Device.reconcileRepair=()=>{
    if(repairEnv.hidden||!repairEnv.online||!repairEnv.bridge||repairView.busy||!repairView.ref)
      throw Error('reconcile without a current saved repair link')
    repairQueries.push(repairView.ref)
    repairView.busy=true
    window.dispatchEvent(new Event('repairStateChanged'))
  }
  Device.inspectRepair=()=>{throw Error('reconcile must not prepare a repair')}
  const original=Device.request
  Device.request=function(id,raw){
    const op=JSON.parse(raw).op
    if(op.startsWith('serviceRepair')&&op!=='serviceRepairAvailability')
      throw Error('reconcile must use the existing native repair link')
    return original.call(this,id,raw)
  }
  location.hash='servers'
}
""")
    page.add_script_tag(path=assets/'app.js')
    queries=lambda: page.evaluate('repairQueries')
    def transition(env=None, view=None, event='repairStateChanged'):
        page.evaluate("""({env,view,event})=>{
          if(env)Object.assign(repairEnv,env);
          if(view)Object.assign(repairView,view);
          (event==='visibilitychange'?document:window).dispatchEvent(new Event(event));
        }""", {'env':env,'view':view,'event':event})
        # Drain the single microtask/React update before counting calls.
        page.evaluate('new Promise(resolve=>setTimeout(resolve,0))')
    try:
        expect(page.get_by_text('Запуск службы VPN',exact=True)).to_be_visible()
        assert queries()==[]
        # Reply is outstanding when the app is backgrounded. A return from a
        # closed gate must not be interpreted as permission to resend it.
        transition(env={'hidden':True,'bridge':False},event='visibilitychange')
        assert queries()==[]
        transition(env={'hidden':False},event='visibilitychange')
        assert queries()==[]
        transition(env={'bridge':True},event='entryLockChanged')
        assert queries()==[]
        # The revoked epoch's callback settles after unlock; now read the exact
        # saved link once, without an extra owner tap or a new operation.
        transition(view={'busy':False,'status':'UNKNOWN'},event='repairStateChanged')
        page.wait_for_function('repairQueries.length===1')
        assert queries()==['a'*12]
        transition(view={'busy':False,'status':'HOLD'},event='repairStateChanged')
        assert queries()==['a'*12]
        transition(event='repairStateChanged')
        assert queries()==['a'*12]
        # Independently fence hidden with the network available, then a
        # visible screen with the network unavailable.
        transition(env={'hidden':True},event='visibilitychange')
        transition(event='entryLockChanged')
        assert queries()==['a'*12]
        transition(env={'online':False},event='offline')
        transition(env={'hidden':False},event='visibilitychange')
        transition(event='entryLockChanged')
        assert queries()==['a'*12]
        # Multiple activation events in one turn coalesce into one read.
        page.evaluate("""()=>{
          repairEnv.online=true;
          document.dispatchEvent(new Event('visibilitychange'));
          window.dispatchEvent(new Event('online'));
          window.dispatchEvent(new Event('entryLockChanged'));
        }""")
        page.wait_for_function('repairQueries.length===2')
        assert queries()==['a'*12,'a'*12]
        transition(view={'busy':False,'status':'HOLD'},event='repairStateChanged')
        assert queries()==['a'*12,'a'*12]
        # No saved link means no status query, including on owner return.
        page.evaluate("repairView={busy:false,notice:''}")
        transition(event='entryLockChanged')
        assert queries()==['a'*12,'a'*12]
        # Queue a deferred wake, then settle the old reply and navigate away
        # in the same JavaScript turn. No stale closure may dispatch it.
        page.evaluate("repairView={busy:true,notice:'',ref:'a'.repeat(12),status:'UNKNOWN',at:Math.floor(Date.now()/1000)}")
        transition(event='entryLockChanged')
        page.evaluate("""()=>{
          repairView.busy=false;
          window.dispatchEvent(new Event('repairStateChanged'));
          location.hash='settings';
        }""")
        expect(page.locator('h1.page-title')).to_have_text('Настройки')
        transition(event='repairStateChanged')
        assert queries()==['a'*12,'a'*12]
        assert not errors,errors
    finally:
        if sys.exc_info()[0]:
            page.screenshot(path=evidence/'web-repair-return-failed.png')
            print('Page errors',errors)
        page.close()
    print('Repair return: one same-link reconciliation after old reply, no HOLD loop, no offline or stale view dispatch')

with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=str(chrome))
    if not sys.argv[4:]:
        for width in (320, 412):
            exercise(browser,width)
        print('Synthetic summary, offline guide, draft, selected object and read-only action passed')
    if sys.argv[4:] != ['--repair-return-only']:
        pending_exercise(browser)
    if sys.argv[4:] != ['--pending-help-only']:
        repair_return_exercise(browser)
    browser.close()
