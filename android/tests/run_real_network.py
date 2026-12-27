"""On an isolated emulator, toggle the actual default network under the shipped WebView."""
from pathlib import Path
import importlib.util
import re
import subprocess
import sys
import time
import xml.etree.ElementTree as ET
apk, proof=Path(sys.argv[1]),Path(sys.argv[2])
def adb(*args,timeout=30):
 return subprocess.check_output(['adb',*map(str,args)],timeout=timeout,text=True).strip()
def sh(*args):return adb('shell',*args)
pkg='pro.veor.upravlenie.fixture'
def nodes():
 sh('uiautomator','dump','/sdcard/net-qa.xml')
 return ET.fromstring(sh('cat','/sdcard/net-qa.xml')).findall('.//node')
def labels(ns):
 return [(n.get('text','')+' '+n.get('content-desc','')).strip() for n in ns]
def need(predicate,msg,seconds=25):
 end=time.monotonic()+seconds; last=[]
 while time.monotonic()<end:
  try:
   ns=nodes(); last=labels(ns)
   if predicate(ns,last): return ns
  except (ET.ParseError,subprocess.CalledProcessError):pass
  time.sleep(.3)
 raise AssertionError(msg+'; visible fixture text: '+str([x[:120] for x in last if x])[:1200])
def net():
 d=sh('dumpsys','connectivity')
 m=re.search(r'(?im)^\s*Active default network:\s*([^\r\n]+)',d)
 if not m:raise AssertionError('cannot identify active default network; no conclusion')
 v=m.group(1).strip().lower()
 return None if v in ('none','null','-1') else v
def await_net(on):
 end=time.monotonic()+25
 while time.monotonic()<end:
  if (net() is not None)==on:return
  time.sleep(.4)
 raise AssertionError('emulator default network did not change; no conclusion: '+str(net()))
def radio(on):
 if not on:
  sh('cmd','connectivity','airplane-mode','enable');sh('svc','wifi','disable');sh('svc','data','disable')
 else:
  sh('cmd','connectivity','airplane-mode','disable');sh('svc','wifi','enable');sh('svc','data','enable')
def shot(name):
 try: (proof/name).write_bytes(subprocess.check_output(['adb','exec-out','screencap','-p'],timeout=20))
 except Exception:pass
adb('install','-r',apk)
# NORMAL initial fixture permissions: no production connections, no VPS requests.
sh('wm','size','412x900');sh('wm','density',160)
assert sh('getprop','ro.build.version.sdk') == '37'
def home(): 
 sh('am','start','-W','-n',pkg+'/pro.veor.upravlenie.MainActivity')
 return need(lambda n,l: any('+ Сервер' in x for x in l),'real home entry')
try:ns=home()
except AssertionError:
 sh('am','force-stop',pkg);ns=home()
target=next(n for n,v in zip(ns,labels(ns)) if '+ Сервер' in v)
x,y,r,b=map(int,re.findall(r'\d+',target.attrib['bounds']));sh('input','tap',(x+r)//2,(y+b)//2)
need(lambda n,l: any('Последний ответ CONTROL' in x for x in l),'initial live snapshot')
await_net(True); print('BASELINE online, screen has a live in-process fixture snapshot',flush=True)
try:
 radio(False);await_net(False);print('Android reports no default network',flush=True)
 shot('offline-before.png')
 ns=need(lambda n,l:any('Нет связи с CONTROL' in x for x in l),'WebView did not expose actual radio loss',18)
 assert any('Показаны последние данные' in v for v in labels(ns))
 shot('offline.png')
 radio(True);await_net(True);print('Android has a restored default network',flush=True)
 ns=need(lambda n,l: not any('Нет связи с CONTROL' in x for x in l) and any('Последний ответ CONTROL' in x for x in l),'WebView did not reconcile after radio restored')
 shot('online.png');print('PASS: actual Android 17 WebView + real OS default-network loss/return; no production requests')
finally:
 radio(True)
