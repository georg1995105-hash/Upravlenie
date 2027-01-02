#!/usr/bin/env python3
"""Disposable Android 17: actual generic bridge epoch transitions only."""
import hashlib
import itertools
import os
import re
import secrets
import subprocess as sp
import sys
import time
import xml.etree.ElementTree as ET
from pathlib import Path

assert os.environ.get('RUNNER_ENVIRONMENT')=='github-hosted'
assert len(sys.argv)==2
apk=Path(sys.argv[1]).resolve()
package='pro.veor.upravlenie.fixture'
activity='pro.veor.upravlenie.MainActivity'
def adb(*args,timeout=20):
    return sp.check_output(['adb',*map(str,args)],timeout=timeout)
def shell(*args):return adb('shell',*args).decode().strip()
serial=itertools.count()
def nodes():
    # A failed uiautomator dump must not reuse a previous credential/app tree.
    name='/data/local/tmp/role-ui-'+str(next(serial))+'.xml'
    try:
        result=adb('shell','uiautomator','dump',name,timeout=18).decode(errors='replace')
        if 'dumped to:' not in result or name not in result or 'ERROR' in result:
            raise OSError('no current UI hierarchy')
        return list(ET.fromstring(adb('exec-out','cat',name)).iter('node'))
    finally:
        try:adb('shell','rm','-f',name)
        except sp.SubprocessError:pass
def labels(n):return (n.get('text',''),n.get('content-desc',''))
def locate(text,*,prefix=False):
    for n in nodes():
        if any(v.startswith(text) if prefix else v==text for v in labels(n)):
            return n
def await_label(text,*,prefix=False,seconds=50):
    limit=time.monotonic()+seconds
    while time.monotonic()<limit:
        try:
            n=locate(text,prefix=prefix)
            if n is not None:return n
        except (sp.SubprocessError,ET.ParseError,OSError):pass
        time.sleep(.35)
    print_safe_labels();raise AssertionError('missing label '+text)
def point(n,*,native=False):
    x,y,a,b=map(int,re.findall(r'\d+',n.get('bounds','')))
    mid=(y+b)//2
    if x<a and y<b and 35<mid<(850 if native else 727):
        shell('input','tap',(x+a)//2,mid)
        time.sleep(.65)
        return True
    return False
def reach(text,*,prefix=False,native=False):
    for _ in range(14):
        try:
            n=locate(text,prefix=prefix)
            if n is not None and point(n,native=native):return
        except (sp.SubprocessError,ET.ParseError,OSError):pass
        shell('input','swipe',210,705,210,345,380)
        time.sleep(.35)
    print_safe_labels();raise AssertionError('cannot tap '+text)
def present(text):
    for _ in range(3):
        try:return locate(text) is not None
        except (sp.SubprocessError,ET.ParseError,OSError):time.sleep(.35)
    raise AssertionError('current UI hierarchy unavailable')
def print_safe_labels():
    # Only disposable app text; never print system credential screen.
    try:
        visible=[v[:150] for n in nodes() if n.get('package')==package for v in labels(n) if v]
        print('ROLE_FIXTURE_APP_LABELS',visible[:40],flush=True)
    except (sp.SubprocessError,ET.ParseError,OSError):pass

assert adb('emu','avd','name').decode().splitlines()[0]=='HealthPhone'
assert '1' in [shell('getprop',k) for k in ('ro.kernel.qemu','ro.boot.qemu')]
assert shell('getprop','ro.build.version.sdk')=='37'
assert b'Success' in adb('install','-r',apk,timeout=60)
paths=shell('pm','path',package).splitlines()
assert len(paths)==1 and paths[0].startswith('package:/data/app/') and paths[0].endswith('/base.apk')
installed=hashlib.sha256(adb('exec-out','cat',paths[0][len('package:'):],timeout=30)).hexdigest()
assert installed==hashlib.sha256(apk.read_bytes()).hexdigest()
shell('input','keyevent','KEYCODE_WAKEUP')
shell('wm','dismiss-keyguard')
shell('wm','size','412x900')
shell('wm','density',160)
pin=str(100000+secrets.randbelow(900000))
def silent(args,timeout):
    try:return sp.run(args,stdout=sp.DEVNULL,stderr=sp.DEVNULL,timeout=timeout).returncode
    except sp.TimeoutExpired:raise AssertionError('credential timeout') from None
assert silent(['adb','shell','locksettings','set-pin',pin],20)==0
def focus_component():
    # Log only the focused package/class, never system credential hierarchy.
    raw=shell('dumpsys','window')
    for line in raw.splitlines():
        if 'mCurrentFocus=' not in line:continue
        matched=re.search(r'\bu\d+\s+([A-Za-z0-9_.]+/[A-Za-z0-9_.$]+)',line)
        if matched:return matched.group(1)
    return ''
def known_pin_component(component):
    if '/' not in component:return False
    pkg,cls=component.split('/',1)
    if cls.startswith('.'):cls=pkg+cls
    return pkg=='com.android.settings' and cls in {
        'com.android.settings.password.ConfirmLockPassword',
        'com.android.settings.password.ConfirmLockPassword$InternalActivity'}
def process_ids():
    result=sp.run(['adb','shell','pidof',package],stdout=sp.PIPE,stderr=sp.DEVNULL,text=True,timeout=15)
    return result.stdout.strip().split() if result.returncode==0 else []
def credential(cold=False):
    limit=time.monotonic()+70
    while time.monotonic()<limit:
        try:
            focused=focus_component()
            try:current=nodes()
            except (sp.SubprocessError,ET.ParseError,OSError):current=[]
            found=any(n.get('package') in {'com.android.systemui','com.android.settings'} and
                (n.get('password')=='true' or n.get('class')=='android.widget.EditText' or
                 n.get('resource-id','').endswith('/pinEntry') or
                 any(v.startswith('Подтвердите') for v in labels(n))) for n in current)
            # Never mistake an already visible protected app for a cold PIN
            # challenge. A new process must prove actual owner authentication.
            if cold and focused.startswith(package+'/') and any(
                n.get('package')==package and 'Управление серверами' in labels(n) for n in current):
                raise AssertionError('protected home visible before cold owner credential')
            if found or known_pin_component(focused):
                actual=focus_component()
                if actual and not actual.startswith(('com.android.settings/','com.android.systemui/')):continue
                if not found and not known_pin_component(actual):continue
                print('ROLE_FIXTURE_CREDENTIAL_FOCUS',actual or 'fresh system credential nodes',flush=True)
                assert silent(['adb','shell','input','keyevent',*['KEYCODE_'+d for d in pin],'KEYCODE_ENTER'],15)==0
                time.sleep(1)
                return
        except (sp.SubprocessError,ET.ParseError,OSError):pass
        time.sleep(.35)
    try:print('ROLE_FIXTURE_CREDENTIAL_TIMEOUT_FOCUS',focus_component(),'pid_count',len(process_ids()),flush=True)
    except (sp.SubprocessError,OSError):pass
    print_safe_labels()
    raise AssertionError('native credential prompt missing')
def open_app():
    output=adb('shell','am','start','-W','-n',package+'/'+activity,timeout=30).decode(errors='replace')
    print('ROLE_FIXTURE_LAUNCH',[x.strip() for x in output.splitlines() if x.startswith(('Status:','Activity:','WaitTime:'))],flush=True)
    credential(cold=True)
    await_label('Управление серверами')
def servers():
    reach('Управление серверами')
    await_label('Серверы')

def logs():
    return adb('logcat','-d','-s','UpravlenieEpochFixture:I','*:S').decode(errors='replace')
def diagnose():
    try:print('BRIDGE_FIXTURE_LOG',logs()[-3000:],flush=True)
    except sp.SubprocessError:pass
    try:print('BRIDGE_FIXTURE_FOCUS',focus_component(),'PIDS',process_ids(),flush=True)
    except sp.SubprocessError:pass
    # Only fixture process/error markers, not general logcat or credential text.
    try:
        raw=adb('logcat','-d','-s','AndroidRuntime:E','*:S').decode(errors='replace')
        safe=[line[-250:] for line in raw.splitlines() if
            'Process: '+package+', PID:' in line or 'AssertionError: fixture' in line or
            'AssertionError: old ticket' in line or 'MainActivity.fixtureEpoch' in line or
            'MainActivity.consumeBridgeEpochFixture' in line]
        if safe:print('BRIDGE_FIXTURE_ANDROID_RUNTIME',safe[-15:],flush=True)
    except sp.SubprocessError:pass
    print_safe_labels()
def received(marker,seconds=40):
    until=time.monotonic()+seconds
    while time.monotonic()<until:
        raw=logs()
        if 'TRIGGER_FAILED ' in raw:
            diagnose();raise AssertionError('fixture trigger itself refused')
        if marker in raw:return
        time.sleep(.25)
    diagnose();raise AssertionError('missing bridge fixture marker '+marker)
def start_activity(*extra):
    result=adb('shell','am','start','-W','-n',package+'/'+activity,*extra,timeout=30).decode(errors='replace')
    print('BRIDGE_FIXTURE_LAUNCH',[x.strip() for x in result.splitlines() if x.startswith(('Status:','Activity:','WaitTime:'))],flush=True)
def trigger(mode,case=None):
    label='release-'+case if mode=='release' else mode
    start_activity('--es','bridge_epoch_fixture',mode)
    received('INTENT_RECEIVED '+label+' ')
    received('GATE_READY '+label+' ')
    if mode!='release':received('JS_REQUEST '+mode)
    if process_ids()!=original_pid:
        diagnose();raise AssertionError('fixture process changed during trigger')
def home():
    shell('input','keyevent','KEYCODE_HOME')
    until=time.monotonic()+12
    while time.monotonic()<until:
        component=focus_component()
        if component and not component.startswith(package+'/'):return
        time.sleep(.3)
    diagnose();raise AssertionError('actual owner focus loss not observed')
def reopen():
    start_activity()
    limit=time.monotonic()+25
    while time.monotonic()<limit:
        try:
            focus=focus_component()
            if known_pin_component(focus):
                credential();await_label('Серверы');break
            current=nodes()
            if any(n.get('package') in {'com.android.systemui','com.android.settings'} and
                (n.get('password')=='true' or n.get('resource-id','').endswith('/pinEntry')) for n in current):
                credential();await_label('Серверы');break
            if focus.startswith(package+'/') and any(n.get('package')==package and 'Серверы' in labels(n) for n in current):break
        except (sp.SubprocessError,ET.ParseError,OSError):pass
        time.sleep(.3)
    else:
        diagnose();raise AssertionError('actual owner did not return to Servers')
    if process_ids()!=original_pid:
        diagnose();raise AssertionError('fixture process changed across focus loss')
open_app()
servers()
original_pid=process_ids()
assert len(original_pid)==1,'disposable app process missing'
for mode,code,writes in (('closedRead','READ_FAILED',0),('read','READ_FAILED',0),
                        ('write','WRITE_UNKNOWN',1),('notSent','NOT_SENT',1),('fresh','RAW',1)):
    trigger(mode)
    received('ACCEPTED '+mode)
    if mode!='fresh':
        home()
        if mode=='closedRead':
            received('CLOSED_REPLY '+mode)
            reopen()
        else:
            reopen()
            trigger('release',mode)
            received('REOPENED '+mode)
            if mode=='notSent':received('REAL_PRE_SEND_GUARD '+mode)
    received('ANSWER '+mode+' '+code+' writes='+str(writes))
    all_logs=logs()
    assert all_logs.count('ANSWER '+mode+' ')==1
    assert all_logs.count('ACCEPTED '+mode)==1
    assert all_logs.count('JS_REQUEST '+mode)==1
    print('BRIDGE_EPOCH_CASE_PASS',mode,code,'writes='+str(writes),flush=True)
print('BRIDGE_EPOCH_ANDROID_PASS installedSha='+installed+' closed gate; reopened owner; stale read/write held; real known NOT_SENT; fresh response; no replay',flush=True)
