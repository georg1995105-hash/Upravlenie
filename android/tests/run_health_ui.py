"""GitHub-hosted synthetic bridge checks for the actual packaged UI assets."""
import sys
from pathlib import Path
from playwright.sync_api import sync_playwright, expect

assets, chrome, evidence = map(Path, sys.argv[1:])
evidence.mkdir(parents=True, exist_ok=True)
BRIDGE = r"""
() => {
  const now = Math.floor(Date.now()/1000)
  const bot = {key:'bot', state:'failed', source:'Монитор бота', attemptAt:now,successAt:now-300,
    period:30, maxAge:120, observed:'Обнаружен сбой', expected:'Обработчик отвечает',
    reason:'Проверка выявила ошибку', confidence:'confirmed', evidence:'Контейнер и обработчик'}
  const nodes = ['aa','bb'].map((uuid,i)=>({uuid, name:'Демо '+uuid, alias:'', cc:'', place:'',
    state:i?'Офлайн':'Онлайн',load:12,memory:30,service:'запуск не подтверждён', custom:'', url:''}))
  window.calls = []
  window.reply = {schema:1,at:now,items:[bot]}
  window.Device = {
    theme:()=> 'tide', locked:()=>true, version:()=>JSON.stringify({name:'1.1.25',code:29}),
    request(id, raw) {
      const {op,method,body} = JSON.parse(raw)
      window.calls.push({op,method,body})
      let value = {error:'Тестовый ответ отсутствует'}
      if (op==='login') value={authorized:true}
      if (op==='nodes') value={nodes,demo:true}
      if (op==='healthSummary') value=window.reply
      if (op==='controlServerRoster') {
        const sample={registered:true,reachability:'unknown',observedStatus:'unknown',observedAt:null}
        value={schema:1,source:'control-ssh-registry-v1',sourceRevision:'c'.repeat(64),generatedAt:now,expiresAt:now+1200,
          complete:true,canRegister:false,canDetach:false,control:{...sample,id:'CONTROL',alias:'CONTROL',managementAdmission:'self'},
          items:[{...sample,id:'b'.repeat(64),address:'192.0.2.33',alias:'sample-test',port:22,
          managementAdmission:'not_admitted',routeKind:'direct',canDetach:false}]}
      }
      if(op==='hostingInventory'){
        value={"schema":1,"view":"sync","status":"partial","reason":"history_gap","checkedAt":1800000000,"expiresAt":1800000120,"historyGap":true,"retryAfterSeconds":null,"data":{"currency":"USD","balanceMinor":-5,"monthlySpendMinor":7701,"active":1,"totalEver":3,"listed":2,"owned":1,"shared":1,"locked":1,"truncated":false,"items":[{"ordinal":1,"role":"owner","lifecycle":"active","power":"running","locked":false,"expiresAt":1802000000,"monthlyMinor":1999},{"ordinal":2,"role":"view","lifecycle":"expired_stopped","power":"stopped","locked":true,"expiresAt":1799999990,"monthlyMinor":173}]}}
        value.checkedAt=now
        value.expiresAt=now+120
        value.data.items[0].expiresAt=now+2000000
        value.data.items[1].expiresAt=now-10
        if(window.failInventory)value.data.items[1].role='invalid'
        if(window.delayInventory){window.replyInventory=()=>window.answer(id,JSON.stringify(value));return}
      }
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
        page.screenshot(path=evidence/f'web-home-{width}.png')
        summary.locator('.healthToggle').click()
        expect(summary.locator('.healthRow')).to_have_count(11)
        summary.locator('.healthRow').filter(has_text='Бот').click()
        expect(sheet).to_contain_text('Монитор бота')
        expect(sheet).to_contain_text('Контейнер и обработчик')
        button(sheet,'Поручить Codex').click()
        draft=sheet.get_by_label('Текст черновика')
        assert 'Монитор бота' not in draft.input_value() and '1.1.25' in draft.input_value()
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
                passport=page.locator('.serverPassport')
                passport.locator('summary').click()
                expect(passport).to_contain_text('Нет проверенного разрешения')
                button(passport,'Сверить с CONTROL').click()
                expect(passport).to_contain_text('Регистрация совпадает')
                expect(page.get_by_text('Отвязать от CONTROL',exact=True)).to_have_count(0)
                page.screenshot(path=evidence/f'web-passport-{width}.png')
                section=page.locator('section[aria-label="Хостинг"]')
                button(section,'Показать VPS хостинга').click()
                expect(section).to_contain_text('Баланс · −0,05 USD')
                expect(section).to_contain_text('Проверка неполная. В истории есть пропуски.')
                count=page.evaluate("calls.filter(x=>x.op==='hostingInventory').length")
                help_panel()
                button(sheet,'Выполнить').click()
                button(sheet,'Сверить хостинг с CONTROL').click()
                page.wait_for_function("n=>calls.filter(x=>x.op==='hostingInventory').length===n+1",arg=count)
                expect(section).to_contain_text('Баланс · −0,05 USD')
                button(section,'Проверить в ближайшие 7 дней · 1').click()
                expect(section).not_to_contain_text('VPS 1 · Владелец')
                expect(section).to_contain_text('VPS 2 · Просмотр')
                section.scroll_into_view_if_needed()
                assert section.evaluate("e=>e.scrollWidth<=e.clientWidth+1")
                page.screenshot(path=evidence/f'web-hosting-{width}.png')
                page.evaluate('window.failInventory=true')
                button(section,'Обновить хостинг').click()
                expect(section).to_contain_text('Данные хостинга не подтверждены')
                expect(section).not_to_contain_text('USD')
                page.evaluate('window.failInventory=false')
                button(section,'Скрыть хостинг').click()
                page.evaluate('window.delayInventory=true')
                button(section,'Показать VPS хостинга').click()
                page.wait_for_function("typeof window.replyInventory==='function'")
                page.evaluate("window.dispatchEvent(new Event('entryLockChanged'));window.replyInventory();window.delayInventory=false")
                expect(button(section,'Показать VPS хостинга')).to_be_visible()
                expect(section).not_to_contain_text('USD')
                assert page.evaluate("calls.filter(x=>x.op==='hostingInventory').every(x=>x.method==='GET'&&x.body===null)")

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
            elif route=='expenses':
                expect(page.get_by_text('Тестовый ответ отсутствует').first).to_be_visible()
            help_panel()
            expect(sheet.locator('h2')).to_have_text(guide_title)
            if route=='servers/sample':
                expect(sheet).to_contain_text('Требуется проверка')
                page.screenshot(path=evidence/f'web-server-{width}.png')
            button(sheet,'Что делать?').click()
            expect(sheet).to_contain_text('Локальная справка')
            expect(sheet).to_contain_text('приложение 1.1.25')
            expect(sheet).to_contain_text('Когда остановиться')
            assert sheet.evaluate('el=>el.scrollWidth<=el.clientWidth+1')
            close()
        assert not page.evaluate("calls.some(x=>x.method!=='GET' && x.op!=='login')")
        assert not errors, errors
    finally:
        if sys.exc_info()[0]:
            page.screenshot(path=evidence/f'web-failed-{width}.png')
            print('Page errors',errors)
        page.close()

with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=str(chrome))
    for width in (320, 412):
        exercise(browser,width)
    browser.close()
    print('Synthetic summary, offline guide, draft, selected object and read-only action passed')
