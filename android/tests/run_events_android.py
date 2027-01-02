"""An isolated notification package on the same disposable Android 17 phone."""
from pathlib import Path
import hashlib
import json
import os
import re
import subprocess
import time


def verify(apk,evidence,package,activity,adb,shell,unlock_fixture,confirm_system,
           find,reach,visible,label,capture,wait_for):
    assert os.environ['RUNNER_ENVIRONMENT']=='github-hosted'
    assert package=='pro.veor.upravlenie.events' and apk.is_file()
    tools=Path(os.environ['ANDROID_HOME'])/'build-tools/35.0.0'
    def inspect(*args):
        return subprocess.check_output([tools/args[0],*args[1:],apk],text=True,timeout=30)
    badging=inspect('aapt','dump','badging')
    assert "package: name='"+package+"' versionCode='30' versionName='1.1.26'" in badging
    assert "launchable-activity: name='"+activity+"'" in badging
    permissions=[s for s in inspect('aapt','dump','permissions').splitlines() if s.startswith('uses-permission')]
    assert permissions==["uses-permission: name='android.permission.POST_NOTIFICATIONS'"],permissions
    manifest=subprocess.check_output([tools/'aapt','dump','xmltree',apk,'AndroidManifest.xml'],text=True,timeout=30)
    assert 'E: receiver' not in manifest and manifest.count('E: service ')==1
    assert 'android.permission.BIND_JOB_SERVICE' in manifest and 'pro.veor.upravlenie.HealthJob' in manifest
    signer=inspect('apksigner','verify','--verbose','--print-certs')
    assert 'Number of signers: 1' in signer.splitlines()
    assert 'Signer #1 certificate DN: CN=Upravlenie offline fixture' in signer.splitlines()
    assert b'Success' in adb('install',apk,timeout=60)
    paths=shell('pm','path',package).splitlines()
    assert len(paths)==1 and paths[0].startswith('package:/data/app/') and paths[0].endswith('/base.apk')
    installed=hashlib.sha256(adb('exec-out','cat',paths[0][len('package:'):],timeout=30)).hexdigest()
    assert installed==hashlib.sha256(apk.read_bytes()).hexdigest()
    (evidence/'events-installed.sha256').write_text(installed+'\n')

    def posted():
        keys=shell('cmd','notification','list').splitlines()
        return [s.split('|')[3] for s in keys if '|'+package+'|24038|' in s]
    def until(check,name,timeout=16):
        limit=time.monotonic()+timeout
        while time.monotonic()<limit:
            if check():return
            time.sleep(.6)
        raise AssertionError('No evidence for '+name)
    def locked():
        return bool(re.search(r'deviceLocked=(?:1|true)\b',shell('dumpsys','trust')))
    def top():
        for _ in range(3):shell('input','swipe',210,195,210,710,240)
        time.sleep(.4)
    def fixture(case,result):
        top()
        shell('am','start','-W','-n',package+'/'+activity,'--es','event_fixture',case)
        time.sleep(3.2)
        # Re-entering the activity can itself trigger the read. A denied
        # response removes the refresh button immediately.
        if not any(result in label(n) for n in visible()[1]):
            reach('Обновить события')
        if case=='restored':
            reach(result,False,prefix=True)
        else:
            find(result)
        assert not any('NEVER_RENDER' in label(n) for n in visible()[1])

    print('Testing local notification delivery, with no network or external messenger',flush=True)
    unlock_fixture()
    find('События сервисов · 3')
    reach('События сервисов',prefix=True)
    find('Уведомления отключены')
    reach('Оповещение подавлено источником',False,prefix=True)
    capture('events-denied',['Уведомления отключены','Оповещение подавлено источником'])
    reach('Только история',False,prefix=True)
    assert not posted()
    top()
    reach('Настроить уведомления')
    allow=wait_for(lambda node:node.get('resource-id','').endswith('/permission_allow_button')
                   and node.get('package','').endswith('.permissioncontroller'),'notification permission dialog')
    a,b,c,d=map(int,re.findall(r'-?\d+',allow.get('bounds','')))
    assert 0<=(a+c)//2<412 and 0<=(b+d)//2<900
    shell('input','tap',(a+c)//2,(b+d)//2)
    confirm_system(allow_return=True)
    assert not posted()
    shell('input','keyevent','KEYCODE_HOME')
    shell('cmd','battery','unplug')
    try:
        shell('cmd','power','set-mode',1)
        until(lambda:shell('settings','get','global','low_power')=='1','battery saver active')
        shell('input','keyevent','KEYCODE_SLEEP')
        until(locked,'device locked',25)
        # Force the registered periodic job once. This verifies the worker and
        # OS delivery on a locked AVD. It is not a measurement of scheduler SLA.
        started=time.monotonic()
        result=shell('cmd','jobscheduler','run','-f',package,24037)
        assert 'Running job' in result,result
        until(lambda:posted()==['service-event-4'],'single active notification')
        duration=round(time.monotonic()-started,3)
        assert locked() and duration<900
        assert shell('settings','get','global','low_power')=='1'
        receipt=dict(apk=installed,emulator=True,source='synthetic',job='forced',locked=True,
                     batterySaver=True,secondsAfterForcedDispatch=duration,active=posted())
        (evidence/'events-locked.json').write_text(json.dumps(receipt,sort_keys=True))
    finally:
        shell('cmd','power','set-mode',0)
        shell('cmd','battery','reset')
        shell('input','keyevent','KEYCODE_WAKEUP')
        shell('wm','dismiss-keyguard')
    if locked():confirm_system()
    until(lambda:not locked(),'device unlocked')
    shell('cmd','statusbar','expand-notifications')
    title=find('События сервисов')
    assert title.get('package')=='com.android.systemui'
    left,top_y,right,bottom=map(int,re.findall(r'-?\d+',title.get('bounds','')))
    assert 0<=(left+right)//2<412 and 0<=(top_y+bottom)//2<900
    shell('input','tap',(left+right)//2,(top_y+bottom)//2)
    confirm_system(allow_return=True)
    find('Доставлено в Android')
    find('В фоне')
    capture('events-posted',['Бот · Изменение','Доставлено в Android','В фоне'])
    until(lambda:not posted(),'notification dismissed on tap')
    reach('Отметить прочитанным')
    find('Прочитано')
    shell('am','force-stop',package)
    unlock_fixture()
    find('События сервисов · 3')
    reach('События сервисов',prefix=True)
    reach('Прочитано',False,prefix=True)
    capture('events-cold',['Бот · Изменение','Прочитано','Доставлено в Android'])
    assert not posted()
    fixture('outage','Нет ответа от источника.')
    capture('events-offline',['Сохранено','Нет ответа от источника.'])
    fixture('unsupported','Сервер пока не поддерживает ленту.')
    fixture('lost','Позиция чтения сохранена.')
    fixture('invalid','Формат ленты не поддерживается.')
    assert not posted()
    fixture('truncated','Позиция чтения сохранена.')
    assert not posted()
    assert not any('Бот · Восстановление' in label(n) for n in visible()[1])
    capture('events-truncated',['Позиция чтения сохранена','События сервисов · 3'])
    fixture('window','записи 5–6')
    until(lambda:posted()==['service-event-106'],'one fresh opening after full window')
    reach('Бот · Сбой',False,prefix=True)
    capture('events-gap',['Часть истории пропущена','записи 5–6','Бот · Сбой'])
    fixture('restored','Бот · Восстановление')
    until(lambda:sorted(posted())==['service-event-106','service-event-107'],'independent explicit resolution')
    capture('events-restored',['Часть истории пропущена','Бот · Восстановление'])
    proof=dict(receipt,readPersisted=True,duplicateAfterRestart=False,deniedStored=True,
               lostCursorPreserved=True,window=[7,106],restored=posted(),telegram=False,independentSource=False)
    for reason in ('denied','race'):
        fixture(reason,'Доступ к событиям закрыт')
        until(lambda:not posted(),'service notifications cancelled on revocation')
        assert not any(any(s in label(n) for s in ('События сервисов','Прочитано','Бот · Восстановление',
            'Обновить события','Отметить прочитанным')) for n in visible()[1])
        capture('events-'+reason+'-closed',['Доступ к событиям закрыт','Бот · Неисправно'])
        # Neither status should leave the job in the system's registered list.
        registered=shell('dumpsys','jobscheduler').split('Pending queue:')[0]
        assert not any(package in line and re.search(r'JOB #[^:]*?/24037:',line) for line in registered.splitlines())
        proof[reason+'Closed']=True
        if reason=='denied':
            shell('am','force-stop',package)
            unlock_fixture()
            find('События сервисов · 100')
            reach('События сервисов',prefix=True)
            reach('Бот · Восстановление',False,prefix=True)
            assert not posted()
    (evidence/'events-result.json').write_text(json.dumps(proof,sort_keys=True))
    print('EVENTS_ANDROID_PASS forced_job=1 locked=1 saver=1 native_notice=1 read_persisted=1 recovery=1',flush=True)
