from pathlib import Path
src=Path(__file__).with_name('combined_home_shop.py')
program=src.read_text().split("adb('logcat','-c')",1)[0]
exec(compile(program,str(src),'exec'),globals())
from datetime import date
def day(y,m,d):return (date(y,m,d)-date(1970,1,1)).days
D30=day(2026,12,30);D29=day(2026,12,29);D28=day(2026,12,28);D24=day(2026,12,24);D27=day(2026,12,27);D01=day(2026,12,1);N30=day(2026,11,30)
def awake():
 sh('svc','power','stayon','true');sh('settings','put','system','screen_off_timeout','600000')
def total():
 return js("document.querySelector('.revenue strong')?.innerText.replace(/\\s/g,'')")
def wait_total(n):
 until("document.querySelector('.revenue strong')?.innerText.replace(/\\s/g,'')==="+json.dumps(str(n)+'₽'))
def rows(n):
 until("document.querySelectorAll('button.pay').length==="+str(n))
def shop():
 js("location.hash='#shop'");until("!!document.querySelector('.revenue strong')")
def refresh():
 sel="button[aria-label='Обновить платежи']";show(sel);until("!document.querySelector("+json.dumps(sel)+")?.disabled");tap(sel)
def calendar():
 show('.shopPeriodTrigger');tap('.shopPeriodTrigger');until("!!document.querySelector('dialog.shopCalendarDialog[open]')")
def summary():
 return js("document.querySelector('.shopCalSummary')?.innerText")
def apply():
 ensure('.shopCalApply');tap('.shopCalApply');until("!document.querySelector('dialog.shopCalendarDialog[open]')")
def day_css(d):return '[data-cal-day="'+str(d)+'"]'
def bring_day(d):
 # Move through actual month arrows, at most 13 if the test is run later.
 for i in range(13):
  sel=day_css(d)
  if js("!!document.querySelector("+json.dumps(sel)+")"):return
  first=js("Number(document.querySelector('.shopCalGrid [data-cal-day]').dataset.calDay)")
  nav='[data-cal-nav="-1"]' if d<first else '[data-cal-nav="1"]'
  show(nav);tap(nav)
 raise AssertionError('day outside navigable month '+str(d))
def ensure(sel):
 js("document.querySelector("+json.dumps(sel)+").scrollIntoView({block:'nearest',behavior:'instant'})");time.sleep(.12)
def select(d):
 bring_day(d);sel=day_css(d);ensure(sel);tap(sel)
def drag(a,b,cancel=False,cross=False):
 bring_day(a);sel=day_css(a);ensure(sel)
 if cross:ensure('[data-cal-nav="-1"]')
 x,y=hit(sel);touch('touchStart',x,y);time.sleep(.42)
 if cross:
  nav='[data-cal-nav="-1"]';xx,yy=hit(nav)
  touch('touchMove',xx,yy);time.sleep(.78)
  until("!!document.querySelector("+json.dumps(day_css(b))+")")
  x,y=xx,yy
 bx,by=hit(day_css(b))
 for f in (.35,.7,1):
  touch('touchMove',x+(bx-x)*f,y+(by-y)*f);time.sleep(.07)
 time.sleep(.16)
 touch('touchCancel' if cancel else 'touchEnd');time.sleep(.2)
def capture(name,dialog=False):
 before=next(x for x in sh('dumpsys','window').splitlines() if 'mCurrentFocus' in x and pkg in x)
 assert js("document.visibilityState==='visible' && location.hash==='#shop' && "+("!!document.querySelector('dialog.shopCalendarDialog[open]')" if dialog else "!document.querySelector('dialog.shopCalendarDialog[open]')"))
 try:p=cdp('Page.captureScreenshot',{'format':'png','fromSurface':True,'captureBeyondViewport':False})
 except Exception:p=cdp('Page.captureScreenshot',{'format':'png','fromSurface':False,'captureBeyondViewport':False})
 b=base64.b64decode(p['data']);assert b.startswith(bytes([137,80,78,71])) and len(b)>3000
 (proof/(name+'.png')).write_bytes(b)
 after=next(x for x in sh('dumpsys','window').splitlines() if 'mCurrentFocus' in x and pkg in x)
 (proof/(name+'.json')).write_text(json.dumps({'foreground_before':before,'foreground_after':after,'dialog':dialog,'sha256':hashlib.sha256(b).hexdigest(),'viewport':js('[innerWidth,innerHeight]')},ensure_ascii=False))
 note('actual WebView '+name)
adb('logcat','-c')
assert 'Success' in adb('install','-r',previous);awake();ws=start();old=identity()
assert installed_hash()==hashlib.sha256(previous.read_bytes()).hexdigest()
assert js("window.Device.saveHomeNodeViewPrefs(JSON.stringify({mode:'list',ids:['10000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000001']}))")
js("window.Device.paint('stone')");old_prefs=js("[window.Device.theme(),window.Device.locked(),window.Device.homeNodeViewPrefs()]")
shop();rows(1);refresh();rows(2);wait_total(470)
assert js("!!document.querySelector('.revenue .chips')&&!document.querySelector('.shopPeriodTrigger')")
show('.revenue .chips button:first-child');tap('.revenue .chips button:first-child');wait_total(470);rows(2)
note('A .18 old Today 470 RUB, baseline presets only, exact restored fixture.')
ws.close();sh('am','force-stop',pkg);assert 'Success' in adb('install','-r',apk);awake();ws=start();new=identity()
assert new==old and installed_hash()==hashlib.sha256(apk.read_bytes()).hexdigest()
assert js("[window.Device.theme(),window.Device.locked(),window.Device.homeNodeViewPrefs()]")==old_prefs
shop();rows(1);refresh();rows(2);wait_total(470)
calendar();tap('.shopCalQuick button:first-child');assert js("(()=>{const t=document.querySelector('[aria-current=date]');if(!t)return false;const d=Number(t.dataset.calDay);return [...document.querySelectorAll('[data-cal-day]')].filter(e=>Number(e.dataset.calDay)>d).every(e=>e.disabled)&&document.querySelector('[data-cal-nav=\"1\"]').disabled})()");apply();wait_total(470);rows(2)
assert js("!document.querySelector('.revenue .chips') && !!document.querySelector('.shopPeriodTrigger')")
note('B same UID/install and native theme/lock/Home preference, same Today amount/rows via actual calendar.')
# Different synthetic input, not a production payment or client.
js("window.Device.paint('tide')")
ws.close();ws=start(1);shop()
calendar();select(D30);apply();wait_total(150);rows(1)
calendar();select(D29);apply();wait_total(320);rows(1)
calendar();select(D29);select(D30);apply();wait_total(470);rows(2)
calendar();drag(D30,D28);assert '1020' in ''.join(summary().split());apply();wait_total(1020);rows(4)
calendar();drag(D24,D30);assert '1320' in ''.join(summary().split())
ensure('.shopCalTitle');capture('01-calendar-range',True);apply();wait_total(1320);rows(6)
calendar();before=summary();drag(D30,D28,True);assert summary()==before,'cancel mutated selection';apply();wait_total(1320)
calendar();select(D27);apply();wait_total(0);rows(0)
assert js("document.body.innerText.includes('Нет записей')")
calendar();select(D01);select(D30);apply();wait_total(6866);rows(15)
more=".stack > button.action"
show(more);tap(more);rows(30)
assert js("document.querySelector('.revenue p').innerText.includes('Оплат · 30')&&document.querySelector('.revenue p').innerText.includes('Продлений · 18')")
show('.revenue');capture('02-calendar-result')
calendar();drag(D01,N30,cross=True);apply();wait_total(999);rows(1)
# Actual month/year UI and keyboard branch with date focus.
calendar();ensure('.shopCalMonthLabel');tap('.shopCalMonthLabel');until("!!document.querySelector('select[aria-label=Год]')")
assert js("document.querySelector('select[aria-label=Год]').options.length>=3")
tap('.shopCalMonthLabel')
select(N30)
js("document.querySelector("+json.dumps(day_css(N30))+").focus()")
cdp('Input.dispatchKeyEvent',{'type':'keyDown','key':'PageUp','code':'PageUp','windowsVirtualKeyCode':33,'modifiers':8})
cdp('Input.dispatchKeyEvent',{'type':'keyUp','key':'PageUp','code':'PageUp','windowsVirtualKeyCode':33,'modifiers':8})
until("document.querySelector('.shopCalMonthLabel').innerText.includes('2025')")
ensure('.shopCalQuick button:last-child');tap('.shopCalQuick button:last-child');assert '7 XTR' in summary();apply();wait_total(7886)
assert js("document.querySelector('.shopCurrencyDetails').innerText.includes('7 XTR')&&document.querySelector('.shopCurrencyDetails').innerText.includes('RUB · 33')&&document.querySelector('.revenue p').innerText.includes('Оплат · 34')")
# Stale sample + duplicate failed read + recovery leaves confirmed data unchanged.
ws.close();ws=start(2);shop();until("document.body.innerText.includes('Последние полученные данные')")
calendar();select(D30);apply();wait_total(150);rows(1)
refresh();until("!!document.querySelector('p.error')");wait_total(150);rows(1)
refresh();until("!document.querySelector('p.error')");wait_total(150);rows(1)
note('Calendar native A/B: one day, two taps, bidirectional hold drag, continuous previous-month edge, cancellation, empty, month pagination, full history, cross-year keyboard, mixed currency, stale/duplicate keeps last good.')
(proof/'result.json').write_text(json.dumps({'run':os.getenv('GITHUB_RUN_ID'),'sha':os.getenv('GITHUB_SHA'),'attempt':os.getenv('GITHUB_RUN_ATTEMPT'),'old_hash':hashlib.sha256(previous.read_bytes()).hexdigest(),'new_hash':installed_hash(),'old_new_identity':new,'platform':'Android 15/API35 real foreground WebView','proof':'synthetic payments, no production requests; actual touch drag and screenshots; existing and new calendar totals'},ensure_ascii=False,indent=2))
ws.close()
