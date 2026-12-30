"""Drive the installed, offline Android WebView; synthetic records only."""
import base64,hashlib,json,os,subprocess,sys,time,urllib.request
from pathlib import Path
from websocket import create_connection
apk=Path(sys.argv[1]); proof=Path(sys.argv[2]); proof.mkdir(parents=True,exist_ok=True)
pkg='pro.veor.upravlenie.fixture'
def adb(*args,bytes_=False):
 return subprocess.check_output(['adb',*map(str,args)],text=not bytes_,timeout=45)
def sh(*args):return adb('shell',*args).strip()
def start(variant=0):
 sh('am','force-stop',pkg);out=sh('am','start','-n',pkg+'/pro.veor.upravlenie.MainActivity','--ei','fixture_nodes_variant',variant)
 assert 'Error' not in out,out
 for _ in range(150):
  try:
   pid=sh('pidof',pkg);assert pid
   adb('forward','tcp:9333','localabstract:webview_devtools_remote_'+pid)
   pages=json.load(urllib.request.urlopen('http://127.0.0.1:9333/json/list',timeout=2))
   page=next(x for x in pages if x['type']=='page' and x['url'] not in ('','about:blank'))
   return create_connection(page['webSocketDebuggerUrl'],timeout=8,suppress_origin=True)
  except Exception as exc:
   last=repr(exc);time.sleep(.35)
 raise AssertionError(('No fixture WebView CDP target',last,sh('dumpsys','webviewupdate')[:1000],sh('cat','/proc/net/unix')[-600:]))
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
assert 'Success' in adb('install','-r',apk)
ws=start()
until("document.querySelectorAll('.nodeSlot').length===6")
assert idorder()=='123456'
visible_header();until("document.visibilityState==='visible' && document.querySelectorAll('.nodeSlot').length===6 && document.querySelector('.panelTop').getBoundingClientRect().height>15");js('new Promise(ok=>requestAnimationFrame(()=>requestAnimationFrame(()=>ok(true))))');shot('01-cards')
# Ordinary, unheld scroll must not reorder or navigate.
js("document.querySelector('.nodeSlot .meters').scrollIntoView({block:'center',behavior:'instant'})");time.sleep(.15); x,y=hit(first()+' .meters');assert y>132,('scroll surface',x,y)
initial=js("document.querySelector('.nodeDeck').getBoundingClientRect().top")
touch('touchStart',x,y)
for step in range(1,9):touch('touchMove',x,y-step*15);time.sleep(.016)
touch('touchEnd');time.sleep(.25)
assert idorder()=='123456' and js("document.querySelector('.nodeDeck').getBoundingClientRect().top")<initial-12
reorder('cards','213456')
visible_header();tap(view('Список'));until("!!document.querySelector('.nodeDeck.list')")
assert idorder()=='213456'
shot('02-list');reorder('list','123456')
visible_header();tap(view('Карточки'));until("!!document.querySelector('.nodeDeck.cards')");assert idorder()=='123456'
visible_header();tap(view('Список'));until("!!document.querySelector('.nodeDeck.list')");reorder('list','213456')
# Cancel must not apply a move; tap still opens the exact node.
js("document.querySelector('.nodeSlot .nodeLineLink').scrollIntoView({block:'center',behavior:'instant'})");time.sleep(.15);x,y=hit(first()+' .nodeLineLink');touch('touchStart',x,y);time.sleep(.53);touch('touchMove',x,y+72);touch('touchCancel');time.sleep(.45);assert idorder()=='213456'
tap(first()+' .nodeLineLink');until("location.hash.endsWith('000000000002') && !document.querySelector('.nodeDeck')");js("location.hash='#home'");until("!!document.querySelector('.nodeDeck.list')")
show(first());tap(first()+' .nodeMore');until("!!document.querySelector('.nodeLineActions')")
tap(first()+' .panelActions button');until("document.querySelector('.nodeLineActions').innerText.includes('Нода доступна')")
assert js("document.querySelector('.nodeLineActions a').textContent.includes('Продлить') && document.querySelector('.nodeLineActions a').hash.endsWith('000000000002')")
js("window.dispatchEvent(new Event('upravlenie:nodes-changed'))");time.sleep(.4);assert idorder()=='213456'
restart();assert js("!!document.querySelector('.nodeDeck.list')") and idorder()=='213456'
ws.close();ws=start(1);until("document.querySelectorAll('.nodeSlot').length===6");assert idorder()=='134567',idorder()
# Restored peer identity must return, even after temporarily missing from a refresh.
restart();assert idorder()=='213456'
visible_header();shot('03-restored')
paths=sh('pm','path',pkg).splitlines();assert len(paths)==1 and paths[0].startswith('package:'),paths
installed=paths[0].removeprefix('package:').strip()
sourcehash=hashlib.sha256(apk.read_bytes()).hexdigest();installedfile=proof.parent/'home-installed.apk';adb('pull',installed,installedfile);assert hashlib.sha256(installedfile.read_bytes()).hexdigest()==sourcehash
checks=['native-cards-long-press','native-list-long-press','tap-detail-by-uuid','scroll-without-reorder','cancel-without-reorder','check-and-renew-actions','same-order-across-modes','refresh-no-reorder','restart-restores-order-and-mode','removed-and-new-peers','synthetic-only']
(proof/'result.json').write_text(json.dumps({'sha':os.getenv('GITHUB_SHA'),'run':os.getenv('GITHUB_RUN_ID'),'attempt':os.getenv('GITHUB_RUN_ATTEMPT'),'apk_sha256':sourcehash,'type':'GitHub-hosted AVD, not a physical phone','checks':checks,'screens':{p.name:hashlib.sha256(p.read_bytes()).hexdigest() for p in proof.glob('*.png')}},indent=2))
print('PASS actual Android WebView interactions',checks,flush=True)
assert not capture_errors,capture_errors;print('PASS reviewable viewport evidence',flush=True)
