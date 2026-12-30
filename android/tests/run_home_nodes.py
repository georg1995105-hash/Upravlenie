"""Drive the installed, offline Android WebView; synthetic records only."""
import hashlib,json,os,subprocess,sys,time,urllib.request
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
 for _ in range(100):
  try:
   pid=sh('pidof',pkg);assert pid
   adb('forward','tcp:9333','localabstract:webview_devtools_remote_'+pid)
   pages=json.load(urllib.request.urlopen('http://127.0.0.1:9333/json/list',timeout=2))
   page=next(x for x in pages if x['type']=='page' and x['url'] not in ('','about:blank'))
   return create_connection(page['webSocketDebuggerUrl'],timeout=8,suppress_origin=True)
  except Exception:time.sleep(.35)
 raise AssertionError('No fixture WebView CDP target')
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
def touch(kind,x=0,y=0):
 cdp('Input.dispatchTouchEvent',{'type':kind,'touchPoints':[] if kind in ('touchEnd','touchCancel') else [{'x':x,'y':y,'id':1,'radiusX':3,'radiusY':3,'force':1}]})
def tap(sel):
 x,y=rect(sel);touch('touchStart',x,y);touch('touchEnd');time.sleep(.16)
def first():return '.nodeSlot:first-child'
def idorder():return js("Array.from(document.querySelectorAll('.nodeSlot'),e=>e.dataset.nodeId.slice(-1)).join('')")
def view(v):return ".nodeViewSwitch button[aria-label='"+v+"']"
def show(sel):
 js("document.querySelector("+json.dumps(sel)+").scrollIntoView({block:'start',behavior:'instant'})");time.sleep(.15)
def visible_header():
 show('.homeNodes');time.sleep(.18)
def capture(name):
 f1=sh('dumpsys','window','windows');a=next((x for x in f1.splitlines() if 'mCurrentFocus' in x and pkg in x),'')
 if not a:a=next(x for x in sh('dumpsys','window').splitlines() if 'mCurrentFocus' in x and pkg in x)
 (proof/(name+'-before.txt')).write_text(a)
 dest=proof/(name+'.png'); remote='/data/local/tmp/home-nodes-'+name+'.png'
 # On this Android 17 emulator exec-out mixes a diagnostic with the stream. Pull the actual on-device PNG.
 sh('screencap','-p',remote);adb('pull',remote,dest)
 png=dest.read_bytes()
 if not png.startswith(b'\x89PNG\r\n\x1a\n'):
  surf=sh('dumpsys','SurfaceFlinger','--display-id');raise AssertionError(('invalid captured PNG',len(png),png[:120],surf[:250]))
 # Keep capture tied to a real visible display, not a 0x0 frame.
 assert int.from_bytes(png[16:20],'big')>=320 and int.from_bytes(png[20:24],'big')>=480
 sh('uiautomator','dump','/sdcard/home-node-qa.xml');xml=sh('cat','/sdcard/home-node-qa.xml')
 assert 'Ноды' in xml or 'Baltic Lab' in xml or 'North Lab' in xml
 (proof/(name+'.xml')).write_text(xml)
 b=next(x for x in sh('dumpsys','window').splitlines() if 'mCurrentFocus' in x and pkg in x);(proof/(name+'-after.txt')).write_text(b)
capture_errors=[]
def shot(name):
 try:capture(name)
 except Exception as e:
  capture_errors.append([name,type(e).__name__,str(e)[:600]])
  (proof/'capture-errors.json').write_text(json.dumps(capture_errors))
  print('Native capture unavailable:',capture_errors[-1],flush=True)
def reorder(mode,expected):
 firstSel=first();show(firstSel)
 trigger=firstSel+(' .panelTop' if mode=='cards' else ' .nodeLineLink')
 x,y=rect(trigger)
 geom=js("Array.from(document.querySelectorAll('.nodeSlot'),r=>{const b=r.getBoundingClientRect();return [b.top,b.height]})")
 # Move far enough to pass the next card centre; the AVD viewport shows >two fixture cards.
 dest=y+(geom[1][0]-geom[0][0])+3
 assert dest<js('innerHeight')-3,(dest,js('innerHeight'))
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
visible_header();shot('01-cards')
# Ordinary, unheld scroll must not reorder or navigate.
show(first()); x,y=rect(first()+' .panelTop');y+=150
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
show(first());x,y=rect(first()+' .nodeLineLink');touch('touchStart',x,y);time.sleep(.53);touch('touchMove',x,y+72);touch('touchCancel');time.sleep(.45);assert idorder()=='213456'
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
installed=sh('pm','path',pkg).removeprefix('package:').strip()
sourcehash=hashlib.sha256(apk.read_bytes()).hexdigest();installedhash=hashlib.sha256(adb('exec-out','cat',installed,bytes_=True)).hexdigest();assert sourcehash==installedhash
checks=['native-cards-long-press','native-list-long-press','tap-detail-by-uuid','scroll-without-reorder','cancel-without-reorder','check-and-renew-actions','same-order-across-modes','refresh-no-reorder','restart-restores-order-and-mode','removed-and-new-peers','synthetic-only']
(proof/'result.json').write_text(json.dumps({'sha':os.getenv('GITHUB_SHA'),'run':os.getenv('GITHUB_RUN_ID'),'attempt':os.getenv('GITHUB_RUN_ATTEMPT'),'apk_sha256':sourcehash,'type':'GitHub-hosted AVD, not a physical phone','checks':checks,'screens':{p.name:hashlib.sha256(p.read_bytes()).hexdigest() for p in proof.glob('*.png')}},indent=2))
print('PASS functional Android WebView:',checks,flush=True)
assert not capture_errors,capture_errors
