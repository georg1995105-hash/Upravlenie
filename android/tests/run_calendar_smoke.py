"""Source-pinned normal CalendarSmoke on the existing hosted disposable AVD.

Builds only the actual notifier, civil-date helper and existing instrumented
Activity plus two inert compile-time stubs. No product build, backend, account,
network, boot test, clock injection, published APK or real signing identity.
"""
import hashlib
import json
import os
import re
import secrets
import shutil
import subprocess as sp
import sys
import tempfile
import time
import zipfile
from pathlib import Path

PACKAGE='pro.veor.upravlenie.calendarfixture'
CLASS='pro.veor.upravlenie.CalendarSmoke'
PERMISSION='android.permission.POST_NOTIFICATIONS'
PASS='PASS projected 5, canonical clear, opt-in, catch-up, reschedule, bare nodes negative only, complete expense eligibility, UUID, invalidate, dedup'
PINS={
    'android/src/PaymentCalendar.java':'84472d8220c9a16c13c5d75e4d9d86a2a35607c445005e6db567b0398e2379b8',
    'android/src/RentalDates.java':'5a827a6402b682f03dd02b3e12dfe4c03f6ca387b146833fce057527b37202c6',
    'android/tests/CalendarSmoke.java':'06afd4a0e15f0fd48f87b5c95b596cbe2385d9a57069f57641499e035ee81320',
    'android/res/drawable/rental_reminder.xml':'8d12afd61f27fe8b3e00451e1af89e112fac940202c305079f8088939b28baa9',
}
ROOT=Path(__file__).resolve().parents[2]

def need(ok,message):
    if not ok:raise AssertionError(message)

def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()

def run(*args,timeout=40):
    cmd=list(map(str,args))
    try:
        p=sp.run(cmd,check=True,capture_output=True,text=True,timeout=timeout)
    except sp.CalledProcessError as e:
        print((e.stdout or '')[-2500:],(e.stderr or '')[-2500:],file=sys.stderr,flush=True)
        raise
    return p.stdout.strip()

def main():
    need(os.environ.get('GITHUB_ACTIONS')=='true' and os.environ.get('RUNNER_ENVIRONMENT')=='github-hosted'
        and os.environ.get('GITHUB_REPOSITORY')=='georg1995105-hash/Upravlenie'
        and os.environ.get('GITHUB_RUN_ATTEMPT')=='1','only first public hosted QA job')
    need(len(sys.argv)==2,'usage: run_calendar_smoke.py RUNNER_TEMP/proof')
    temp=Path(os.environ['RUNNER_TEMP']).resolve()
    proof=Path(sys.argv[1]).resolve()
    need(temp in proof.parents,'proof must be inside RUNNER_TEMP')
    proof.mkdir(parents=True,exist_ok=True)
    for name,digest in PINS.items():
        need(sha(ROOT/name)==digest,'exact reviewed source changed: '+name)

    sdk=Path(os.environ.get('ANDROID_SDK_ROOT') or os.environ['ANDROID_HOME']).resolve()
    bt=sdk/'build-tools'/'35.0.0';jar=sdk/'platforms'/'android-35'/'android.jar'
    jdk=Path(os.environ['JAVA_HOME']).resolve()/'bin'
    serial=os.environ.get('ANDROID_SERIAL','')
    need(re.fullmatch(r'emulator-[0-9]+',serial) is not None,'explicit hosted emulator only')
    def adb(*args,timeout=35):return run(sdk/'platform-tools'/'adb','-s',serial,*args,timeout=timeout)
    need(adb('get-state')=='device' and adb('shell','getprop','ro.kernel.qemu')=='1'
         and adb('shell','getprop','sys.boot_completed')=='1','existing booted disposable emulator')
    need(int(adb('shell','getprop','ro.build.version.sdk'))>=33,'notification permission API 33+ required')
    # Same authoritative AOSP user0 formats used by the earlier reminder
    # boot harness; never confuse another unlocked Android user with user0.
    try:user_state=adb('shell','cmd','user','is-user-unlocked','0').strip().lower()
    except sp.CalledProcessError:user_state=''
    unlocked=user_state=='true' or re.fullmatch(r'user (?:#)?0 (?:is )?unlocked',user_state) is not None
    if not unlocked and user_state!='false' and 'not unlocked' not in user_state:
        dump=adb('shell','dumpsys','user',timeout=10)
        unlocked=bool(re.search(r'(?:\b0\s*=\s*RUNNING_UNLOCKED\b|\bUser #0[^\n]*RUNNING_UNLOCKED\b|UserState\{0[^\n]*RUNNING_UNLOCKED\b|UserInfo\{0:[^\n]*\n(?:[^\n]*\n){0,18}?\s*State\s*[:=]\s*RUNNING_UNLOCKED\b)',dump,re.I))
    need(unlocked,'unlocked user 0 required')
    def installed():
        p=sp.run([str(sdk/'platform-tools'/'adb'),'-s',serial,'shell','pm','path',PACKAGE],
                 capture_output=True,text=True,timeout=10)
        value=p.stdout.strip()
        if not value and p.returncode in (0,1):return None
        need(p.returncode==0 and value.startswith('package:') and '\n' not in value,'unexpected package query')
        return value.removeprefix('package:')
    need(installed() is None,'fixture package must be absent; no replacement or data reuse')

    with tempfile.TemporaryDirectory(prefix='upravlenie-calendar-smoke-',dir=temp) as td:
        w=Path(td)
        for name in ('src','classes','compiled','dex','res/drawable'):(w/name).mkdir(parents=True)
        for name in ('android/src/PaymentCalendar.java','android/src/RentalDates.java','android/tests/CalendarSmoke.java'):
            shutil.copyfile(ROOT/name,w/'src'/Path(name).name)
        shutil.copyfile(ROOT/'android/res/drawable/rental_reminder.xml',w/'res/drawable/rental_reminder.xml')
        # Original classes keep their exact Java package/source. Only the test
        # application ID, resource scope and unexecuted tap target are fixtures.
        (w/'src/BuildValues.java').write_text('package pro.veor.upravlenie; final class BuildValues { static final String APP_ID="'+PACKAGE+'"; static final String LINK_SCHEME="calendarfixture"; }\n')
        (w/'src/MainActivity.java').write_text('package pro.veor.upravlenie; public final class MainActivity extends android.app.Activity {}\n')
        (w/'AndroidManifest.xml').write_text(f'''<manifest xmlns:android="http://schemas.android.com/apk/res/android" package="{PACKAGE}" android:versionCode="1" android:versionName="1">
 <uses-sdk android:minSdkVersion="26" android:targetSdkVersion="35"/>
 <uses-permission android:name="{PERMISSION}"/>
 <application android:label="Calendar synthetic QA" android:allowBackup="false" android:usesCleartextTraffic="false">
  <activity android:name="{CLASS}" android:exported="true"/>
  <activity android:name="pro.veor.upravlenie.MainActivity" android:exported="false"/>
  <receiver android:name="pro.veor.upravlenie.PaymentCalendar" android:exported="false"/>
 </application>
</manifest>''')
        run(bt/'aapt2','compile','--dir',w/'res','-o',w/'compiled')
        run(bt/'aapt2','link','-I',jar,'--manifest',w/'AndroidManifest.xml','-o',w/'base.apk',
            *sorted((w/'compiled').glob('*.flat')))
        run(jdk/'javac','-J-Xmx200m','-encoding','UTF-8','--release','8','-classpath',jar,
            '-d',w/'classes',*sorted((w/'src').glob('*.java')))
        run(bt/'d8','--min-api','26','--lib',jar,'--output',w/'dex',
            *sorted((w/'classes').rglob('*.class')),timeout=50)
        with zipfile.ZipFile(w/'base.apk','a',compression=zipfile.ZIP_DEFLATED) as z:
            z.write(w/'dex/classes.dex','classes.dex')
        run(bt/'zipalign','-f','-p','4',w/'base.apk',w/'aligned.apk')
        passfile=w/'fixture-pass';passfile.write_text(secrets.token_urlsafe(24)+'\n');passfile.chmod(0o600)
        run(jdk/'keytool','-genkeypair','-storetype','PKCS12','-keystore',w/'fixture.p12',
            '-storepass:file',passfile,'-alias','calendar-fixture','-dname','CN=Calendar offline fixture',
            '-keyalg','RSA','-keysize','2048','-validity','7',timeout=40)
        apk=w/'CalendarSmoke-fixture.apk'
        run(bt/'apksigner','sign','--ks',w/'fixture.p12','--ks-pass','file:'+str(passfile),
            '--out',apk,w/'aligned.apk')
        sig=run(bt/'apksigner','verify','--verbose','--print-certs',apk)
        need('Number of signers: 1' in sig and 'CN=Calendar offline fixture' in sig,'isolated disposable signing identity')
        package=run(bt/'aapt','dump','badging',apk).splitlines()[0]
        need("name='"+PACKAGE+"'" in package,'isolated manifest package')
        permissions=re.findall(r"^uses-permission[^:]*: name='([^']+)'",run(bt/'aapt','dump','permissions',apk),re.M)
        need(permissions==[PERMISSION],'exactly POST_NOTIFICATIONS, no INTERNET/boot permission')
        expected=sha(apk)
        log=''
        try:
            need('Success' in adb('install',apk,timeout=40),'real fixture installation')
            path=installed();need(path is not None,'installed fixture path')
            need(adb('shell','sha256sum',path).split()[0]==expected,'exact installed APK bytes')
            adb('shell','pm','grant',PACKAGE,PERMISSION)
            # Normal smoke only. No schedule/boot/clock/permission revoke.
            start=adb('shell','am','start','-W','-n',PACKAGE+'/'+CLASS,timeout=25)
            need('Status: ok' in start and 'Error:' not in start,'CalendarSmoke activity start')
            pid=None;until=time.monotonic()+25
            while time.monotonic()<until:
                if pid is None:
                    try:
                        value=adb('shell','pidof',PACKAGE,timeout=4)
                        if re.fullmatch(r'[0-9]+',value):pid=value
                    except sp.CalledProcessError:pass
                if pid:
                    log=adb('logcat','-d','--pid='+pid,'-v','threadtime','-s','CalendarSmoke:I','*:S',timeout=6)
                    need('CalendarSmoke: FAIL' not in log,'native smoke failed: '+log[-2000:])
                    if 'CalendarSmoke: '+PASS in log:break
                time.sleep(.25)
            need('CalendarSmoke: '+PASS in log,'missing actual native smoke marker')
            print('CALENDAR_SMOKE_PASS',serial,'api',adb('shell','getprop','ro.build.version.sdk'),'apk_sha256',expected,flush=True)
            print(log[-3000:],flush=True)
            (proof/'result.json').write_text(json.dumps({'apkSha256':expected,'sourcePins':PINS,
                'nativeActivity':True,'actualNotificationPermission':True,'actualNotificationSmoke':True,
                'bareNodesNegativeOnly':True,'clockChanged':False,'permissions':permissions},sort_keys=True)+'\n')
        finally:
            # Debug and cleanup restricted to this newly installed unique app.
            if log:(proof/'calendar-smoke.log').write_text(log[-10000:])
            if installed() is not None:
                need('Success' in adb('uninstall',PACKAGE,timeout=25),'remove disposable fixture')
                need(installed() is None,'disposable test package removed')

if __name__=='__main__':main()
