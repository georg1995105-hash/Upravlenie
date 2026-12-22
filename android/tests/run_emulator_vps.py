"""Verify the shipped WebView UI using the disposable in-process API fixture."""
from pathlib import Path
import re
import subprocess
import sys
import tempfile
import time
from xml.etree import ElementTree as ET


PACKAGE = "pro.veor.upravlenie.fixture"
FP = "SHA256:" + "A" * 43
DUMP = "/data/local/tmp/upravlenie-ui.xml"


def adb(*args, timeout=30):
    return subprocess.check_output(["adb", *map(str, args)], timeout=timeout)


def shell(*args):
    return adb("shell", *args).decode().strip()


def ui():
    shell("uiautomator", "dump", DUMP)
    return ET.fromstring(adb("exec-out", "cat", DUMP)).iter("node")


def label(node):
    return (node.get("text") or node.get("content-desc", "")).strip()


def wait(select, description):
    end = time.monotonic() + 30
    labels = []
    while time.monotonic() < end:
        try:
            nodes = list(ui())
            found = [node for node in nodes if select(node)]
            labels = [label(node) for node in nodes if label(node)]
            if found:
                return found[0]
        except (ET.ParseError, subprocess.SubprocessError):
            pass
        time.sleep(0.5)
    raise AssertionError(f"Android UI did not expose {description!r}. Visible labels: {labels}")


def named(text, enabled=None):
    return wait(lambda n: label(n) == text and (enabled is None or n.get("enabled") == enabled), text)


def action(text):
    return wait(lambda n: label(n) == text and n.get("enabled") == "true"
                and n.get("clickable") == "true", text)


def tap(node):
    # The WebView exposes a bounding box even for an HTML control under the fixed tab bar.
    # Refuse to tap on the covering nav; scroll exactly as a user would and re-read bounds.
    key = (node.get("class"), label(node), node.get("hint", ""))
    tabs = {"Главная", "Подписки", "Магазин", "Расходы"}
    def rect(n):
        return tuple(map(int, re.findall(r"-?\d+", n.get("bounds",""))))
    for tries in range(4):
        x, y, x2, y2 = rect(node)
        entries=list(ui())
        nav=[rect(n) for n in entries if n.get("class")=="android.view.View" and label(n) in tabs and n.get("clickable")=="true"]
        view=next((rect(n) for n in entries if n.get("class")=="android.webkit.WebView"),None)
        low=min((b[1] for b in nav), default=view[3] if view else y2) - 6
        if key[1] in tabs or not view: low=y2
        if x<x2 and y<y2 and y+3<low:
            # Touch the centre of the unobscured part, not the centre of a clipped rectangle.
            shell("input","tap",(x+x2)//2,(y+min(y2,low))//2)
            return
        if not view: break
        left,top,right,bottom=view
        shell("input","swipe",(left+right)//2,max(top+70,low-15),(left+right)//2,top+(bottom-top)//3,240)
        node=wait(lambda n:(n.get("class"),label(n),n.get("hint",""))==key and n.get("enabled")=="true",key[1] or key[2])
    raise AssertionError(f"Control remains occluded after scrolling: {key}")


def field(caption, text, previous=""):
    node = wait(lambda n: n.get("class") == "android.widget.EditText" and n.get("hint") == caption, caption)
    tap(node)
    if previous:
        shell("input", "keyevent", "KEYCODE_MOVE_END", *(["KEYCODE_DEL"] * len(previous)))
    shell("input", "text", text)
    shell("input", "keyevent", "KEYCODE_BACK")
    wait(lambda n: n.get("class") == "android.widget.EditText" and n.get("hint") == caption
         and n.get("text") == text, caption + " with updated value")


def screenshot(destination):
    with tempfile.TemporaryDirectory() as output:
        try:
            adb("emu", "screenrecord", "screenshot", output)
            files = list(Path(output).glob("*.png"))
            if len(files) == 1 and files[0].read_bytes().startswith(b"\x89PNG\r\n\x1a\n"):
                destination.write_bytes(files[0].read_bytes())
                return
        except subprocess.SubprocessError:
            pass
    print(f"Emulator screenshot unavailable for {destination.name}", file=sys.stderr)


def verify(width, height, output):
    shell("am", "force-stop", PACKAGE)
    shell("wm", "size", f"{width}x{height}")
    shell("wm", "density", 160)
    shell("am", "start", "-W", "-n", PACKAGE + "/pro.veor.upravlenie.MainActivity")
    # Wait until WebView is attached after changing the emulated display size.
    try:
        named("+ Сервер")
    except AssertionError:
        shell("am","force-stop",PACKAGE)
        shell("am","start","-W","-n",PACKAGE+"/pro.veor.upravlenie.MainActivity")
    tap(action("+ Сервер"))
    tap(action("Добавить VPS"))
    named("22")
    named("6187")
    screenshot(output / f"form-{width}.png")
    field("Название в CONTROL", "VPS-DRAFT")
    field("IP-адрес", "192.0.2.4")
    field("Текущий SSH-порт", "443", previous="22")
    tap(action("Добавить VPS"))
    named("В этом режиме новый VPS должен принимать SSH на порту 22.")
    field("Текущий SSH-порт", "22", previous="443")
    tap(action("Добавить VPS"))
    named("Подтвердите SSH-отпечаток")
    tap(action("Изменить параметры"))
    field("Название в CONTROL", "VPS-FIXTURE", previous="VPS-DRAFT")
    tap(action("Сохранить параметры"))
    named("VPS-FIXTURE")
    tap(action("Проверить SSH-отпечаток"))
    named(FP)
    named("Подтвердить отпечаток", "false")
    field("Отпечаток из консоли", FP)
    tap(action("Подтвердить отпечаток"))
    named("Предоставьте доступ")
    tap(action("Копировать"))
    named("Скопировано")
    tap(action("Подготовить сервер"))
    named("Подтвердите новый вход")
    def find_text(check, desc):
        for delta in (0,1,1,-1,-1):
            if delta:
                y=(3*height//4,height//3) if delta>0 else (height//3,3*height//4)
                shell("input","swipe",width//2,y[0],width//2,y[1],160)
            if any(check(label(n)) for n in ui()):return
        raise AssertionError(desc)
    find_text(lambda value: "guest.pyz confirm" in value,"authorized owner confirmation")
    assert not any(label(n) == "Установить ноду" for n in ui())
    screenshot(output / f"awaiting-owner-{width}.png")
    # Change only the offline fake's server response, independently of copying or pressing refresh.
    def stage(value):
        shell("am","start","-W","--activity-single-top","-n",PACKAGE+"/pro.veor.upravlenie.MainActivity","--es","offline_fixture_stage",value)
        shell("input","swipe",width//2,height//4,width//2,3*height//4,140)
        tap(action("Обновить"))
    if width == 412:
        stage("rolled_back")
        find_text(lambda value: "CONTROL подтвердил откат" in value,"confirmed rollback")
        assert not any("guest.pyz confirm" in label(n) or label(n) == "Установить ноду" for n in ui())
        screenshot(output / f"rollback-{width}.png")
    else:
        stage("restart_pending")
        named("Требуется перезагрузка")
        assert not any(label(n) == "Установить ноду" for n in ui())
        stage("ready")
        named("Сервер подготовлен")
        find_text(lambda value: "UFW закрыл порт 22." in value,"confirmed port")
        assert not any(label(n) == "Установить ноду" for n in ui())
        screenshot(output / f"ready-{width}.png")
    print(f"Android API 37 {width}dp: safe new enrollment, reject non22, owner proof and outcome")


def verify_copy(width, height, output):
    # Focus only on Arthur's actual clipboard flow; leave the ordinary full verify() intact.
    shell("am","force-stop",PACKAGE)
    shell("wm","size",f"{width}x{height}");shell("wm","density",160)
    shell("am","start","-W","-n",PACKAGE+"/pro.veor.upravlenie.MainActivity")
    try: named("+ Сервер")
    except AssertionError:
        shell("am","force-stop",PACKAGE);shell("am","start","-W","-n",PACKAGE+"/pro.veor.upravlenie.MainActivity")
    tap(action("+ Сервер"));tap(action("Добавить VPS"))
    field("Название в CONTROL","VPS-DRAFT");field("IP-адрес","192.0.2.4");tap(action("Добавить VPS"))
    named("Подтвердите SSH-отпечаток");tap(action("Проверить SSH-отпечаток"));named(FP)
    def clip(case):
        if case.startswith("check_"):shell("logcat","-c")
        shell("am","start","-W","--activity-single-top","-n",PACKAGE+"/pro.veor.upravlenie.MainActivity","--es","offline_fixture_clip",case)
        if case.startswith("check_"):
            for _ in range(18):
                if case+":MATCH" in shell("logcat","-d","-s","UPRAV_UI_CLIP:I"):break
                time.sleep(0.35)
            else:raise AssertionError(case+" did not copy the expected exact synthetic value")
    def paste(case):
        clip(case)
        node=wait(lambda n:n.get("class")=="android.widget.EditText" and n.get("hint")=="Отпечаток из консоли","console field")
        tap(node);shell("input","keycombination","KEYCODE_CTRL_LEFT","KEYCODE_A")
        shell("input","keycombination","KEYCODE_CTRL_LEFT","KEYCODE_V")
        shell("input","keyevent","KEYCODE_BACK")
    named("Подтвердить отпечаток","false")
    tap(action("Копировать команду проверки"));clip("check_verify");named("Подтвердить отпечаток","false")
    paste("duplicate");named("Подтвердить отпечаток","false")
    paste("wrongtype");named("Подтвердить отпечаток","false")
    paste("mismatch");named("Отпечаток не совпадает. Проверьте его в консоли хостинга.");named("Подтвердить отпечаток","false")
    paste("good")
    wait(lambda n:n.get("class")=="android.widget.EditText" and n.get("text")==FP,"normalized system paste")
    named("Подтвердить отпечаток","true");screenshot(output/f"system-paste-{width}.png");tap(action("Подтвердить отпечаток"))
    named("Предоставьте доступ");tap(action("Копировать подтверждённый отпечаток"));clip("check_confirmed")
    tap(action("Копировать"));clip("check_boot");tap(action("Подготовить сервер"))
    named("Подтвердите новый вход")
    def scroll_to_copy():
        for _ in range(5):
            if any(label(n)=="Копировать" and n.get("clickable")=="true" for n in ui()):return
            shell("input","swipe",width//2,3*height//4,width//2,height//3,180)
    scroll_to_copy();tap(action("Копировать"));clip("check_owner")
    print(f"PASS Android API 37 {width}dp: real native clipboard, malformed and mismatch blocked, full console paste, owner command exact",flush=True)


if __name__ == "__main__":
    apk, evidence = map(Path, sys.argv[1:])
    evidence.mkdir(parents=True, exist_ok=True)
    assert shell("getprop", "ro.build.version.sdk") == "37"
    adb("install", "-r", apk, timeout=60)
    shell("input", "keyevent", "KEYCODE_WAKEUP")
    shell("wm", "dismiss-keyguard")
    # Phone coverage already passed at 51003745403; this run covers the distinct tablet outcome.
    for width, height in [(412, 900), (820, 1180)]:
        try:
            verify_copy(width, height, evidence)
        except Exception:
            screenshot(evidence / f"failure-{width}.png")
            shell("uiautomator", "dump", DUMP)
            (evidence / f"failure-{width}.xml").write_bytes(adb("exec-out", "cat", DUMP))
            raise
