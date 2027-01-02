"""One disposable, GitHub-hosted AVD. Enrol and use its real system credential."""
import hashlib
import itertools
import json
import os
from pathlib import Path
import re
import secrets
import struct
import subprocess
import tempfile
import zlib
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

def validate_png(data):
    # A guest screencap crash can return plain text even with adb exit code 0.
    if not data.startswith(b'\x89PNG\r\n\x1a\n'):
        if b'hasReadColorBufferDma' in data:
            raise ValueError('guest screencap aborted in hasReadColorBufferDma')
        raise ValueError(f'not a PNG ({len(data)} bytes)')
    if not data.endswith(b'\x00\x00\x00\x00IEND\xaeB\x60\x82'):
        raise ValueError('incomplete PNG')
    if data[8:16]!=b'\0\0\0\rIHDR' or len(data)>32*1024*1024:
        raise ValueError('invalid PNG header or length')
    width,height,depth,color,compression,filtering,interlace=struct.unpack('>IIBBBBB',data[16:29])
    if not (320<=width<height<=4096 and depth==8 and color in (2,6)
            and not (compression or filtering or interlace)):
        raise ValueError(f'unexpected screen format {width}x{height}, {depth} bits, color type {color}')
    offset=8
    compressed=bytearray()
    while offset<len(data):
        size=int.from_bytes(data[offset:offset+4],'big')
        end=offset+8+size
        kind=data[offset+4:offset+8]
        if end+4>len(data) or zlib.crc32(data[offset+4:end])!=int.from_bytes(data[end:end+4],'big'):
            raise ValueError('PNG checksum mismatch')
        if kind==b'IDAT':
            compressed.extend(data[offset+8:end])
        if kind==b'IEND' and end+4!=len(data):
            raise ValueError('unexpected second frame')
        offset=end+4
    stride=1+width*(3 if color==2 else 4)
    decoder=zlib.decompressobj()
    scan=decoder.decompress(compressed,stride*height+1)
    if not decoder.eof or decoder.unused_data or len(scan)!=stride*height or max(scan[::stride])>4:
        raise ValueError('incomplete PNG scanlines')
    if len(set(scan))<16:
        raise ValueError('empty or blank screen')
    return width,height

def console_frame(mode):
    # Emulator versions use either the selected directory or the AVD console_out directory.
    avd=Path(os.environ['ANDROID_AVD_HOME'])/'HealthPhone.avd'
    with tempfile.TemporaryDirectory(prefix='health-screen-') as folder:
        name='health-'+secrets.token_hex(12)+'.png'
        paths=[avd/'console_out'/name,Path.cwd()/name,avd/name]
        if any(path.exists() for path in paths):
            raise ValueError('pre-existing capture')
        target={'relative':name,'absolute':Path(folder)/name,'directory':folder}[mode]
        result=adb('emu','screenrecord','screenshot',target)
        if b'KO:' in result:
            raise ValueError('emulator refused this destination')
        deadline=time.monotonic()+2
        while time.monotonic()<deadline:
            candidates=paths+list(Path(folder).glob('*.png'))
            for path in candidates:
                if path.is_file() and not path.is_symlink() and 0<path.stat().st_size<=32*1024*1024:
                    data=path.read_bytes()
                    if data.endswith(b'IEND\xaeB\x60\x82'):
                        return data
            time.sleep(.1)
    raise ValueError('emulator did not write a complete frame')

def screenshot(notes):
    # Prefer the host display. The Android 17 guest image may abort in GPU readback.
    for source,read in [('console-file',lambda:console_frame('relative')),
                        ('console-path',lambda:console_frame('absolute')),
                        ('console-directory',lambda:console_frame('directory')),
                        ('guest',lambda:adb('exec-out','screencap','-p'))]:
        try:
            data=read()
            width,height=validate_png(data)
        except (ValueError,OSError,subprocess.SubprocessError,struct.error,zlib.error) as error:
            notes.append(source+' failed: '+str(error)[:200])
            print(notes[-1],flush=True)
            continue
        notes.append(f'{source} {width}x{height} {len(data)} bytes')
        print(notes[-1],flush=True)
        return data
    raise AssertionError('No valid Android screenshot: '+' / '.join(notes))

class CaptureFailure(AssertionError):
    pass

def capture(name,anchors):
    print('Capture',name,flush=True)
    files={}
    notes=[]
    try:
        before=focus()
        files[name+'-before.txt']=before.encode()
        if package+'/'+activity not in before:
            raise AssertionError(name+' fixture not in foreground before capture')
        raw,nodes=visible()
        try:
            png=screenshot(notes)
        finally:
            try:
                after=focus()
            except (OSError,subprocess.SubprocessError) as error:
                after=''
                notes.append('final focus check failed: '+type(error).__name__)
            files[name+'-after.txt']=after.encode()
            if package+'/'+activity in after:
                files[name+'-hierarchy.xml']=raw
        if package+'/'+activity not in after:
            raise AssertionError(name+' fixture lost foreground during capture')
        files[name+'.png']=png
        missing=[text for text in anchors if not any(text in label(node) for node in nodes)]
        if missing:
            raise AssertionError(name+' missing UI labels '+', '.join(missing))
    except Exception as error:
        notes.append(type(error).__name__+': '+str(error)[:512])
        raise CaptureFailure(name+' '+notes[-1]) from error
    finally:
        files[name+'-capture.txt']='\n'.join(notes).encode()
        digests={}
        for filename,value in files.items():
            (evidence/filename).write_bytes(value)
            digests[filename]=hashlib.sha256(value).hexdigest()
        (evidence/(name+'-digests.json')).write_text(json.dumps(digests,sort_keys=True))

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
def unlock_fixture():
    print('Opening test app and waiting for SystemUI',flush=True)
    adb('shell','am','start','-W','-n',package+'/'+activity,timeout=30)
    confirm_system()
def confirm_system(allow_return=False):
    node=wait_for(lambda n:(n.get('package') in {'com.android.systemui','com.android.settings'} and
             (n.get('password')=='true' or n.get('class')=='android.widget.EditText'
              or n.get('resource-id','').endswith('/pinEntry')
              or 'Подтвердите вход' in label(n) or 'Подтвердите запуск VPN' in label(n)))
              or (allow_return and n.get('package')==package and 'События сервисов' in label(n)),
              'system credential prompt')
    if allow_return and node.get('package')==package:return
    print('Credential prompt visible',flush=True)
    try:
        result=subprocess.run(['adb','shell','input','keyevent',*['KEYCODE_'+digit for digit in pin],'KEYCODE_ENTER'],
                              stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,timeout=12)
    except subprocess.TimeoutExpired:
        raise AssertionError('Credential input timeout') from None
    assert result.returncode==0
unlock_fixture()

print('Waiting for signed-in fixture screen',flush=True)
try:
    find('Бот · Неисправно')
    find('Амстердам')
    capture('home',['Бот · Неисправно','Помощник','Амстердам','Варшава'])
    assert not any(any(key in label(n) for key in ('CPU','Xray','Срок истёк','Фоновая доставка','Восстановление проверено'))
                   for n in visible()[1])
    tap('Список')
    find('Дата из названия')
    capture('dashboard-list',['Амстердам','Варшава','03.04.2020'])
    assert not any('Срок истёк' in label(n) for n in visible()[1])
    tap('Карточки')
    find('Стоимость')
    tap('Проверить')
    find('Xray — работает')
    def open_first_node():
        node=find('Амстердам')
        left,top,right,bottom=map(int,re.findall(r'-?\d+',node.get('bounds','')))
        assert left<right and 45<(top+bottom)//2<740
        shell('input','tap',(left+right)//2,(top+bottom)//2)
    open_first_node()
    find('Xray')
    capture('dashboard-node',['Амстердам','Xray','CPU','Память'])
    shell('input','keyevent','KEYCODE_BACK')
    find('Бот · Неисправно')
    find('Стоимость')
    print('DASHBOARD_ANDROID_PASS detail=1 back=1 list=1 source=1',flush=True)
    # Use the actual frame for negative cases. Never pass an error message or a damaged PNG.
    frame=(evidence/'home.png').read_bytes()
    for bad in (b'Assertion failed: hasReadColorBufferDma\nAborted',frame[:-1],
                frame[:29]+bytes([frame[29]^1])+frame[30:]):
        try:
            validate_png(bad)
        except ValueError:
            continue
        raise AssertionError('Accepted malformed capture')
    tap('Помощник')
    find('Монитор бота')
    capture('facts',['Что происходит?', 'Монитор бота'])
    tap('Что делать?')
    find('Локальная справка')
    capture('guide',['Когда остановиться','Локальная справка','1.1.26'])
    tap('Поручить Codex')
    find('Локальный черновик')
    tap('Предпросмотр')
    find('Предпросмотр черновика')
    capture('draft',['Предпросмотр черновика','Отправка недоступна'])
    tap('Выполнить')
    tap('Обновить сводку')
    find('Бот · Неисправно')
    assert not any('Предпросмотр черновика' in label(n) for n in visible()[1])
    capture('refresh',['Бот · Неисправно','Помощник'])
    def reach(text, click=True, *, prefix=False, sheet=False):
        for _ in range(7):
            nodes=visible()[1]
            for n in nodes:
                if not any((v.startswith(text) if prefix else v==text) for v in labels(n)):
                    continue
                left,top,right,bottom=map(int,re.findall(r'-?\d+',n.get('bounds','')))
                if left<right and top<bottom and 48<=(top+bottom)//2<(827 if sheet else 727):
                    # Fixed bottom navigation overlaps the last page row in the accessibility tree.
                    print('Reach',text,(top+bottom)//2,flush=True)
                    if click:
                        shell('input','tap',(left+right)//2,(top+bottom)//2)
                        time.sleep(.65)
                    return
            shell('input','swipe',210,655,210,451,360)
            time.sleep(.4)
        raise AssertionError('Cannot reach '+text)
    tap('Бот · Неисправно')
    find('Диагностика')
    capture('diagnostics',['Сервисы','События','История'])
    tap('История')
    find('Подписки и устройства')
    capture('diagnostics-history',['Подписки и устройства','История'])
    tap('Сервисы')
    reach('Оплаты',prefix=True)
    tap('Сверка оплат')
    find('Отчёт неполный')
    capture('billing-window',['Сверка за 7 суток','Отчёт неполный','Закрыть помощника'])
    tap('Обновить сверку')
    find('Отчёт неполный')
    tap('Закрыть помощника')
    reach('Резервные копии',prefix=True)
    tap('Выполнить')
    reach('Проверить копии',sheet=True)
    reach('CONTROL · суточная копия',False,prefix=True,sheet=True)
    capture('catalog',['CONTROL · суточная копия','Закрыть помощника'])
    tap('Закрыть помощника')
    shell('input','swipe',210,345,210,782,340)
    time.sleep(.6)
    reach('CONTROL',prefix=True)
    tap('Выполнить')
    reach('Серверы CONTROL',sheet=True)
    reach('Паспорт сервера',prefix=True)
    reach('Сверить с CONTROL')
    reach('Регистрация совпадает',False,prefix=True)
    capture('passport',['Регистрация совпадает'])
    print('Android catalog and registered VPS passport reads passed')
    if os.environ.get('UPRAVLENIE_QA_ARCHIVE')=='1':
        reach('Архивировать подготовку')
        reach('Подтвердить архивирование')
        time.sleep(1)
        for _ in range(5):shell('input','swipe',210,295,210,790,290)
        reach('Проверяем архивирование подготовки',False)
        capture('archive-hold',['Проверяем архивирование подготовки'])
        shell('am','force-stop',package)
        time.sleep(1)
        unlock_fixture()
        find('Бот · Неисправно')
        reach('Бот · Неисправно')
        reach('CONTROL',prefix=True)
        tap('Выполнить')
        reach('Серверы CONTROL',sheet=True)
        final='CONTROL подтвердил архивирование подготовки. VPS сохранён.'
        find(final)
        capture('archive-cold',[final])
        print('ARCHIVE_COLD_READ_PASS durable=1 posts=1 reply_lost=1 marker=1 retained=1',flush=True)
        reach('Паспорт сервера',prefix=True)
        reach('Сверить характеристики')
        reach('Сведения неполные.',False,prefix=True)
        reach('Активность VPN · неизвестна',False)
        reach('Ubuntu 24.04',False)
        capture('server-survey',['Ubuntu 24.04','Активность VPN · неизвестна'])
        print('SERVER_PASSPORT_PASS after_archive_cold=1 unknown_vpn=1',flush=True)
        reach('Сверить характеристики')
        reach('Роль VPN назначена в панели',False)
        reach('Проверить остановку VPN')
        reach('Остановка подтверждена дважды.',False,prefix=True)
        capture('server-stop-check',['Остановка подтверждена дважды. Запуск не выполнялся.'])
        print('SERVICE_STOP_READ_PASS visible=1',flush=True)
        reach('Восстановить службу')
        find('Подтверждение запуска')
        capture('repair-native',['Подтверждение запуска','Роль · VPN на тестовой ноде','Подтвердить в Android'])
        tap('Подтвердить в Android')
        confirm_system()
        find('Нет подтверждения результата.')
        capture('repair-interrupted',['Запуск службы VPN','Сверить результат','Результат неизвестен'])
        shell('am','force-stop',package)
        time.sleep(1)
        unlock_fixture()
        find('Бот · Неисправно')
        tap('Подписки')
        reach('История')
        find('Операции с серверами')
        find('№ 121212121212')
        capture('repair-history',['Запуск службы VPN','Подтверждено','№ 121212121212'])
        print('SERVICE_REPAIR_PASS native_system_pin=1 durable_before_post=1 posts=1 reply_lost=1 cold_status=1 recovered=1',flush=True)

        def open_servers():
            find('Бот · Неисправно')
            reach('Бот · Неисправно')
            reach('CONTROL',prefix=True)
            tap('Выполнить')
            reach('Серверы CONTROL',sheet=True)
        tap('Главная')
        open_servers()
        reach('Свежий реестр ещё не подтвердил результат.',False,prefix=True)
        find('CONTROL сообщил об откате.')
        capture('registry-neighbour',['Ждём сверки исходного реестра.','Свежий реестр ещё не подтвердил результат.'])
        shell('am','force-stop',package)
        time.sleep(1)
        unlock_fixture()
        open_servers()
        reach('Откат подтверждён.',False,prefix=True)
        capture('registry-cold',['Откат подтверждён. Исходная регистрация сверена с CONTROL.'])
        assert not any('Ждём сверки исходного реестра.' in label(n) for n in visible()[1])
        tap('Подписки')
        reach('История')
        find('№ eeeeeeeeeeee')
        capture('registry-history',['Регистрация в CONTROL','Откат подтверждён','Запуск службы VPN'])
        print('REGISTRY_ROLLBACK_PASS neighbour_changed=held cold_fresh_readback=1 repeat_commit=0',flush=True)

        # Recover an initially missing budget. Never make a payment or submit the editor.
        tap('Расходы')
        find('Тестовый ответ отсутствует')
        capture('forecast-error',['Тестовый ответ отсутствует','Повторить'])
        tap('Повторить')
        reach('Прогноз на 30 дней',False,prefix=True)
        capture('forecast',['Прогноз на 30 дней'])
        def forecast_item(text):
            for _ in range(10):
                for n in visible()[1]:
                    if text not in label(n) or n.get('enabled')!='true':
                        continue
                    a,b,c,d=map(int,re.findall(r'-?\d+',n.get('bounds','')))
                    if a<c and b<d and 48<=(b+d)//2<727:
                        print('Forecast',text,(b+d)//2,flush=True)
                        shell('input','tap',(a+c)//2,(b+d)//2)
                        time.sleep(.65)
                        return
                shell('input','swipe',210,655,210,465,360)
                time.sleep(.4)
            raise AssertionError('Cannot reach expense '+text)
        forecast_item('Показать сроки')
        forecast_item('Норд-12')
        find('Дата оплаты')
        find('Стоимость в месяц')
        capture('forecast-editor',['Норд-12','Дата оплаты','Стоимость в месяц'])
        print('FORECAST_ANDROID_PASS missing_retry=1 opened_editor=1 name=Nord-12',flush=True)
    if os.environ.get('UPRAVLENIE_QA_EVENTS_APK'):
        import runpy
        assert os.environ.get('UPRAVLENIE_QA_ARCHIVE')=='1'
        package='pro.veor.upravlenie.events'
        check=runpy.run_path(str(Path(__file__).with_name('run_events_android.py')))['verify']
        check(Path(os.environ['UPRAVLENIE_QA_EVENTS_APK']),evidence,package,activity,adb,shell,
              unlock_fixture,confirm_system,find,reach,visible,label,capture,wait_for)
    del pin
    print('Synthetic Android summary, local help, draft and read-only refresh passed')
except CaptureFailure:
    # This capture already saved independent evidence of the original failure.
    raise
except Exception:
    try:
        if package+'/'+activity in focus():
            capture('failed',[])
    except Exception as diagnostic:
        print('Additional diagnostic failed:',type(diagnostic).__name__,flush=True)
    raise
