"""Run against the --bundle-only assets with Playwright and an offline Device."""
import sys
from pathlib import Path
from playwright.sync_api import sync_playwright

assets = Path(sys.argv[1])
fixture = """
const fingerprint = 'SHA256:' + 'A'.repeat(43)
let item = window.fixtureItem = {id:'lab', ip:'192.0.2.1', currentPort:22, newPort:6187,
            state:'review', stage:'node', retryAvailable:true, fingerprint}
window.update = fields => {
  Object.assign(item, fields)
  window.dispatchEvent(new Event('online'))
}
window.Device = {
 shareDiagnosis: text => window.shared = text,
 theme: () => 'tide',
 copy: text => window.copied = text,
 request(id, raw) {
  const {op, body} = JSON.parse(raw)
  let result = {error:'unexpected'}
  if (op === 'login') result = {authorized:true}
  if (op === 'nodes') result = {nodes:[],demo:null}
  if (op === 'vpsWorkflowStatus') result = window.failed ? {error:'offline'} : {enabled:true, items:[item]}
  if (op === 'vpsConfirmFingerprint' && body.workflowId === item.id && body.fingerprint === fingerprint)
    result = Object.assign(item, {bootstrapCommand:'fixture-repair', bootstrapTtlSeconds:2})
  if (op === 'vpsCheckAccess' && body.workflowId === item.id)
    result = Object.assign(item, {state:'active',reason:null,canRepairApt:false})
  setTimeout(() => window.answer(id, JSON.stringify(result)), 0)
 }
}
location.hash = '#servers/lab'
"""
with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=sys.argv[2] if len(sys.argv)>2 else None)
    for width in (320, 820):
        page = browser.new_page(viewport={'width': width, 'height': 850})
        page.set_default_timeout(5000)
        page.set_content('<meta charset="utf-8"><div id="root"></div>')
        page.add_style_tag(path=assets / 'app.css')
        page.evaluate(fixture)
        page.add_script_tag(path=assets / 'app.js')
        page.get_by_text('192.0.2.1:6187').wait_for()
        page.evaluate('update({port:6022})')
        page.get_by_text('192.0.2.1:6022').wait_for()
        page.evaluate("update({port:null,stage:'prepare',reason:'system_command_failed'})")
        page.get_by_text('192.0.2.1:22').wait_for()
        page.get_by_text('Возобновить подготовку').wait_for()
        page.evaluate("update({canRepairApt:true,bootstrapCommand:'expired-fixture',bootstrapTtlSeconds:0})")
        renew = page.get_by_text('Получить новую команду')
        renew.wait_for()
        assert renew.is_disabled() and not page.get_by_text('expired-fixture').count()
        assert not page.get_by_text('Возобновить подготовку').count()
        def issue():
            page.get_by_label('Отпечаток из консоли').fill('SHA256:' + 'A'*43)
            renew.click()
            page.get_by_text('fixture-repair').wait_for()
        issue()
        page.get_by_text('Копировать',exact=True).click()
        assert page.evaluate('window.copied') == 'fixture-repair'
        renew.wait_for()
        assert renew.is_disabled() and not page.get_by_text('fixture-repair').count()
        issue()
        page.get_by_text('Проверить доступ').click()
        page.get_by_role('heading', name='Подготовка сервера').wait_for()
        page.evaluate("update({state:'awaiting_access', bootstrapCommand:'legacy', bootstrapTtlSeconds:undefined})")
        page.get_by_text('legacy', exact=True).wait_for()
        page.evaluate("window.failed=true;update({})")
        page.get_by_text('Связь с CONTROL потеряна.', exact=False).wait_for()
        assert not page.get_by_text('legacy', exact=True).count()
        page.evaluate("window.failed=false;update({mode:'safe',state:'awaiting_access',updatedAt:Math.floor(Date.now()/1000)-180})")
        page.get_by_text('Подготовить сервер',exact=True).wait_for()
        page.get_by_text('3 мин назад',exact=False).wait_for()
        page.get_by_text('Последний ответ CONTROL',exact=False).wait_for()
        page.evaluate("update({state:'awaiting_owner',deadline:Math.floor(Date.now()/1000)+60,confirmCommand:'private-confirm'})")
        page.get_by_text('private-confirm',exact=True).wait_for()
        page.get_by_text('Копировать',exact=True).click()
        assert page.evaluate('window.copied') == 'private-confirm'
        page.evaluate("window.failed=true;update({})")
        page.get_by_text('Связь с CONTROL потеряна.',exact=False).wait_for()
        assert not page.get_by_text('private-confirm',exact=True).count()
        page.evaluate("window.failed=false;Object.assign(window.fixtureItem,{state:'review',reason:'rollback_not_verified',port:22,steps:[{id:'cutover',state:'active',label:'Переход'}],events:[{at:1700000000,label:'Проверка SSH'}]})")
        page.get_by_text('Обновить',exact=True).click()
        page.get_by_text('Откат не подтверждён',exact=True).wait_for()
        page.get_by_text('Проверка SSH',exact=False).wait_for()
        for hidden in ['Выполняется','Возобновить подготовку','192.0.2.1:22']:
            assert not page.get_by_text(hidden,exact=True).count()
        page.get_by_text('Помощь с ошибкой').click()
        assert page.evaluate('!window.shared')
        page.get_by_text('Разобрать в ChatGPT').click()
        page.get_by_text('Скопировать для ИИ').click()
        assert page.evaluate("window.shared===window.copied && window.shared.includes('rollback_not_verified') && !/192|private|legacy|lab/.test(window.shared)")
        page.evaluate("update({state:'ready',port:6187,reason:null,steps:[]})")
        page.get_by_text('UFW закрыл порт 22.',exact=False).wait_for()
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
        page.close()
        print('OK',width)
    browser.close()
