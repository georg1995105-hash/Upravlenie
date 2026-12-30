"""Native Android 35 acceptance, exact saved offline APK; no dependency on DevTools."""
from pathlib import Path
import xml.etree.ElementTree as ET
import time,subprocess,re,sys,json,hashlib,os
apk=Path(sys.argv[1]); proof=Path(sys.argv[2]); proof.mkdir(parents=True,exist_ok=True)
P='pro.veor.upravlenie.fixture'
def adb(*args,bytes_=False):
 return subprocess.check_output(['adb',*map(str,args)],text=not bytes_,timeout=45)
def sh(*args):return adb('shell',*args).strip()
def start(v=0):
 sh('am','force-stop',P)
 res=sh('am','start','-W','-n',P+'/pro.veor.upravlenie.MainActivity','--ei','fixture_nodes_variant',v)
 assert 'Error' not in res,res
 time.sleep(1.0)
def xml():
 sh('uiautomator','dump','/sdcard/home-nodes.xml')
 return sh('cat','/sdcard/home-nodes.xml')
def elems(x=None):return ET.fromstring(x if x is not None else xml()).findall('.//node')
def field(n):
 return (n.get('text','')+' '+n.get('content-desc','')).strip()
def readscreen():return [field(n) for n in elems() if field(n)]
def bounds(n):return tuple(map(int,re.findall(r'\d+',n.get('bounds',''))))
def loc(label,partial=False,prefer=None):
 t=time.monotonic()+15
 while time.monotonic()<t:
  candidates=[n for n in elems() if (label in field(n) if partial else label in [n.get('text'),n.get('content-desc')]) and len(bounds(n))==4]
  if candidates:
   if prefer=='small':candidates.sort(key=lambda e:(bounds(e)[2]-bounds(e)[0])*(bounds(e)[3]-bounds(e)[1]))
   return bounds(candidates[0])
 raise AssertionError(('missing label',label,readscreen()[:28]))
def midpoint(b):return ((b[0]+b[2])//2,(b[1]+b[3])//2)
def tap(label,partial=False):sh('input','tap',*midpoint(loc(label,partial,'small')));time.sleep(.35)
def has(s):return any(s in x for x in readscreen())
def focus():
 d=sh('dumpsys','window');f=next((x for x in d.splitlines() if 'mCurrentFocus' in x),'')
 assert P+'/' in f,f;return f
def capture(name,require_nodes=True):
 a=focus();(proof/(name+'-before.txt')).write_text(a)
 target='/data/local/tmp/'+name+'.png';dest=proof/(name+'.png')
 try:sh('screencap','-p',target);adb('pull',target,dest)
 except subprocess.CalledProcessError:
  msg=adb('emu','screenrecord','screenshot',dest);assert 'OK' in msg,msg
 p=dest.read_bytes();assert p.startswith(b'\x89PNG\r\n\x1a\n') and int.from_bytes(p[16:20],'big')>300
 x=xml();(proof/(name+'.xml')).write_text(x);(proof/(name+'-after.txt')).write_text(focus())
 if require_nodes:assert 'Baltic Lab' in x or 'North Lab' in x or 'Express Lab' in x,x[:300]
 print('Captured actual Android display:',name,len(p),flush=True)
def scroll_top():
 width,height=map(int,re.search(r'(\d+)x(\d+)',sh('wm','size')).groups())
 for _ in range(3):sh('input','swipe',width//2,height//3,width//2,height*4//5,150)
 time.sleep(.2)
def scroll_to_nodes():
 # Baseline cards can be tall; move at most until the section switch and at least one node can be reached.
 scroll_top()
 if not has('Ноды'):
  sh('input','swipe',450,1250,450,720,360);time.sleep(.25)
def drag(a,b):
 x,y=a;z,v=b
 sh('input','touchscreen','draganddrop',x,y,z,v,630)
 time.sleep(.35)
def names():
 found=[]
 for e in elems():
  s=field(e)
  # Text and wrapper labels repeat: sort by actual visible label centres, not the accessibility traversal order.
  for n in ('Baltic Lab','North Lab','Express Lab','Nordic Lab','Central Lab','Pacific Lab','New Lab'):
   if n in s and n not in [a[1] for a in found]:
    b=bounds(e)
    if len(b)==4:found.append((b[1],n))
 return [n for y,n in sorted(found)]
def area():
 w,h=map(int,re.search(r'(\d+)x(\d+)',sh('wm','size')).groups());return w,h
def two(first,second):
 scroll_to_nodes()
 for _ in range(3):
  es=elems();r={}
  for n in (first,second):
   choices=[e for e in es if n in (e.get('text'),e.get('content-desc')) and len(bounds(e))==4]
   if not choices:choices=[e for e in es if n in field(e) and 'Действия:' not in field(e) and len(bounds(e))==4]
   if choices:
    choices.sort(key=lambda e:(bounds(e)[2]-bounds(e)[0])*(bounds(e)[3]-bounds(e)[1]))
    q=bounds(choices[0]);r[n]=((q[0]+q[2])//2,min((q[1]+q[3])//2,q[1]+48))
  if len(r)==2 and r[second][1]>r[first][1] and r[second][1]<area()[1]*.83:return r[first],r[second]
  w,h=area();sh('input','swipe',w//2,h*2//3,w//2,h//2,220)
 raise AssertionError(('two targets not visible',first,second,names()))
def order(first,second):a,b=two(first,second);assert a[1]<b[1],(a,b)
def reorder(first,second):
 a,b=two(first,second);w,h=area();newy=min(h*5//6,b[1]+30);drag(a,(b[0],newy));order(second,first)
def choose(v):scroll_to_nodes();tap(v);time.sleep(.2)
assert 'Success' in adb('install','-r',apk)
name=sh('pm','path',P).removeprefix('package:').strip()
pulled=proof.parent/'installed-home-qa.apk';adb('pull',name,pulled)
digest=hashlib.sha256(apk.read_bytes()).hexdigest();assert hashlib.sha256(pulled.read_bytes()).hexdigest()==digest
assert 'draganddrop' in sh('input','help')
start();capture('00-open',False)
scroll_to_nodes();loc('Карточки');capture('01-cards');order('Baltic Lab','North Lab')
# An ordinary swipe scrolls the actual WebView, not the order.
a,b=two('Baltic Lab','North Lab');w,h=area();sh('input','swipe',w//2,h*2//3,w//2,h//2,130);order('Baltic Lab','North Lab')
reorder('Baltic Lab','North Lab')
choose('Список');capture('02-list');order('North Lab','Baltic Lab');reorder('North Lab','Baltic Lab')
choose('Карточки');order('Baltic Lab','North Lab');choose('Список');reorder('Baltic Lab','North Lab')
loc('North Lab',True);sh('input','tap',*two('North Lab','Baltic Lab')[0]);time.sleep(.4);assert has('Срок') or has('Стоимость')
sh('input','keyevent','4');time.sleep(.4)
if not has('Ноды'):start()
scroll_to_nodes();tap('Действия: North Lab');loc('Проверить');tap('Проверить');assert has('Нода доступна');loc('Продлить')
start();scroll_to_nodes();order('North Lab','Baltic Lab');loc('Действия: North Lab')
start(1);scroll_to_nodes();assert not has('North Lab');order('Baltic Lab','Express Lab')
start();scroll_to_nodes();order('North Lab','Baltic Lab');capture('03-restored')
checks=['native-cards-long-press','native-list-long-press','ordinary-scroll','tap-details','check-action','renew-action-visible','same-order-across-modes','restart-retains-mode-and-order','identity-removal-and-restore']
(proof/'result.json').write_text(json.dumps({'sha':os.getenv('GITHUB_SHA'),'run':os.getenv('GITHUB_RUN_ID'),'attempt':os.getenv('GITHUB_RUN_ATTEMPT'),'apk_sha256':digest,'type':'GitHub-hosted AVD API35','checks':checks,'screens':{p.name:hashlib.sha256(p.read_bytes()).hexdigest() for p in proof.glob('*.png')}},indent=2))
print('PASS',checks)
