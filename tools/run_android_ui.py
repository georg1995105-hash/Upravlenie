#!/usr/bin/env python3
"""Real ADB UI smoke for the public fixture, with no BFF or external network."""
import fcntl
import json
import os
import re
import shutil
import socket
import stat
import struct
import subprocess
import sys
import tempfile
import time
from pathlib import Path
from xml.etree import ElementTree

APP = "org.example.upravlenieqa"
FULL_APP = "pro.veor.upravlenie.fixture"
FULL_ACTIVITY = FULL_APP+"/pro.veor.upravlenie.MainActivity"
OFFLINE_CUE = "Сервер не настроен: это автономная сборка."
PROFILES = frozenset(("sample","full-client"))
SAMPLE_UI = frozenset(("card_visible","card_expanded","address_entered","submit_once","ready_for_documentation_address"))
FULL_UI = frozenset(("full_offline_landing","full_offline_controls_absent"))
ADDR = "192.0.2.10"
SERIAL = "emulator-5554"
PHASES=frozenset((
    "runner_preflight", "isolated_kvm", "api36_boot", "webview_available",
    "apk_installed", "activity_open", "card_visible", "card_expanded",
    "address_entered", "submit_once", "ready_for_documentation_address", "screenshots_local_only",
    "unit_boundary"
)) | FULL_UI
phase = "runner_preflight"

def note(name, ok):
    if name not in PHASES:
        raise ValueError("unapproved phase")
    print("android_ui: " + name + (" pass" if ok else " fail"), flush=True)

def require(cond):
    if not cond:
        raise ValueError("UI contract failed")

def set_phase(n):
    global phase
    require(n in PHASES)
    phase = n

def runner_kvm():
    st=os.stat("/dev/kvm")
    require(stat.S_ISCHR(st.st_mode))
    fd=os.open("/dev/kvm",os.O_RDWR | os.O_CLOEXEC)
    try:
        require(fcntl.ioctl(fd,0xAE00,0)==12)
    finally:
        os.close(fd)

def available_mib():
    return int(re.search(r"^MemAvailable:\s+(\d+)\s+kB",Path("/proc/meminfo").read_text(),re.M)[1])//1024

def command(args, env, wait=8, check=True):
    try:
        p=subprocess.run(args,env=env,stdin=subprocess.DEVNULL,stdout=subprocess.PIPE,stderr=subprocess.DEVNULL,
                         timeout=wait,check=False)
    except subprocess.TimeoutExpired:
        if check:
            raise
        return None
    if check:
        require(p.returncode==0)
    return p

def xml_nodes(data):
    require(len(data)<512*1024 and b"<!DOCTYPE" not in data)
    return list(ElementTree.fromstring(data).iter("node"))

def match(nodes, title):
    return next((n for n in nodes if title in (n.get("text"), n.get("content-desc"))), None)

def bounds(n):
    m=re.fullmatch(r"\[(\d+),(\d+)\]\[(\d+),(\d+)\]",n.get("bounds",""))
    require(m is not None)
    a,b,c,d=map(int,m.groups())
    require(0<=a<c<=1200 and 0<=b<d<=2200)
    return ((a+c)//2,(b+d)//2)

def visible_input(nodes):
    fields=[n for n in nodes if n.get("class")=="android.widget.EditText" and n.get("enabled")=="true"
            and n.get("password")!="true" and n.get("bounds") not in (None,"[0,0][0,0]")]
    return min(fields,key=lambda p:bounds(p)[1]) if fields else None

def write_avd(sdk, work):
    home=work/"home"
    avds=work/"avd"
    local=avds/"public_ui.avd"
    home.mkdir(mode=0o700)
    local.mkdir(mode=0o700,parents=True)
    (avds/"public_ui.ini").write_text("avd.ini.encoding=UTF-8\npath="+str(local)+"\ntarget=android-36\n")
    (local/"config.ini").write_text(
        "avd.ini.encoding=UTF-8\nAvdId=public_ui\nabi.type=x86_64\nhw.cpu.arch=x86_64\n"
        "image.sysdir.1=system-images/android-36/default/x86_64/\ntag.id=default\n"
        "hw.cpu.ncore=2\nhw.ramSize=2048\nhw.lcd.width=600\nhw.lcd.height=960\nhw.lcd.density=210\n"
        "disk.dataPartition.size=2G\nhw.keyboard=no\nPlayStore.enabled=false\n")
    return {"PATH":"/usr/bin:/bin","LC_ALL":"C.UTF-8","HOME":str(home),"ANDROID_USER_HOME":str(home),
            "ANDROID_EMULATOR_HOME":str(home),"ANDROID_AVD_HOME":str(avds),"ANDROID_HOME":str(sdk),
            "ANDROID_SDK_ROOT":str(sdk),"ANDROID_ADB_SERVER_PORT":"5037"}

def inside(sdk, apk, work, host_ns, profile):
    require(profile in PROFILES)
    application=FULL_APP if profile=="full-client" else APP
    component=FULL_ACTIVITY if profile=="full-client" else APP+"/.QaActivity"
    set_phase("isolated_kvm")
    require(os.geteuid()>0 and socket.if_nameindex()==[(1,"lo")])
    require(str(os.stat("/proc/self/ns/net").st_ino)!=host_ns)
    runner_kvm()
    note(phase,True)
    env=write_avd(sdk,work)
    emulator=sdk/"emulator/emulator"
    binary=sdk/"platform-tools/adb"
    def adb(args, wait=8, check=True):
        return command([str(binary),"-P","5037",*args],env,wait,check)
    def dev(args, wait=8, check=True):
        return adb(["-s",SERIAL,*args],wait,check)

    emu=None
    set_phase("api36_boot")
    try:
        adb(["start-server"])
        with (work/"emulator.log").open("xb") as log:
            emu=subprocess.Popen([str(emulator),"-avd","public_ui","-accel","on","-cores","2","-memory","2048",
                "-no-window","-no-audio","-no-snapshot","-no-boot-anim","-gpu","swiftshader","-port","5554"],
                cwd=work,env=env,stdin=subprocess.DEVNULL,stdout=log,stderr=subprocess.STDOUT)
        until=time.monotonic()+195
        while time.monotonic()<until:
            require(emu.poll() is None)
            state=dev(["shell","getprop","sys.boot_completed"],5,False)
            if state is not None and state.returncode==0 and state.stdout.strip()==b"1":
                break
            time.sleep(2)
        else:
            raise ValueError("native boot timeout")
        require(dev(["shell","getprop","ro.build.version.sdk"]).stdout.strip()==b"36")
        require(dev(["shell","getprop","ro.product.cpu.abi"]).stdout.strip()==b"x86_64")
        dev(["shell","input","keyevent","82"])
        note(phase,True)
        set_phase("webview_available")
        prop=dev(["shell","dumpsys","webviewupdate"]).stdout
        match_v=re.search(rb"Current WebView package[^\r\n]*?,\s*(\d+)\.",prop)
        require(match_v is not None and int(match_v[1])>=100)
        note(phase,True)
        set_phase("apk_installed")
        install=dev(["install",str(apk)],35)
        require(b"Success" in install.stdout and b"package:" in dev(["shell","pm","path",application]).stdout)
        perms=dev(["shell","dumpsys","package",application]).stdout
        require(b"android.permission.INTERNET" not in perms)
        note(phase,True)
        set_phase("activity_open")
        opened=dev(["shell","am","start","-W","-n",component],20)
        require(b"Status: ok" in opened.stdout)
        note(phase,True)

        def snapshot():
            op=dev(["shell","uiautomator","dump","/data/local/tmp/public-qa-ui.xml"],14,False)
            if op is None or op.returncode!=0:
                return []
            result=dev(["exec-out","cat","/data/local/tmp/public-qa-ui.xml"],5,False)
            if result is None or result.returncode!=0:
                return []
            try:
                return xml_nodes(result.stdout)
            except (ValueError,ElementTree.ParseError):
                return []
        def wait_find(predicate, seconds):
            limit=time.monotonic()+seconds
            while time.monotonic()<limit:
                candidate=predicate(snapshot())
                if candidate is not None:
                    return candidate
                time.sleep(1)
            raise ValueError("accessibility label not observed")
        def tap(n):
            x,y=bounds(n)
            dev(["shell","input","tap",str(x),str(y)])
        def png(name):
            body=dev(["exec-out","screencap","-p"],12).stdout
            require(24<len(body)<10*2**20 and body[:8]==b"\x89PNG\r\n\x1a\n" and body[12:16]==b"IHDR")
            w,h=struct.unpack(">II",body[16:24]); require(200<=w<=1200 and 300<=h<=2200)
            (work/name).write_bytes(body)

        if profile=="full-client":
            set_phase("full_offline_landing")
            wait_find(lambda n:match(n,OFFLINE_CUE),32)
            note(phase,True)
            set_phase("full_offline_controls_absent")
            current=snapshot()
            require(match(current,OFFLINE_CUE) is not None)
            forbidden=("Войти","Одноразовый код","Подключить телефон","Подключить","Подключить и подготовить","Установить обновление","Обновить приложение")
            require(not any(match(current,label) is not None for label in forbidden))
            note(phase,True)
            set_phase("screenshots_local_only")
            png("offline-landing.png")
            note(phase,True)
            return

        set_phase("card_visible")
        card=wait_find(lambda n:match(n,"Новый VPS"),28)
        png("opened.png")
        note(phase,True)
        set_phase("card_expanded")
        tap(card)
        f=wait_find(visible_input,15)
        note(phase,True)
        set_phase("address_entered")
        tap(f)
        dev(["shell","input","text",ADDR])
        wait_find(lambda n:match(n,ADDR),15)
        ime=dev(["shell","dumpsys","input_method"],7,False)
        if ime is not None and re.search(rb"\bmInputShown=true\b",ime.stdout):
            dev(["shell","input","keyevent","4"])
        note(phase,True)
        set_phase("submit_once")
        send_btn=wait_find(lambda n:match(n,"Подключить и подготовить"),15)
        token=work/"one-tap"
        with token.open("xb"):
            pass
        tap(send_btn)
        note(phase,True)
        set_phase("ready_for_documentation_address")
        wait_find(lambda n:match(n,"Готов к установке ноды (демо)") if match(n,ADDR) is not None else None,38)
        note(phase,True)
        set_phase("screenshots_local_only")
        png("ready.png")
        require(token.is_file())
        note(phase,True)
    finally:
        if emu is not None:
            dev(["emu","kill"],5,False)
            try:
                emu.wait(5)
            except subprocess.TimeoutExpired:
                emu.kill()
                emu.wait(5)
        adb(["kill-server"],5,False)

def outer(sdk, apk, profile="sample"):
    set_phase("runner_preflight")
    require(profile in PROFILES)
    temp=Path(os.environ["RUNNER_TEMP"]).resolve(strict=True)
    require(os.environ.get("RUNNER_ENVIRONMENT")=="github-hosted" and os.geteuid()>0)
    require(sdk==temp/"public-qa-android-runtime" and apk==temp/"public-qa-offline-fixture.apk")
    require(sdk.is_dir() and not sdk.is_symlink() and apk.is_file() and not apk.is_symlink())
    require(len(os.sched_getaffinity(0))>=2 and available_mib()>=5000 and shutil.disk_usage(temp).free>=4*2**30)
    runner_kvm()
    note(phase,True)
    with tempfile.TemporaryDirectory(dir=temp,prefix="public-qa-ui-") as raw:
        work=Path(raw)
        require(re.fullmatch(r"[/A-Za-z0-9_.-]+",raw) is not None)
        set_phase("unit_boundary")
        parent_ns=str(os.stat("/proc/self/ns/net").st_ino)
        unit=["/usr/bin/sudo","-n","/usr/bin/systemd-run","--system","--wait","--collect","--quiet","--pipe",
              "--property=Type=exec","--property=User="+str(os.getuid()),"--property=Group="+str(os.getgid()),
              "--property=PrivateNetwork=yes","--property=PrivateTmp=yes","--property=RestrictAddressFamilies=AF_UNIX AF_INET AF_INET6 AF_NETLINK",
              "--property=IPAddressDeny=any","--property=IPAddressAllow=localhost","--property=ProtectSystem=strict",
              "--property=ReadWritePaths="+raw,"--property=NoNewPrivileges=yes","--property=CapabilityBoundingSet=",
              "--property=AmbientCapabilities=","--property=RestrictSUIDSGID=yes","--property=DevicePolicy=closed",
              "--property=DeviceAllow=/dev/kvm rw","--property=MemoryMax=3600M","--property=CPUQuota=190%",
              "--property=TasksMax=160","--property=KillMode=control-group","--property=LimitCORE=0",
              "--property=UMask=0077","--property=RuntimeMaxSec=360","--property=TimeoutStopSec=9",
              "/usr/bin/python3","-IB",str(Path(__file__).resolve()),"inside",str(sdk),str(apk),raw,parent_ns,profile]
        p=command(unit,{"PATH":"/usr/bin:/bin","LC_ALL":"C.UTF-8"},381,False)
        require(p is not None)
        allowed=[]
        for row in p.stdout.decode(errors="replace").splitlines():
            m=re.fullmatch(r"android_ui: ([a-z0-9_]+) (pass|fail)",row)
            if m and m[1] in PHASES and m[1] not in ("runner_preflight","unit_boundary"):
                allowed.append((m[1],m[2]=="pass"))
        for k,ok in allowed:
            note(k,ok)
        other=FULL_UI if profile=="sample" else SAMPLE_UI
        required=PHASES-{"unit_boundary","runner_preflight"}-other
        require(p.returncode==0 and len(allowed)==len(required) and {k for k,ok in allowed if ok}==required)
        note(phase,True)

if __name__=="__main__":
    os.umask(0o077)
    try:
        if len(sys.argv)==7 and sys.argv[1]=="inside":
            inside(Path(sys.argv[2]),Path(sys.argv[3]),Path(sys.argv[4]),sys.argv[5],sys.argv[6])
        elif len(sys.argv) in (3,4):
            outer(Path(sys.argv[1]),Path(sys.argv[2]),sys.argv[3] if len(sys.argv)==4 else "sample")
        else:
            raise ValueError("fixed invocation required")
    except (OSError,ValueError,TypeError,KeyError,AttributeError,subprocess.SubprocessError):
        note(phase,False)
        raise SystemExit(1)
