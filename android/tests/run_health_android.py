"""One disposable, GitHub-hosted AVD. Enrol and use its real system credential."""
import hashlib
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

def visible():
    path='/data/local/tmp/health-qa.xml'
    shell('uiautomator','dump','--compressed',path)
    raw = adb('exec-out','cat',path)
    return raw, list(ET.fromstring(raw).iter('node'))

def label(node):
    return (node.get('text') or node.get('content-desc','')).strip()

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
    raise AssertionError('Expected UI anchor '+description)

def find(text):
    return wait_for(lambda node:text in label(node),text)

def tap(text):
    node=wait_for(lambda n:label(n)==text and n.get('enabled')=='true' and n.get('clickable')=='true',text)
    left,top,right,bottom=map(int,re.findall(r'-?\d+',node.get('bounds','')))
    assert 0<=(left+right)//2<412 and 0<=(top+bottom)//2<900 and left<right and top<bottom
    shell('input','tap',(left+right)//2,(top+bottom)//2)

def capture(name,anchors):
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

assert shell('getprop','ro.kernel.qemu')=='1'
assert shell('getprop','ro.build.version.sdk')=='37'
adb('install','-r',apk,timeout=60)
shell('input','keyevent','KEYCODE_WAKEUP')
shell('wm','dismiss-keyguard')
shell('wm','size','412x900')
shell('wm','density',160)
pin=str(100000+secrets.randbelow(900000))
# Never print PIN or credential UI. The workflow disposes the entire AVD.
credential = subprocess.run(['adb','shell','locksettings','set-pin',pin],stdout=subprocess.DEVNULL,
                            stderr=subprocess.DEVNULL,timeout=12)
if credential.returncode != 0:
    raise AssertionError('Cannot enrol a fresh emulator credential')
shell('am','start','-W','-n',package+'/'+activity)
wait_for(lambda n:n.get('package') in {'com.android.systemui','com.android.settings'} and
         (n.get('password')=='true' or n.get('class')=='android.widget.EditText'
          or 'Подтвердите вход' in label(n)), 'system credential prompt')
for digit in pin:
    shell('input','keyevent','KEYCODE_'+digit)
shell('input','keyevent','KEYCODE_ENTER')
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
