"""Run only on disposable hosted AVD. No Android bridge to live CONTROL/Telegram."""
from pathlib import Path
import os,json,re,time,subprocess as sp,xml.etree.ElementTree as ET
P='test.phantom.observer.lab'; C=P+'/pro.veor.upravlenie.LabScreen'; N=25037
assert os.environ.get('RUNNER_ENVIRONMENT')=='github-hosted'
def adb(*args,check=True):
 r=sp.run(['adb',*map(str,args)],stdout=sp.PIPE,stderr=sp.STDOUT,timeout=40)
 if check and r.returncode:raise RuntimeError('adb '+str(args[:3])+' '+r.stdout.decode(errors='replace')[-250:])
 return r.stdout.decode(errors='replace').strip()
def sh(*a,**kw):return adb('shell',*a,**kw)
def retry(f,timeout=22):
 start=time.monotonic();last=''
 while time.monotonic()-start<timeout:
  try:
   last=f()
   if last:return last
  except (RuntimeError,ET.ParseError,ValueError) as e:last=str(e)
  time.sleep(.5)
 raise AssertionError('timeout '+str(last)[:180])
def locked():return bool(re.search(r'deviceLocked=(?:true|1)\b',sh('dumpsys','trust')))
def nodes():
 sh('uiautomator','dump','/sdcard/observer-ui.xml',check=False)
 return ET.fromstring(adb('exec-out','cat','/sdcard/observer-ui.xml')).iter('node')
def labels():
 return [x.attrib.get('text','') for x in nodes()]
def tap_title():
 for x in nodes():
  if x.attrib.get('text') in ('Независимая проверка','Независимая проверка: внешний вход недоступен'):
   l,t,r,b=map(int,re.findall(r'\d+',x.attrib['bounds']));sh('input','tap',(l+r)//2,(t+b)//2);return True
 return False
def notice_keys():
 return [l for l in sh('cmd','notification','list').splitlines() if '|'+P+'|24039|' in l]
def put(status,id,changed):
 global last
 retry(lambda:int(sh('date','+%s'))>last,5); last=int(sh('date','+%s'))
 value=f'OBS1 {last} {id} {changed} {status}\n'
 Path('sample').write_text(value)
def job(allow_missing=False):
 sh('run-as',P,'rm','-f','files/result')
 out=sh('cmd','jobscheduler','run','-f',P,N)
 assert 'Running job' in out,out
 def answer():
  r=sh('run-as',P,'cat','files/result',check=False)
  if r.startswith(('UNAVAILABLE','NO_PROFILE','up ','down ','unknown ')):return r
  return ''
 res=retry(answer);assert not res.startswith('UNAVAILABLE') and (allow_missing or not res.startswith('NO_PROFILE')),res
 return res.split()
def send_screen(enroll=False):
 sh('am','start','-W','-n',C,'--ez','enrollTest',str(enroll).lower());time.sleep(.4)
adb('install','-r','dist/test.apk');adb('reverse','tcp:18443','tcp:18443')
assert 'telegram' not in sh('pm','list','packages').lower()
send_screen();assert job(allow_missing=True)==['NO_PROFILE','0']
print('PASS pre-enrolment: no independent identity, no post or fallback to owner key',flush=True)
send_screen(enroll=True);sh('pm','grant',P,'android.permission.POST_NOTIFICATIONS')
sh('settings','put','secure','lock_screen_show_notifications','1');sh('settings','put','secure','lock_screen_allow_private_notifications','0')
sh('locksettings','set-pin','2580'); sh('input','keyevent','KEYCODE_HOME');sh('input','keyevent','KEYCODE_SLEEP');retry(locked)
last=0;event=int(sh('date','+%s'));put('down',event,event)
started=time.monotonic();row=job();assert row[0:3]==['down','posted','1'] and int(row[3])>0 and row[4]=='true' and int(row[5])==event,row
post=row[3];assert locked();duration=round(time.monotonic()-started,1)
print('PASS native AndroidKeyStore fixture: OS active count=',row[2],'post_time_ms=',post,'private card=',row[4],'locked_before_unlock=1',flush=True)
put('down',event,event);again=job();assert again[2]=='1' and again[3]==post and locked(),again
print('PASS locked + background, forced scheduler, one native post before unlock; repeated fresh sample did not re-post; event_id=',event,'post_time_ms=',post,'delay_forced_s=',duration,flush=True)
sh('input','keyevent','KEYCODE_WAKEUP');time.sleep(1);assert locked()
lock_labels=retry(lambda:labels());assert not any('вход недоступен' in x or str(event) in x for x in lock_labels),lock_labels
print('LOCK_SCREEN actual sensitive text absent; explicitly redacted card visible=',any(x=='Откройте приложение' for x in lock_labels),flush=True)
sh('input','swipe','220','760','220','110','260');time.sleep(.4);sh('input','text','2580');sh('input','keyevent','KEYCODE_ENTER');retry(lambda:not locked())
def open_drawer():
 size=sh('wm','size');width,height=map(int,re.findall(r'(\d+)x(\d+)',size)[-1])
 sh('input','swipe',width//2,1,width//2,height*3//4,420);time.sleep(.45)
 return tap_title()
retry(open_drawer)
retry(lambda:'Событие №'+str(event) in labels());retry(lambda:sh('run-as',P,'cat','files/tap_receipt',check=False)==str(event)+' 0')
print('PASS tapped actual System UI notification, visible incident matched',event,flush=True)
now=int(sh('date','+%s'));put('up',event,now);res=job();assert res[0:3]==['up','posted','1'],res
sh('pm','revoke',P,'android.permission.POST_NOTIFICATIONS');send_screen();sh('input','keyevent','KEYCODE_HOME')
time.sleep(1.1);new=int(sh('date','+%s'));put('down',new,new);res=job()
assert res[0:3]==['down','blocked','0'],res
print('PASS permission denied: incident saved without native post',flush=True)
sh('am','force-stop',P); sh('run-as',P,'rm','-f','files/result')
out=sh('cmd','jobscheduler','run','-f',P,N,check=False);time.sleep(2)
assert 'No such file' in sh('run-as',P,'cat','files/result',check=False),out
assert 'stopped=true' in sh('dumpsys','package',P),out
print('PASS force-stop recorded separately; no delivery guarantee in that state',flush=True)
