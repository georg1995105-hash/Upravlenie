from pathlib import Path
src=Path(__file__).with_name('combined_home_shop.py')
program=src.read_text().split("adb('logcat','-c')",1)[0]
exec(compile(program,str(src),'exec'),globals())
assert 'Success' in adb('install','-r',apk)
sh('svc','power','stayon','true');sh('settings','put','system','screen_off_timeout','600000')
ws=start();assert installed_hash()==hashlib.sha256(apk.read_bytes()).hexdigest()
test=js("""(()=>{const result={visibility:document.visibilityState,focus:document.hasFocus()};const io={timer:setTimeout,clear:clearTimeout};try{let id=io.timer(()=>{},10);io.clear(id);result.bare='accepted'}catch(e){result.bare=String(e)};try{const io={timer:(fn,ms)=>window.setTimeout(fn,ms),clear:id=>window.clearTimeout(id)};const id=io.timer(()=>{},10);io.clear(id);result.bound='accepted'}catch(e){result.bound=String(e)};window.__qaShopErrors=[];addEventListener('unhandledrejection',e=>window.__qaShopErrors.push(String(e.reason)));addEventListener('error',e=>window.__qaShopErrors.push(String(e.message)));return result})()""")
assert test['visibility']=='visible' and test['bound']=='accepted',test
print('REAL_TIMER_READBACK',test,flush=True)
js("location.hash='#shop'");until("document.querySelectorAll('button.pay').length===1 && document.body.innerText.includes('@qa_purchase')")
def sample():return js("""({visible:document.visibilityState,focus:document.hasFocus(),errors:window.__qaShopErrors,paid:[...document.querySelectorAll('button.pay')].map(e=>e.innerText),at:document.querySelector('p.fresh')?.innerText,now:new Date().toISOString()})""")
observations=[sample()];start_at=time.monotonic()
while time.monotonic()-start_at<20:
 time.sleep(2);observations.append(sample())
 if len(observations[-1]['paid'])==2:break
def out():
 (proof/'shop-diagnostic.json').write_text(json.dumps({'timer':test,'observations':observations,'package':pkg,'run':os.getenv('GITHUB_RUN_ID'),'hash':installed_hash()},ensure_ascii=False,indent=2))
 print('SHOP_DIAGNOSTIC',test,observations[0],observations[-1],flush=True)
out()
assert all(x['visible']=='visible' for x in observations),observations
if len(observations[-1]['paid'])<2:
 assert 'Illegal invocation' in test['bare'] and any('Illegal invocation' in e for o in observations for e in o['errors']),('periodic update missing for another reason',observations)
 show("button[aria-label='Обновить платежи']");tap("button[aria-label='Обновить платежи']");until("document.querySelectorAll('button.pay').length===2 && document.body.innerText.includes('@qa_renewal') && document.body.innerText.includes('Продление')")
 observations.append(sample());out();note('ROOT_CAUSE_CONFIRMED: actual Android WebView rejects detached Window timer invoked as io.timer; actual Shop unhandled rejection, no foreground polling; same data arrives via manual refresh.')
else:
 assert '@qa_renewal' in ' '.join(observations[-1]['paid']);note('FOREGROUND_AUTO_REFRESH_CONFIRMED: same exact source receives renewal on awake foreground app')
