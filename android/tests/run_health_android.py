"""One disposable, GitHub-hosted AVD. Enrol and use its real system credential."""
import hashlib
import itertools
import json
import os
from pathlib import Path
import re
import secrets
import subprocess
import sys
import time
from xml.etree import ElementTree as ET

apk, evidence = map(Path,sys.argv[1:])
evidence.mkdir(parents=True,exist_ok=True)
package = 'pro.veor.upravlenie.fixture'
activity = 'pro.veor.upravlenie.MainActivity'
if os.environ.get('RUNNER_ENVIRONMENT')!='github-hosted' or not re.fullmatch(r'emulator-\d+',os.environ.get('ANDROID_SERIAL','')):
    raise SystemExit('Only a fresh GitHub-hosted emulator is supported')

def adb(*args,timeout=12):
    return subprocess.check_output(['adb',*map(str,args)],timeout=timeout)

def shell(*args):
    return adb('shell',*args).decode().strip()

def focus():
    lines = shell('dumpsys','window').splitlines()
    return next((line.strip() for line in lines if 'mCurrentFocus=' in line),'')

serial = itertools.count()
def visible():
    # A failed dump must never reuse the previous screen.
    path='/data/local/tmp/health-qa-'+str(next(serial))+'.xml'
    shell('uiautomator','dump','--compressed',path)
    raw = adb('exec-out','cat',path)
    return raw, list(ET.fromstring(raw).iter('node'))

def labels(node):
    return [' '.join(node.get(key,'').split()) for key in ('text','content-desc')]

def label(node):
    return ' '.join(labels(node)).strip()

def wait_for(predicate,description):
    deadline=time.monotonic()+26
    while time.monotonic()<deadline:
        try:
            for node in visible()[1]:
                if predicate(node):
                    return node
        except (ET.ParseError,subprocess.SubprocessError):
            pass
        time.sleep(0.35)
    print('No UI match for',description,'foreground',focus(),flush=True)
    raise AssertionError('Expected UI anchor '+description)

def find(text):
    return wait_for(lambda node:text in label(node),text)

def tap(text):
    print('Tap',text,flush=True)
    node=wait_for(lambda n:text in labels(n) and n.get('enabled')=='true' and n.get('clickable')=='true',text)
    left,top,right,bottom=map(int,re.findall(r'-?\d+',node.get('bounds','')))
    assert 0<=(left+right)//2<412 and 0<=(top+bottom)//2<900 and left<right and top<bottom
    shell('input','tap',(left+right)//2,(top+bottom)//2)

def capture(name,anchors):
    print('Capture',name,flush=True)
    before=focus()
    if package+'/'+activity not in before:
        raise AssertionError('Synthetic app is not foreground')
    png=adb('exec-out','screencap','-p')
    raw,nodes=visible()
    after=focus()
    files={name+'-before.txt':before.encode(),name+'.png':png,name+'-hierarchy.xml':raw,name+'-after.txt':after.encode()}
    digests={}
    for filename,value in files.items():
        (evidence/filename).write_bytes(value)
        digests[filename]=hashlib.sha256(value).hexdigest()
    (evidence/(name+'-digests.json')).write_text(json.dumps(digests,sort_keys=True))
    assert png.startswith(b'\x89PNG\r\n\x1a\n') and package+'/'+activity in after
    assert all(any(text in label(node) for node in nodes) for text in anchors),anchors

assert adb('emu','avd','name').decode().splitlines()[0]=='HealthPhone'
assert '1' in [shell('getprop',key) for key in ('ro.kernel.qemu','ro.boot.qemu')]
assert shell('getprop','ro.build.version.sdk')=='37'
print('Installing on Android 17 test phone',flush=True)
assert b'Success' in adb('install','-r',apk,timeout=60)
paths=shell('pm','path',package).splitlines()
assert len(paths)==1 and paths[0].startswith('package:/data/app/') and paths[0].endswith('/base.apk')
installed=hashlib.sha256(adb('exec-out','cat',paths[0][len('package:'):],timeout=30)).hexdigest()
assert installed==hashlib.sha256(apk.read_bytes()).hexdigest()
(evidence/'installed.sha256').write_text(installed+'\n')
shell('input','keyevent','KEYCODE_WAKEUP')
shell('wm','dismiss-keyguard')
shell('wm','size','412x900')
shell('wm','density',160)
pin=str(100000+secrets.randbelow(900000))
# Never print PIN or credential UI. The workflow disposes the entire AVD.
print('Enrolling disposable system credential',flush=True)
try:
    credential = subprocess.run(['adb','shell','locksettings','set-pin',pin],stdout=subprocess.DEVNULL,
                                stderr=subprocess.DEVNULL,timeout=18)
except subprocess.TimeoutExpired:
    raise AssertionError('Credential enrolment timeout') from None
if credential.returncode != 0:
    raise AssertionError('Cannot enrol a fresh emulator credential')
print('Opening test app and waiting for SystemUI',flush=True)
adb('shell','am','start','-W','-n',package+'/'+activity,timeout=30)
wait_for(lambda n:n.get('package') in {'com.android.systemui','com.android.settings'} and
         (n.get('password')=='true' or n.get('class')=='android.widget.EditText'
          or 'Подтвердите вход' in label(n)), 'system credential prompt')
print('Credential prompt visible',flush=True)
try:
    result=subprocess.run(['adb','shell','input','keyevent',*['KEYCODE_'+digit for digit in pin],'KEYCODE_ENTER'],
                          stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,timeout=12)
except subprocess.TimeoutExpired:
    raise AssertionError('Credential input timeout') from None
assert result.returncode==0
del pin
print('Waiting for signed-in fixture screen',flush=True)
try:
    find('Бот · Неисправно')
    capture('home',['Бот · Неисправно','Помощник'])
    tap('Помощник')
    find('Монитор бота')
    capture('facts',['Что происходит?', 'Монитор бота'])
    tap('Что делать?')
    find('Локальная справка')
    capture('guide',['Когда остановиться','Локальная справка'])
    tap('Поручить Codex')
    find('Локальный черновик')
    tap('Предпросмотр')
    find('Отправка недоступна')
    capture('draft',['Предпросмотр черновика','Отправка недоступна'])
    tap('Выполнить')
    tap('Обновить сводку')
    find('Бот · Неисправно')
    assert not any('Предпросмотр черновика' in label(n) for n in visible()[1])
    print('Synthetic Android summary, local help, draft and read-only refresh passed')
except Exception:
    if package+'/'+activity in focus():
        capture('failed',[])
    raise
