"""Run against the --bundle-only assets with Playwright and an offline Device."""
import sys
from pathlib import Path
from playwright.sync_api import sync_playwright, expect

assets = Path(sys.argv[1])
fixture = """
const fingerprint = 'SHA256:' + 'A'.repeat(43)
let item = window.fixtureItem = {id:'lab', ip:'192.0.2.1', currentPort:22, newPort:6187,
            state:'review', stage:'node', retryAvailable:true, fingerprint}
window.update = async fields => {
  Object.assign(item, fields)
  await new Promise((resolve,reject) => {
    const end=Date.now()+4000
    const click=()=>{
      const button=document.querySelector('.serverIdentity button')
      if (button && !button.disabled) {button.click();resolve();return}
      if (Date.now()>=end) {reject(new Error('refresh button not available'));return}
      setTimeout(click,20)
    };click()
  })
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
  if (op === 'vpsWorkflowStatus') result = window.failed ? {error:'offline'} : {enabled:true,canEnroll:true,items:[item]}
  if (op === 'vpsStartWorkflow') { window.lastStart = body; result = item }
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
        console_key = 'SHA256:' + 'A'*43
        console_line = '256 ' + console_key + ' root@fixture.example (ED25519)'
        fp = page.get_by_label('Отпечаток из консоли')
        # Mirror an explicit Android paste event; no device clipboard permission or ambient read.
        def paste(value):
            fp.evaluate("""(input, value) => {
              const data = new DataTransfer(); data.setData('text/plain', value);
              input.dispatchEvent(new ClipboardEvent('paste',{clipboardData:data,bubbles:true,cancelable:true}));
            }""",value)
        fp.fill(console_line)
        assert not renew.is_disabled(), 'full ssh-keygen console output should be accepted'
        fp.fill('')
        verify_command = 'ssh-keygen -E sha256 -lf /etc/ssh/ssh_host_ed25519_key.pub'
        page.get_by_role('button',name='Копировать команду проверки').click()
        assert page.evaluate('window.copied') == verify_command and renew.is_disabled()
        for bad in [console_line+'\\n'+console_line,console_line+' extra',console_line.replace('ED25519','RSA'), console_line.replace('root@fixture.example',console_key)]:
            paste(bad)
            assert renew.is_disabled() and fp.input_value() == ''
        paste('256 SHA256:'+'B'*43+' fixture (ED25519)')
        page.get_by_text('Отпечаток не совпадает. Проверьте его в консоли хостинга.').wait_for()
        assert renew.is_disabled()
        def issue():
            paste(console_line + '\\r\\n')
            expect(fp).to_have_value(console_key)
            expect(renew).to_be_enabled()
            renew.click()
            page.get_by_text('fixture-repair').wait_for()
        issue()
        page.get_by_role('button',name='Копировать подтверждённый отпечаток').click()
        assert page.evaluate('window.copied') == console_key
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
        command = 'sudo /usr/bin/env SSH_CONNECTION="$SSH_CONNECTION" /usr/bin/python3 -I -S -B /usr/local/libexec/phantom-vps-enrollment/guest.pyz confirm'
        page.evaluate("update({state:'awaiting_owner',deadline:Math.floor(Date.now()/1000)+60,confirmCommand:'unexpected'})")
        page.get_by_text('Подтверждение сейчас недоступно.',exact=False).wait_for()
        assert not page.get_by_text('unexpected',exact=True).count()
        page.evaluate("c => update({confirmCommand:c})",command)
        page.get_by_text(command,exact=True).wait_for()
        page.get_by_text('Копировать',exact=True).click()
        assert page.evaluate('window.copied') == command
        page.evaluate("update({deadline:Math.floor(Date.now()/1000)-1})")
        page.get_by_text('Подтверждение сейчас недоступно.',exact=False).wait_for()
        assert not page.get_by_text(command,exact=True).count()
        page.evaluate("window.failed=true;update({})")
        page.get_by_text('Связь с CONTROL потеряна.',exact=False).wait_for()
        assert not page.get_by_text(command,exact=True).count()
        page.evaluate("window.failed=false;Object.assign(window.fixtureItem,{state:'review',reason:'rollback_not_verified',port:22,steps:[{id:'cutover',state:'active',label:'Переход'}],events:[{at:1700000000,label:'Проверка SSH'}]})")
        page.get_by_text('Обновить',exact=True).click()
        page.get_by_text('Откат не подтверждён',exact=True).wait_for()
        page.get_by_text('Проверка SSH',exact=False).wait_for()
        for hidden in ['Выполняется','Возобновить подготовку','192.0.2.1:22']:
            assert not page.get_by_text(hidden,exact=True).count()
        assert not page.get_by_text('Разобрать в ChatGPT').count()
        assert not page.get_by_text('Скопировать для ИИ').count()
        page.evaluate("update({reason:'safe_rolled_back',port:null})")
        page.get_by_text('CONTROL подтвердил откат',exact=False).wait_for()
        page.evaluate("update({state:'ready',port:6187,reason:null,steps:[]})")
        page.get_by_text('UFW закрыл порт 22.',exact=False).wait_for()
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
        page.evaluate("location.hash='#servers/new'")
        page.get_by_label('Название в CONTROL').fill('safe fixture')
        page.get_by_label('IP-адрес').fill('192.0.2.77')
        page.get_by_label('Текущий SSH-порт').fill('2200')
        page.get_by_role('button',name='Добавить VPS').click()
        page.get_by_text('В этом режиме новый VPS должен принимать SSH на порту 22.').wait_for()
        assert page.evaluate('!window.lastStart')
        page.get_by_label('Текущий SSH-порт').fill('22')
        page.get_by_role('button',name='Добавить VPS').click()
        page.wait_for_function("window.lastStart?.mode==='safe'")
        body=page.evaluate('window.lastStart')
        assert (body['ip'],body['currentPort'],body['newPort']) == ('192.0.2.77',22,6187)
        assert not body.get('workflowId') and not page.evaluate('window.shared')
        page.close()
        print('OK',width)
    browser.close()
