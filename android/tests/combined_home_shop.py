"""Drive the installed, offline Android WebView; synthetic records only."""
import base64,hashlib,json,os,subprocess,sys,time,urllib.request
from pathlib import Path
from websocket import create_connection
apk=Path(sys.argv[1]); proof=Path(sys.argv[2]); previous=Path(sys.argv[3]); proof.mkdir(parents=True,exist_ok=True)
pkg='pro.veor.upravlenie.fixture'
def adb(*args,bytes_=False):
 return subprocess.check_output(['adb',*map(str,args)],text=not bytes_,timeout=45)
def sh(*args):return adb('shell',*args).strip()
def start(variant=0):
 # Never drive a WebView target inherited from the preceding installation or initial document.
 sh('am','force-stop',pkg);out=sh('am','start','-W','-n',pkg+'/pro.veor.upravlenie.MainActivity','--ei','fixture_nodes_variant',variant)
 assert 'Error' not in out,out
 try:adb('forward','--remove','tcp:9333')
 except subprocess.CalledProcessError:pass
 deadline=time.monotonic()+44;last='no target';attempt=0
 while time.monotonic()<deadline:
  conn=None
  try:
   attempt+=1;pid=sh('pidof',pkg).split()[0];assert pid.isdigit()
   assert (pkg in next(x for x in sh('dumpsys','window').splitlines() if 'mCurrentFocus' in x))
   sock='webview_devtools_remote_'+pid
   assert sock in sh('cat','/proc/net/unix'),'new process has no WebView socket yet'
   adb('forward','tcp:9333','localabstract:'+sock)
   pages=json.load(urllib.request.urlopen('http://127.0.0.1:9333/json/list',timeout=2))
   page=next(x for x in pages if x['type']=='page' and x['url'] not in ('','about:blank'))
   conn=create_connection(page['webSocketDebuggerUrl'],timeout=3,suppress_origin=True)
   # Wait for actual stable Home and bridge on this exact process/socket/page. We only replay read-only readiness checks.
   for req in [-101,-102]:
    conn.send(json.dumps(dict(id=req,method='Runtime.evaluate',params={'expression':"document.visibilityState==='visible' && document.querySelectorAll('.nodeSlot').length===6 && typeof window.Device==='object'","returnByValue":True})))
    while True:
     msg=json.loads(conn.recv())
     if msg.get('id')==req:break
    assert msg.get('result',{}).get('result',{}).get('value') is True,'Home still initializing or page replaced'
    time.sleep(.36)
   assert sh('pidof',pkg).split()[0]==pid and pkg in next(x for x in sh('dumpsys','window').splitlines() if 'mCurrentFocus' in x)
   conn.settimeout(8);print('Confirmed foreground ready',pid,page.get('id',''),attempt,flush=True)
   return conn
  except Exception as exc:
   last=repr(exc)
   if conn is not None:
    try:conn.close(timeout=.15)
    except Exception:pass
   time.sleep(.28)
 raise AssertionError(('Current package never reached a stable foreground Home; see Android logcat',last,sh('dumpsys','webviewupdate')[:800]))
seq=0
def cdp(method,params={}):
 global seq
 seq+=1;ws.send(json.dumps(dict(id=seq,method=method,params=params)))
 while True:
  msg=json.loads(ws.recv())
  if msg.get('id')==seq:
   assert 'error' not in msg,msg
   return msg['result']
def js(s):
 d=cdp('Runtime.evaluate',{'expression':s,'returnByValue':True,'awaitPromise':True})
 assert 'exceptionDetails' not in d,str(d)[:600]
 return d['result'].get('value')
def until(predicate,seconds=12):
 t=time.monotonic()+seconds
 while time.monotonic()<t:
  if js(predicate):return
  time.sleep(.12)
 raise AssertionError('Unmet: '+predicate+' screen '+str(js("document.body.innerText.slice(0,600)")))
def rect(sel):
 return js("(()=>{let r=document.querySelector("+json.dumps(sel)+").getBoundingClientRect();return [r.left+r.width*.42,r.top+r.height*.5]})()")
def hit(sel):
 x,y=rect(sel);q=js("((s,x,y)=>{const a=document.querySelector(s),t=document.elementFromPoint(x,y);return [innerWidth,innerHeight,a===t||a.contains(t),t?.tagName]} )("+json.dumps(sel)+","+str(x)+","+str(y)+")")
 assert 0<=x<q[0] and 0<=y<q[1] and q[2],('outside target',sel,x,y,q)
 return x,y
def touch(kind,x=0,y=0):
 cdp('Input.dispatchTouchEvent',{'type':kind,'touchPoints':[] if kind in ('touchEnd','touchCancel') else [{'x':x,'y':y,'id':1,'radiusX':3,'radiusY':3,'force':1}]})
def tap(sel):
 x,y=hit(sel);touch('touchStart',x,y);touch('touchEnd');time.sleep(.16)
def first():return '.nodeSlot:first-child'
def idorder():return js("Array.from(document.querySelectorAll('.nodeSlot'),e=>e.dataset.nodeId.slice(-1)).join('')")
def view(v):return ".nodeViewSwitch button[aria-label='"+v+"']"
def show(sel):
 js("document.querySelector("+json.dumps(sel)+").scrollIntoView({block:'start',behavior:'instant'})");time.sleep(.15)
def visible_header():
 show('.homeNodes');time.sleep(.18)
def capture_view(name):
 f1=sh('dumpsys','window','windows');a=next((x for x in f1.splitlines() if 'mCurrentFocus' in x and pkg in x),'')
 if not a:a=next(x for x in sh('dumpsys','window').splitlines() if 'mCurrentFocus' in x and pkg in x)
 (proof/(name+'-before.txt')).write_text(a)
 ctx=js("""({url:location.href.slice(0,120),visible:document.visibilityState,headers:[...document.querySelectorAll('h2')].map(e=>e.innerText),nodes:document.querySelectorAll('.nodeSlot').length,mode:document.querySelector('.nodeViewSwitch button[aria-pressed=true]')?.getAttribute('aria-label')})""")
 assert ctx['visible']=='visible' and ctx['nodes']==6 and 'Ноды' in ctx['headers'],ctx
 try:p=cdp('Page.captureScreenshot',{'format':'png','fromSurface':True,'captureBeyondViewport':False})
 except Exception:p=cdp('Page.captureScreenshot',{'format':'png','fromSurface':False,'captureBeyondViewport':False})
 png=base64.b64decode(p['data']);assert png.startswith(b'\x89PNG\r\n\x1a\n') and len(png)>3000
 (proof/(name+'.png')).write_bytes(png)
 (proof/(name+'-viewport.json')).write_text(json.dumps({'source':'actual Android installed WebView surface, not full system framebuffer','context':ctx,'sha256':hashlib.sha256(png).hexdigest()},ensure_ascii=False))
 assert js("document.visibilityState==='visible' && document.querySelectorAll('.nodeSlot').length===6")
 b=next(x for x in sh('dumpsys','window').splitlines() if 'mCurrentFocus' in x and pkg in x);(proof/(name+'-after.txt')).write_text(b)
 print('Android WebView viewport verified',name,len(png),flush=True)
capture_errors=[]
def shot(name):
 try:capture_view(name)
 except Exception as e:
  capture_errors.append([name,type(e).__name__,repr(e)[:800]]);print('Viewport capture failure',capture_errors[-1],flush=True);(proof/'viewport-errors.json').write_text(json.dumps(capture_errors))
def reorder(mode,expected):
 firstSel=first();js("document.querySelector('.nodeSlot').scrollIntoView({block:'center',behavior:'instant'})");time.sleep(.16)
 trigger=firstSel+(' .panelTop' if mode=='cards' else ' .nodeLineLink')
 x,y=hit(trigger)
 geom=js("Array.from(document.querySelectorAll('.nodeSlot'),r=>{const b=r.getBoundingClientRect();return [b.top,b.height]})")
 # Move far enough to pass the next card centre; the AVD viewport shows >two fixture cards.
 dest=y+((geom[1][0]+geom[1][1]/2)-(geom[0][0]+geom[0][1]/2))+3
 assert 5<dest<js('innerHeight')-3,(dest,js('innerHeight'))
 touch('touchStart',x,y);time.sleep(.58)
 until("!!document.querySelector('.nodeSlot.lifted')")
 for j in range(1,9):touch('touchMove',x,y+(dest-y)*j/8);time.sleep(.035)
 time.sleep(.14);touch('touchEnd');time.sleep(.25)
 assert idorder()==expected,(idorder(),expected)
 assert js("location.hash==='' || location.hash==='#home'")
def restart():
 global ws
 ws.close();ws=start();until("document.querySelectorAll('.nodeSlot').length===6")
def identity():
 d=sh('dumpsys','package',pkg)
 first=next(l.strip() for l in d.splitlines() if 'firstInstallTime=' in l)
 uid=next(l.strip() for l in sh('pm','list','packages','-U',pkg).splitlines() if 'uid:' in l)
 return [first,uid]
def installed_hash():
 p=sh('pm','path',pkg).splitlines();assert len(p)==1 and p[0].startswith('package:'),p
 file=proof.parent/'installed-fixture-ab.apk';adb('pull',p[0].removeprefix('package:'),file);return hashlib.sha256(file.read_bytes()).hexdigest()
def route_home():js("location.hash='#home'");until("!!document.querySelector('.nodeDeck')")
def mode(v):visible_header();tap(view(v));until("document.querySelector('.nodeViewSwitch button[aria-pressed=true]')?.getAttribute('aria-label')==="+json.dumps(v))
def node_link(sel,uuid_end):tap(sel);until("location.hash.endsWith("+json.dumps(uuid_end)+") && !document.querySelector('.nodeDeck')")
def shopshot():
 name='04-shop';a=next(l for l in sh('dumpsys','window').splitlines() if 'mCurrentFocus' in l and pkg in l);(proof/(name+'-before.txt')).write_text(a)
 assert js("document.visibilityState==='visible' && document.querySelectorAll('button.pay').length===2 && !!document.querySelector('button[aria-label*=платежи]')")
 try:out=cdp('Page.captureScreenshot',{'format':'png','fromSurface':True,'captureBeyondViewport':False})
 except Exception:out=cdp('Page.captureScreenshot',{'format':'png','fromSurface':False,'captureBeyondViewport':False})
 b=base64.b64decode(out['data']);assert b.startswith(bytes([137,80,78,71])) and len(b)>3000;(proof/(name+'.png')).write_bytes(b)
 after=next(l for l in sh('dumpsys','window').splitlines() if 'mCurrentFocus' in l and pkg in l);(proof/(name+'-after.txt')).write_text(after)
def note(s):
 with (proof/'milestones.txt').open('a') as f:f.write(s+'\n')
 print(s,flush=True)
adb('logcat','-c')
assert 'Success' in adb('install','-r',previous)
ws=start();until("document.querySelectorAll('.nodeSlot').length===6")
old_id=identity();assert installed_hash()==hashlib.sha256(previous.read_bytes()).hexdigest()
mode('Список');show(first());node_link(first()+' .nodeLineLink','000000000001');route_home()
assert js("!!document.querySelector('.nodeDeck.cards') && !document.querySelector('.nodeDeck.list')"),'old regression not reproduced'
js("window.Device.paint('stone')");assert js("window.Device.theme()")== 'stone';note('A: real old snapshot loses list after detail -> Home')
ws.close();sh('am','force-stop',pkg);assert 'Success' in adb('install','-r',apk)
new_id=identity();assert new_id==old_id,(new_id,old_id)
ws=start();until("document.querySelectorAll('.nodeSlot').length===6")
assert installed_hash()==hashlib.sha256(apk.read_bytes()).hexdigest()
assert js("window.Device.theme()")== 'stone';js("window.Device.paint('tide')");restart()
assert js("typeof window.Device.homeNodeViewPrefs==='function' && typeof window.Device.saveHomeNodeViewPrefs==='function'")
assert js("(()=>{try{localStorage.setItem('homeQA','probe');const sealed=localStorage.getItem('homeQA')!=='probe';if(!sealed)localStorage.removeItem('homeQA');return sealed}catch{return true}})()"),'generic web storage unexpectedly writable'
visible_header();shot('01-cards');assert idorder()=='123456'
reorder('cards','213456');mode('Список');assert idorder()=='213456';shot('02-list')
# Actually enter the moved peer and return to the same Home instance route.
show(first());node_link(first()+' .nodeLineLink','000000000002');route_home()
assert js("!!document.querySelector('.nodeDeck.list')") and idorder()=='213456'
persisted=js("JSON.parse(window.Device.homeNodeViewPrefs())")
assert persisted['mode']=='list' and [i[-1] for i in persisted['ids']]==list('213456')
note('B: new same-install candidate preserves selected mode + UUID order after detail, same identity/retained theme')
untrusted=js("window.Device.saveHomeNodeViewPrefs(JSON.stringify({mode:'anything',ids:['../../bad']}))")
assert not untrusted and js("JSON.parse(window.Device.homeNodeViewPrefs())")==persisted
# Test the previous unproved restart and changing node sets; no reset at any point.
restart();assert js("!!document.querySelector('.nodeDeck.list')") and idorder()=='213456'
show(first());tap(first()+' .nodeMore');until("!!document.querySelector('.nodeLineActions')")
tap(first()+' .panelActions button');until("document.querySelector('.nodeLineActions').innerText.includes('Нода доступна')")
assert js("document.querySelector('.nodeLineActions a').textContent.includes('Продлить') && document.querySelector('.nodeLineActions a').hash.endsWith('000000000002')")
js("window.dispatchEvent(new Event('upravlenie:nodes-changed'))");time.sleep(.4);assert idorder()=='213456'
ws.close();ws=start(1);until("document.querySelectorAll('.nodeSlot').length===6");assert idorder()=='134567',idorder()
restart();assert idorder()=='213456' and js("!!document.querySelector('.nodeDeck.list')")
visible_header();shot('03-restored')
note('Restart, refresh, absent/new node and returning node, check, renew target: PASS')
# The theme's selected indicator must have a real animated transform; reduced motion must override it.
cdp('Emulation.setEmulatedMedia',{'features':[{'name':'prefers-reduced-motion','value':'no-preference'}]})
assert js("parseFloat(getComputedStyle(document.querySelector('.nodeViewSwitch'),'::before').transitionDuration)>0")
assert js("getComputedStyle(document.querySelector('.nodeViewSwitch'),'::before').transform!=='none'")
cdp('Emulation.setEmulatedMedia',{'features':[{'name':'prefers-reduced-motion','value':'reduce'}]})
assert js("parseFloat(getComputedStyle(document.querySelector('.nodeViewSwitch'),'::before').transitionDuration)===0")
cdp('Emulation.setEmulatedMedia',{'features':[]});note('Active segmented switch + reduced-motion preference: PASS')
js("location.hash='#shop'");until("document.querySelectorAll('button.pay').length===1 && document.body.innerText.includes('@qa_purchase')")
begin=time.monotonic();until("document.querySelectorAll('button.pay').length===2 && document.body.innerText.includes('@qa_renewal') && document.body.innerText.includes('Продление')",28)
elapsed=round(time.monotonic()-begin,3);assert elapsed<27
shopshot();show("button[aria-label='Обновить платежи']");tap("button[aria-label='Обновить платежи']");until("!!document.querySelector('p.error') && document.querySelectorAll('button.pay').length===2")
tap("button[aria-label='Обновить платежи']");until("!document.querySelector('p.error') && document.querySelectorAll('button.pay').length===2")
note('Synthetic confirmed purchase + renewal displayed through actual Android Shop within '+str(elapsed)+' s; manual refresh error preserves rows, recovery has no duplicate. Not provider latency.')
crashlog=adb('logcat','-b','crash','-d','-t','300');assert pkg not in crashlog,('Android crash during acceptance',crashlog[-800:])
assert not capture_errors,capture_errors
checks=['regression-old-fails-new-passes-same-install','same-UID-first-install-theme','private-native-prefs-invalid-value-rejected','mode-and-order-return','restart','ID-add-remove-refresh','drag-and-view','check-renew-details','theme-motion-and-reduced-motion','purchase-renew-visible','manual-refresh-preserves-on-error-and-recovery']
(proof/'result.json').write_text(json.dumps({'sha':os.getenv('GITHUB_SHA'),'run':os.getenv('GITHUB_RUN_ID'),'attempt':os.getenv('GITHUB_RUN_ATTEMPT'),'apk_sha256':installed_hash(),'old_qa_apk':hashlib.sha256(previous.read_bytes()).hexdigest(),'platform':'GitHub-hosted API35 Google APIs Android WebView; synthetic fixture, no real provider or physical device','shop_seconds':elapsed,'uid_install_before_after':new_id,'checks':checks,'screens':{k.name:hashlib.sha256(k.read_bytes()).hexdigest() for k in proof.glob('*.png')}},indent=2))
note('PASS integrated targeted Android acceptance')
